import { randomUUID } from "node:crypto";
import type { KiroClientLike, NormalizedRequest, ParsedToolCall, TokenUsage } from "../types.js";

function buildReasoningItem(id: string, reasoning: string) {
  return {
    id,
    type: "reasoning",
    status: "completed",
    summary: [{ type: "summary_text", text: reasoning }],
  };
}

function buildMessageItem(id: string, text: string) {
  return {
    id,
    type: "message",
    role: "assistant",
    status: "completed",
    content: [{ type: "output_text", text, annotations: [], logprobs: [] }],
  };
}

function buildToolItem(toolCall: ParsedToolCall) {
  return {
    id: toolCall.id,
    type: "function_call",
    call_id: toolCall.id,
    name: toolCall.name,
    arguments: toolCall.arguments,
    status: "completed",
  };
}

function buildUsage(usage: TokenUsage) {
  return {
    input_tokens: usage.input_tokens,
    output_tokens: usage.output_tokens,
    total_tokens: usage.total_tokens,
    input_tokens_details: {
      cached_tokens: usage.input_tokens_details?.cached_tokens || 0,
    },
    output_tokens_details: {
      reasoning_tokens: usage.output_tokens_details?.reasoning_tokens || 0,
    },
  };
}

export async function buildResponsesResponse(client: KiroClientLike, request: NormalizedRequest) {
  const result = await client.generate(request);
  const output = [] as Array<Record<string, unknown>>;
  if (result.reasoning) {
    output.push(buildReasoningItem(`rs_${randomUUID().replace(/-/g, "")}`, result.reasoning));
  }
  if (result.text || output.length === 0) {
    output.push(buildMessageItem(`msg_${randomUUID().replace(/-/g, "")}`, result.text));
  }
  for (const toolCall of result.toolCalls) {
    output.push(buildToolItem(toolCall));
  }

  return {
    id: `resp_${randomUUID().replace(/-/g, "")}`,
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status: "completed",
    model: request.model,
    output,
    usage: buildUsage(result.usage),
  };
}

export async function* streamResponses(client: KiroClientLike, request: NormalizedRequest): AsyncIterable<object> {
  const responseId = `resp_${randomUUID().replace(/-/g, "")}`;
  const messageId = `msg_${randomUUID().replace(/-/g, "")}`;
  const reasoningId = `rs_${randomUUID().replace(/-/g, "")}`;
  const createdAt = Math.floor(Date.now() / 1000);
  const toolIndexes = new Map<string, number>();
  let nextIndex = 0;
  let reasoningStarted = false;
  let messageStarted = false;
  let textBuffer = "";
  let reasoningBuffer = "";

  yield {
    type: "response.created",
    response: { id: responseId, object: "response", created_at: createdAt, status: "in_progress", model: request.model, output: [] },
  };
  yield {
    type: "response.in_progress",
    response: { id: responseId, object: "response", created_at: createdAt, status: "in_progress", model: request.model, output: [] },
  };

  for await (const event of client.streamGenerate(request)) {
    if (event.type === "reasoning") {
      if (!reasoningStarted) {
        reasoningStarted = true;
        yield {
          type: "response.output_item.added",
          output_index: nextIndex,
          item: { id: reasoningId, type: "reasoning", status: "in_progress", summary: [] },
        };
        nextIndex += 1;
      }
      reasoningBuffer += event.text;
      yield { type: "response.reasoning.delta", item_id: reasoningId, output_index: 0, delta: event.text };
      continue;
    }

    if (event.type === "text") {
      if (!messageStarted) {
        messageStarted = true;
        const outputIndex = nextIndex;
        nextIndex += 1;
        yield {
          type: "response.output_item.added",
          output_index: outputIndex,
          item: { id: messageId, type: "message", role: "assistant", status: "in_progress", content: [] },
        };
        yield {
          type: "response.content_part.added",
          item_id: messageId,
          output_index: outputIndex,
          content_index: 0,
          part: { type: "output_text", text: "", annotations: [], logprobs: [] },
        };
      }
      textBuffer += event.text;
      yield {
        type: "response.output_text.delta",
        item_id: messageId,
        output_index: reasoningStarted ? 1 : 0,
        content_index: 0,
        delta: event.text,
      };
      continue;
    }

    if (event.type === "tool_start") {
      const outputIndex = nextIndex;
      nextIndex += 1;
      toolIndexes.set(event.id, outputIndex);
      yield {
        type: "response.output_item.added",
        output_index: outputIndex,
        item: { id: event.id, type: "function_call", call_id: event.id, name: event.name, arguments: "", status: "in_progress" },
      };
      continue;
    }

    if (event.type === "tool_delta") {
      yield {
        type: "response.function_call_arguments.delta",
        item_id: event.id,
        output_index: toolIndexes.get(event.id) || 0,
        delta: event.argumentsDelta,
      };
      continue;
    }

    if (event.type === "tool_end") {
      yield {
        type: "response.function_call_arguments.done",
        item_id: event.id,
        output_index: toolIndexes.get(event.id) || 0,
      };
      continue;
    }

    if (event.type === "done") {
      if (reasoningStarted) {
        yield { type: "response.reasoning.done", item_id: reasoningId, output_index: 0, text: reasoningBuffer };
        yield { type: "response.output_item.done", output_index: 0, item: buildReasoningItem(reasoningId, reasoningBuffer) };
      }
      if (messageStarted) {
        const messageIndex = reasoningStarted ? 1 : 0;
        yield { type: "response.output_text.done", item_id: messageId, output_index: messageIndex, content_index: 0, text: textBuffer };
        yield { type: "response.content_part.done", item_id: messageId, output_index: messageIndex, content_index: 0, part: { type: "output_text", text: textBuffer, annotations: [], logprobs: [] } };
        yield { type: "response.output_item.done", output_index: messageIndex, item: buildMessageItem(messageId, textBuffer) };
      }
      for (const toolCall of event.toolCalls) {
        yield { type: "response.output_item.done", output_index: toolIndexes.get(toolCall.id) || 0, item: buildToolItem(toolCall) };
      }

      const output = [] as Array<Record<string, unknown>>;
      if (reasoningStarted) {
        output.push(buildReasoningItem(reasoningId, reasoningBuffer));
      }
      if (messageStarted || output.length === 0) {
        output.push(buildMessageItem(messageId, textBuffer));
      }
      for (const toolCall of event.toolCalls) {
        output.push(buildToolItem(toolCall));
      }

      yield {
        type: "response.completed",
        response: {
          id: responseId,
          object: "response",
          created_at: createdAt,
          status: "completed",
          model: request.model,
          output,
          usage: buildUsage(event.usage),
        },
      };
    }
  }
}
