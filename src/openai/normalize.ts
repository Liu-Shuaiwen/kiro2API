import { randomUUID } from "node:crypto";
import { AppError } from "../errors.js";
import { isSupportedModel } from "../kiro/models.js";
import type {
  CanonicalContentBlock,
  CanonicalMessage,
  CanonicalTool,
  JsonObject,
  NormalizedRequest,
  OpenAIModelId,
  ThinkingConfig,
  ToolChoice,
} from "../types.js";

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function parseDataUrl(url: string): { mediaType: string; data: string } {
  const match = url.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    throw new AppError(400, "unsupported_image", "Only base64 data URLs are supported for image input.");
  }
  return { mediaType: match[1]!, data: match[2]! };
}

function normalizeToolList(rawTools: unknown): CanonicalTool[] {
  if (!Array.isArray(rawTools)) {
    return [];
  }

  const tools: CanonicalTool[] = [];
  for (const rawTool of rawTools) {
    const toolObject = asObject(rawTool);
    if (!toolObject) {
      continue;
    }

    const functionShape = asObject(toolObject.function) || toolObject;
    const name = typeof functionShape.name === "string" ? functionShape.name : undefined;
    if (!name) {
      continue;
    }

    const description = typeof functionShape.description === "string" ? functionShape.description : "";
    const parameters = (asObject(functionShape.parameters) || asObject(functionShape.input_schema) || {
      type: "object",
      properties: {},
    }) as JsonObject;

    tools.push({ name, description, parameters });
  }

  return tools;
}

function normalizeToolChoice(raw: unknown, tools: CanonicalTool[]): ToolChoice {
  if (raw === "none") {
    return "none";
  }
  if (raw === "required") {
    return "required";
  }
  if (raw === undefined || raw === null || raw === "auto") {
    return tools.length > 0 ? "auto" : "none";
  }

  const object = asObject(raw);
  const functionObject = asObject(object?.function);
  const functionName = typeof object?.name === "string"
    ? object.name
    : typeof functionObject?.name === "string"
      ? functionObject.name
      : undefined;
  if (functionName) {
    return { type: "function", name: functionName };
  }

  return tools.length > 0 ? "auto" : "none";
}

function coerceText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(coerceText).join("\n");
  }
  if (value === null || value === undefined) {
    return "";
  }
  return JSON.stringify(value);
}

function pushText(content: CanonicalContentBlock[], text: string): void {
  if (text) {
    content.push({ type: "text", text });
  }
}

function parseChatContent(rawContent: unknown, allowImages: boolean): CanonicalContentBlock[] {
  const blocks: CanonicalContentBlock[] = [];
  if (typeof rawContent === "string") {
    pushText(blocks, rawContent);
    return blocks;
  }

  if (!Array.isArray(rawContent)) {
    return blocks;
  }

  for (const entry of rawContent) {
    const object = asObject(entry);
    if (!object || typeof object.type !== "string") {
      continue;
    }

    if (object.type === "text") {
      pushText(blocks, typeof object.text === "string" ? object.text : "");
      continue;
    }

    if (allowImages && object.type === "image_url") {
      const image = asObject(object.image_url);
      const url = typeof image?.url === "string" ? image.url : typeof object.image_url === "string" ? object.image_url : undefined;
      if (!url) {
        continue;
      }
      const parsed = parseDataUrl(url);
      blocks.push({ type: "image", mediaType: parsed.mediaType, data: parsed.data });
    }
  }

  return blocks;
}

function parseResponsesContent(rawContent: unknown, allowImages: boolean): CanonicalContentBlock[] {
  const blocks: CanonicalContentBlock[] = [];
  if (typeof rawContent === "string") {
    pushText(blocks, rawContent);
    return blocks;
  }

  if (!Array.isArray(rawContent)) {
    return blocks;
  }

  for (const entry of rawContent) {
    const object = asObject(entry);
    if (!object || typeof object.type !== "string") {
      continue;
    }

    if (["text", "input_text", "output_text"].includes(object.type)) {
      pushText(blocks, typeof object.text === "string" ? object.text : "");
      continue;
    }

    if (allowImages && ["input_image", "image_url", "image"].includes(object.type)) {
      const imageUrlObject = asObject(object.image_url);
      const url = typeof imageUrlObject?.url === "string"
        ? imageUrlObject.url
        : typeof object.url === "string"
          ? object.url
          : typeof object.image_url === "string"
            ? object.image_url
            : undefined;
      if (!url) {
        continue;
      }
      const parsed = parseDataUrl(url);
      blocks.push({ type: "image", mediaType: parsed.mediaType, data: parsed.data });
    }
  }

  return blocks;
}

function coerceModel(model: unknown): OpenAIModelId {
  if (typeof model === "string" && isSupportedModel(model)) {
    return model;
  }
  throw new AppError(400, "unsupported_model", `Unsupported model: ${String(model)}`);
}

function normalizeThinking(raw: unknown): ThinkingConfig | undefined {
  const object = asObject(raw);
  if (!object || typeof object.type !== "string") {
    return undefined;
  }

  if (object.type === "enabled") {
    return {
      type: "enabled",
      budget_tokens: typeof object.budget_tokens === "number" ? object.budget_tokens : undefined,
    };
  }

  if (object.type === "adaptive") {
    const effort = typeof object.effort === "string" && ["low", "medium", "high"].includes(object.effort)
      ? (object.effort as ThinkingConfig["effort"])
      : undefined;
    return { type: "adaptive", effort };
  }

  return undefined;
}

function normalizeResponsesReasoning(raw: unknown): ThinkingConfig | undefined {
  const object = asObject(raw);
  if (!object || typeof object.effort !== "string") {
    return undefined;
  }
  const effort = ["low", "medium", "high"].includes(object.effort) ? (object.effort as ThinkingConfig["effort"]) : "high";
  return { type: "adaptive", effort };
}

export function normalizeChatRequest(body: unknown): NormalizedRequest {
  const object = asObject(body);
  if (!object) {
    throw new AppError(400, "invalid_request", "Chat request body must be an object.");
  }

  const rawMessages = Array.isArray(object.messages) ? object.messages : null;
  if (!rawMessages || rawMessages.length === 0) {
    throw new AppError(400, "invalid_request", "messages must be a non-empty array.");
  }

  const tools = normalizeToolList(object.tools);
  const messages: CanonicalMessage[] = [];
  const systemParts: string[] = [];

  for (const rawMessage of rawMessages) {
    const messageObject = asObject(rawMessage);
    if (!messageObject || typeof messageObject.role !== "string") {
      continue;
    }

    if (messageObject.role === "system" || messageObject.role === "developer") {
      systemParts.push(coerceText(messageObject.content));
      continue;
    }

    if (messageObject.role === "user") {
      messages.push({ role: "user", content: parseChatContent(messageObject.content, true) });
      continue;
    }

    if (messageObject.role === "assistant") {
      const content = parseChatContent(messageObject.content, false);
      if (typeof messageObject.reasoning_content === "string" && messageObject.reasoning_content) {
        content.unshift({ type: "thinking", thinking: messageObject.reasoning_content });
      }

      const toolCalls = Array.isArray(messageObject.tool_calls) ? messageObject.tool_calls : [];
      for (const rawToolCall of toolCalls) {
        const toolCallObject = asObject(rawToolCall);
        const functionObject = asObject(toolCallObject?.function);
        if (!toolCallObject || typeof toolCallObject.id !== "string" || typeof functionObject?.name !== "string") {
          continue;
        }
        let input: JsonObject = {};
        if (typeof functionObject.arguments === "string") {
          try {
            input = JSON.parse(functionObject.arguments) as JsonObject;
          } catch {
            throw new AppError(400, "invalid_tool_arguments", `Tool arguments for ${functionObject.name} must be valid JSON.`);
          }
        }
        content.push({ type: "tool_use", id: toolCallObject.id, name: functionObject.name, input });
      }

      messages.push({ role: "assistant", content });
      continue;
    }

    if (messageObject.role === "tool") {
      const toolUseId = typeof messageObject.tool_call_id === "string" ? messageObject.tool_call_id : undefined;
      if (!toolUseId) {
        throw new AppError(400, "invalid_tool_message", "Tool messages must include tool_call_id.");
      }
      messages.push({
        role: "user",
        content: [{ type: "tool_result", toolUseId, content: coerceText(messageObject.content) }],
      });
    }
  }

  return {
    source: "chat.completions",
    model: coerceModel(object.model),
    stream: Boolean(object.stream),
    system: systemParts.filter(Boolean).join("\n\n") || undefined,
    messages,
    tools,
    toolChoice: normalizeToolChoice(object.tool_choice, tools),
    thinking: normalizeThinking(object.thinking),
    maxOutputTokens: typeof object.max_tokens === "number" ? object.max_tokens : undefined,
  };
}

export function normalizeResponsesRequest(body: unknown): NormalizedRequest {
  const object = asObject(body);
  if (!object) {
    throw new AppError(400, "invalid_request", "Responses request body must be an object.");
  }

  const tools = normalizeToolList(object.tools);
  const messages: CanonicalMessage[] = [];
  const systemParts: string[] = [];

  if (typeof object.instructions === "string" && object.instructions) {
    systemParts.push(object.instructions);
  }

  const input = object.input;
  if (typeof input === "string") {
    messages.push({ role: "user", content: [{ type: "text", text: input }] });
  } else if (Array.isArray(input)) {
    for (const rawItem of input) {
      const item = asObject(rawItem);
      if (!item) {
        continue;
      }

      const type = typeof item.type === "string" ? item.type : (typeof item.role === "string" ? "message" : "");
      if (type === "message") {
        const role = typeof item.role === "string" ? item.role : "user";
        if (role === "system" || role === "developer") {
          systemParts.push(coerceText(item.content));
          continue;
        }
        messages.push({
          role: role === "assistant" ? "assistant" : "user",
          content: parseResponsesContent(item.content, role !== "assistant"),
        });
        continue;
      }

      if (type === "function_call") {
        let inputObject: JsonObject = {};
        if (typeof item.arguments === "string") {
          inputObject = JSON.parse(item.arguments) as JsonObject;
        } else if (asObject(item.arguments)) {
          inputObject = item.arguments as JsonObject;
        }
        messages.push({
          role: "assistant",
          content: [{
            type: "tool_use",
            id: typeof item.call_id === "string" ? item.call_id : randomUUID(),
            name: typeof item.name === "string" ? item.name : "function",
            input: inputObject,
          }],
        });
        continue;
      }

      if (type === "function_call_output") {
        const callId = typeof item.call_id === "string" ? item.call_id : undefined;
        if (!callId) {
          continue;
        }
        messages.push({
          role: "user",
          content: [{ type: "tool_result", toolUseId: callId, content: coerceText(item.output) }],
        });
      }
    }
  }

  if (messages.length === 0) {
    throw new AppError(400, "invalid_request", "input must contain at least one user, assistant, or tool item.");
  }

  return {
    source: "responses",
    model: coerceModel(object.model),
    stream: Boolean(object.stream),
    system: systemParts.filter(Boolean).join("\n\n") || undefined,
    messages,
    tools,
    toolChoice: normalizeToolChoice(object.tool_choice, tools),
    thinking: normalizeThinking(object.thinking) || normalizeResponsesReasoning(object.reasoning),
    maxOutputTokens: typeof object.max_output_tokens === "number"
      ? object.max_output_tokens
      : typeof object.max_tokens === "number"
        ? object.max_tokens
        : undefined,
  };
}

