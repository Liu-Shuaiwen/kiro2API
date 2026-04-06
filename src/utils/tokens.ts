import type { NormalizedRequest, ParsedToolCall, TokenUsage } from "../types.js";

export function estimateTextTokens(text: string): number {
  if (!text) {
    return 0;
  }
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimateRequestTokens(request: NormalizedRequest): number {
  let total = 0;
  total += estimateTextTokens(request.system || "");
  for (const message of request.messages) {
    for (const block of message.content) {
      switch (block.type) {
        case "text":
          total += estimateTextTokens(block.text);
          break;
        case "thinking":
          total += estimateTextTokens(block.thinking);
          break;
        case "tool_result":
          total += estimateTextTokens(block.content);
          break;
        case "tool_use":
          total += estimateTextTokens(JSON.stringify(block.input));
          break;
        case "image":
          total += 256;
          break;
      }
    }
  }
  for (const tool of request.tools) {
    total += estimateTextTokens(tool.name);
    total += estimateTextTokens(tool.description);
    total += estimateTextTokens(JSON.stringify(tool.parameters));
  }
  return total;
}

export function buildUsage(
  inputTokens: number,
  text: string,
  reasoning: string,
  toolCalls: ParsedToolCall[],
): TokenUsage {
  let outputTokens = estimateTextTokens(text) + estimateTextTokens(reasoning);
  for (const toolCall of toolCalls) {
    outputTokens += estimateTextTokens(toolCall.arguments);
    outputTokens += estimateTextTokens(toolCall.name);
  }

  return {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    total_tokens: inputTokens + outputTokens,
    output_tokens_details: {
      reasoning_tokens: estimateTextTokens(reasoning),
    },
  };
}
