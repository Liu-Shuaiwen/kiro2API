import { randomUUID } from "node:crypto";
import type { KiroClientLike, NormalizedRequest, ParsedToolCall, TokenUsage } from "../types.js";

function toOpenAIToolCalls(toolCalls: ParsedToolCall[]) {
  return toolCalls.map((toolCall) => ({
    id: toolCall.id,
    type: "function",
    function: {
      name: toolCall.name,
      arguments: toolCall.arguments || "{}",
    },
  }));
}

function buildChunk(id: string, created: number, model: string, delta: Record<string, unknown>, finishReason: string | null, usage?: TokenUsage) {
  return {
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
    ...(usage ? { usage } : {}),
  };
}

export async function buildChatCompletionResponse(client: KiroClientLike, request: NormalizedRequest) {
  const result = await client.generate(request);
  return {
    id: `chatcmpl_${randomUUID().replace(/-/g, "")}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: request.model,
    choices: [{
      index: 0,
      message: {
        role: "assistant",
        content: result.text,
        ...(result.reasoning ? { reasoning_content: result.reasoning } : {}),
        ...(result.toolCalls.length > 0 ? { tool_calls: toOpenAIToolCalls(result.toolCalls) } : {}),
      },
      finish_reason: result.toolCalls.length > 0 ? "tool_calls" : "stop",
    }],
    usage: {
      prompt_tokens: result.usage.input_tokens,
      completion_tokens: result.usage.output_tokens,
      total_tokens: result.usage.total_tokens,
      prompt_tokens_details: {
        cached_tokens: result.usage.input_tokens_details?.cached_tokens || 0,
      },
      completion_tokens_details: {
        reasoning_tokens: result.usage.output_tokens_details?.reasoning_tokens || 0,
      },
    },
  };
}

export async function* streamChatCompletion(
  client: KiroClientLike,
  request: NormalizedRequest,
  includeUsage = false,
): AsyncIterable<object> {
  const id = `chatcmpl_${randomUUID().replace(/-/g, "")}`;
  const created = Math.floor(Date.now() / 1000);
  const toolIndexes = new Map<string, number>();
  let nextToolIndex = 0;

  yield buildChunk(id, created, request.model, { role: "assistant" }, null);

  for await (const event of client.streamGenerate(request)) {
    if (event.type === "text") {
      yield buildChunk(id, created, request.model, { content: event.text }, null);
      continue;
    }

    if (event.type === "reasoning") {
      yield buildChunk(id, created, request.model, { reasoning_content: event.text }, null);
      continue;
    }

    if (event.type === "tool_start") {
      const index = nextToolIndex;
      nextToolIndex += 1;
      toolIndexes.set(event.id, index);
      yield buildChunk(id, created, request.model, {
        tool_calls: [{
          index,
          id: event.id,
          type: "function",
          function: { name: event.name, arguments: "" },
        }],
      }, null);
      continue;
    }

    if (event.type === "tool_delta") {
      const index = toolIndexes.get(event.id) ?? 0;
      yield buildChunk(id, created, request.model, {
        tool_calls: [{ index, function: { arguments: event.argumentsDelta } }],
      }, null);
      continue;
    }

    if (event.type === "done") {
      if (includeUsage) {
        yield {
          id,
          object: "chat.completion.chunk",
          created,
          model: request.model,
          choices: [],
          usage: event.usage,
        };
      }
      yield buildChunk(id, created, request.model, {}, event.toolCalls.length > 0 ? "tool_calls" : "stop");
    }
  }
}
