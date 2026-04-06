import { randomUUID } from "node:crypto";
import { AppError } from "../errors.js";
import { resolveModelDefinition } from "../kiro/models.js";
import type {
  CanonicalContentBlock,
  CanonicalMessage,
  CanonicalTool,
  JsonObject,
  KiroCredential,
  NormalizedRequest,
  ThinkingConfig,
  ToolChoice,
} from "../types.js";

const KIRO_THINKING = {
  START_TAG: "<thinking>",
  END_TAG: "</thinking>",
  MIN_BUDGET_TOKENS: 1024,
  MAX_BUDGET_TOKENS: 24576,
  DEFAULT_BUDGET_TOKENS: 20000,
};

function normalizeBudgetTokens(value: number | undefined): number {
  if (!Number.isFinite(value)) {
    return KIRO_THINKING.DEFAULT_BUDGET_TOKENS;
  }
  return Math.min(KIRO_THINKING.MAX_BUDGET_TOKENS, Math.max(KIRO_THINKING.MIN_BUDGET_TOKENS, Math.floor(value!)));
}

function buildThinkingPrefix(thinking: ThinkingConfig | undefined): string {
  if (!thinking) {
    return "";
  }

  if (thinking.type === "enabled") {
    return `<thinking_mode>enabled</thinking_mode><max_thinking_length>${normalizeBudgetTokens(thinking.budget_tokens)}</max_thinking_length>`;
  }

  const effort = thinking.effort && ["low", "medium", "high"].includes(thinking.effort) ? thinking.effort : "high";
  return `<thinking_mode>adaptive</thinking_mode><thinking_effort>${effort}</thinking_effort>`;
}

function mergeAdjacentMessages(messages: CanonicalMessage[]): CanonicalMessage[] {
  const merged: CanonicalMessage[] = [];
  for (const message of messages) {
    const previous = merged.at(-1);
    if (!previous || previous.role !== message.role) {
      merged.push({ role: message.role, content: [...message.content] });
      continue;
    }
    previous.content.push(...message.content);
  }
  return merged;
}

function assistantMessageFromBlocks(message: CanonicalMessage): JsonObject {
  let text = "";
  let thinking = "";
  const toolUses: Array<{ toolUseId: string; name: string; input: JsonObject }> = [];

  for (const block of message.content) {
    switch (block.type) {
      case "text":
        text += block.text;
        break;
      case "thinking":
        thinking += block.thinking;
        break;
      case "tool_use":
        toolUses.push({ toolUseId: block.id, name: block.name, input: block.input });
        break;
    }
  }

  const content = thinking
    ? `${KIRO_THINKING.START_TAG}${thinking}${KIRO_THINKING.END_TAG}${text ? `\n\n${text}` : ""}`
    : (text || "Continue");

  return {
    assistantResponseMessage: {
      content,
      ...(toolUses.length > 0 ? { toolUses } : {}),
    },
  };
}

function userMessageFromBlocks(message: CanonicalMessage, modelId: string, tools?: CanonicalTool[]): JsonObject {
  let content = "";
  const toolResults: Array<{ toolUseId: string; status: string; content: Array<{ text: string }> }> = [];
  const images: Array<{ format: string; source: { bytes: string } }> = [];

  for (const block of message.content) {
    switch (block.type) {
      case "text":
        content += block.text;
        break;
      case "tool_result":
        toolResults.push({
          toolUseId: block.toolUseId,
          status: "success",
          content: [{ text: block.content }],
        });
        break;
      case "image":
        images.push({
          format: block.mediaType.split("/").at(1) || "png",
          source: { bytes: block.data },
        });
        break;
    }
  }

  const context: JsonObject = {};
  if (toolResults.length > 0) {
    const seen = new Set<string>();
    context.toolResults = toolResults.filter((entry) => {
      if (seen.has(entry.toolUseId)) {
        return false;
      }
      seen.add(entry.toolUseId);
      return true;
    });
  }

  if (tools && tools.length > 0) {
    context.tools = tools.map((tool) => ({
      toolSpecification: {
        name: tool.name,
        description: tool.description,
        inputSchema: {
          json: tool.parameters,
        },
      },
    }));
  }

  return {
    userInputMessage: {
      content: content || (toolResults.length > 0 ? "Tool results provided." : "Continue"),
      modelId,
      origin: "AI_EDITOR",
      ...(images.length > 0 ? { images } : {}),
      ...(Object.keys(context).length > 0 ? { userInputMessageContext: context } : {}),
    },
  };
}

function selectToolsForCurrentTurn(tools: CanonicalTool[], toolChoice: ToolChoice): CanonicalTool[] {
  if (!tools.length || toolChoice === "none") {
    return [];
  }

  if (typeof toolChoice === "object") {
    return tools.filter((tool) => tool.name === toolChoice.name);
  }

  return tools;
}

export function buildKiroRequest(request: NormalizedRequest, credential?: KiroCredential): JsonObject {
  const mergedMessages = mergeAdjacentMessages(request.messages);
  if (mergedMessages.length === 0) {
    throw new AppError(400, "invalid_request", "At least one user or assistant message is required.");
  }

  const currentModel = resolveModelDefinition(request.model).kiroModelId;
  const conversationId = randomUUID();
  const history: JsonObject[] = [];
  const working = [...mergedMessages];
  const current = working.pop()!;

  let systemPrompt = request.system?.trim() || "";
  const thinkingPrefix = buildThinkingPrefix(request.thinking);
  if (thinkingPrefix) {
    systemPrompt = systemPrompt ? `${thinkingPrefix}\n${systemPrompt}` : thinkingPrefix;
  }

  if (systemPrompt) {
    if (working[0]?.role === "user") {
      working[0].content.unshift({ type: "text", text: `${systemPrompt}\n\n` });
    } else {
      history.push({
        userInputMessage: {
          content: systemPrompt,
          modelId: currentModel,
          origin: "AI_EDITOR",
        },
      });
    }
  }

  for (const message of working) {
    if (message.role === "assistant") {
      history.push(assistantMessageFromBlocks(message));
    } else {
      history.push(userMessageFromBlocks(message, currentModel));
    }
  }

  let currentUserMessage: CanonicalMessage;
  if (current.role === "assistant") {
    history.push(assistantMessageFromBlocks(current));
    currentUserMessage = { role: "user", content: [{ type: "text", text: "Continue" }] };
  } else {
    currentUserMessage = current;
    if (history.length > 0 && !("assistantResponseMessage" in history[history.length - 1]!)) {
      history.push({ assistantResponseMessage: { content: "Continue" } });
    }
  }

  const selectedTools = selectToolsForCurrentTurn(request.tools, request.toolChoice);
  if (request.toolChoice === "required" && selectedTools.length === 0) {
    throw new AppError(400, "invalid_request", "tool_choice is required but no usable tools were provided.");
  }

  const payload: JsonObject = {
    conversationState: {
      agentTaskType: "vibe",
      chatTriggerType: "MANUAL",
      conversationId,
      ...(history.length > 0 ? { history } : {}),
      currentMessage: userMessageFromBlocks(currentUserMessage, currentModel, selectedTools),
    },
  };

  if (credential?.authMethod === "social" && credential.profileArn) {
    payload.profileArn = credential.profileArn;
  }

  return payload;
}
