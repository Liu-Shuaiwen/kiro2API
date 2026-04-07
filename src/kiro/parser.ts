import { randomUUID } from "node:crypto";
import type { KiroResponseEnvelope, ParsedToolCall } from "../types.js";

const THINK_START = "<thinking>";
const THINK_END = "</thinking>";

type RawParserEvent =
  | { type: "content"; content: string }
  | { type: "tool_start"; id: string; name: string }
  | { type: "tool_delta"; id: string; argumentsDelta: string }
  | { type: "tool_end"; id: string }
  | { type: "context_usage"; percentage: number };

function isRecognizedPayload(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const payload = value as Record<string, unknown>;
  return ["content", "name", "input", "stop", "contextUsagePercentage", "toolUseId", "followupPrompt"].some(
    (key) => key in payload,
  );
}

function findMatchingBrace(text: string, startIndex: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = startIndex; index < text.length; index += 1) {
    const char = text[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
}

function extractNextJsonObject(buffer: string): { start: number; end: number; value: Record<string, unknown> } | null {
  for (let start = 0; start < buffer.length; start += 1) {
    if (buffer[start] !== "{") {
      continue;
    }
    const end = findMatchingBrace(buffer, start);
    if (end === -1) {
      return null;
    }
    const candidate = buffer.slice(start, end + 1);
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (isRecognizedPayload(parsed)) {
        return { start, end, value: parsed };
      }
    } catch {
      continue;
    }
  }
  return null;
}

export function parseBracketToolCalls(text: string): { cleanText: string; toolCalls: ParsedToolCall[] } {
  const toolCalls: ParsedToolCall[] = [];
  let cursor = 0;
  let clean = "";

  while (cursor < text.length) {
    const calledIndex = text.indexOf("[Called ", cursor);
    if (calledIndex === -1) {
      clean += text.slice(cursor);
      break;
    }

    clean += text.slice(cursor, calledIndex);
    const argsMarker = text.indexOf(" with args:", calledIndex);
    if (argsMarker === -1) {
      clean += text.slice(calledIndex);
      break;
    }

    const name = text.slice(calledIndex + 8, argsMarker).trim();
    const jsonStart = text.indexOf("{", argsMarker);
    if (jsonStart === -1) {
      clean += text.slice(calledIndex);
      break;
    }

    const jsonEnd = findMatchingBrace(text, jsonStart);
    if (jsonEnd === -1) {
      clean += text.slice(calledIndex);
      break;
    }

    const closingBracket = text.indexOf("]", jsonEnd);
    if (closingBracket === -1) {
      clean += text.slice(calledIndex);
      break;
    }

    toolCalls.push({
      id: `call_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      name,
      arguments: text.slice(jsonStart, jsonEnd + 1),
    });

    cursor = closingBracket + 1;
  }

  return { cleanText: clean.trim(), toolCalls };
}

export class RawKiroStreamParser {
  private buffer = "";
  private activeToolId?: string;

  pushChunk(chunk: string): RawParserEvent[] {
    this.buffer += chunk;
    const events: RawParserEvent[] = [];

    while (true) {
      const extracted = extractNextJsonObject(this.buffer);
      if (!extracted) {
        break;
      }

      const payload = extracted.value;
      this.buffer = this.buffer.slice(extracted.end + 1);

      if (typeof payload.content === "string" && payload.followupPrompt === undefined) {
        events.push({ type: "content", content: payload.content });
      }

      if (typeof payload.name === "string" && typeof payload.toolUseId === "string") {
        this.activeToolId = payload.toolUseId;
        events.push({ type: "tool_start", id: payload.toolUseId, name: payload.name });
      }

      if (payload.input !== undefined && this.activeToolId) {
        const delta = typeof payload.input === "string"
          ? payload.input
          : JSON.stringify(payload.input);
        events.push({ type: "tool_delta", id: this.activeToolId, argumentsDelta: delta });
      }

      if (payload.stop !== undefined && this.activeToolId) {
        events.push({ type: "tool_end", id: this.activeToolId });
        this.activeToolId = undefined;
      }

      if (typeof payload.contextUsagePercentage === "number") {
        events.push({ type: "context_usage", percentage: payload.contextUsagePercentage });
      }
    }

    return events;
  }
}

export function splitThinkingBlocks(text: string): { text: string; reasoning: string } {
  const start = text.indexOf(THINK_START);
  if (start === -1) {
    return { text, reasoning: "" };
  }

  const end = text.indexOf(THINK_END, start + THINK_START.length);
  if (end === -1) {
    return { text: "", reasoning: text.slice(start + THINK_START.length).trim() };
  }

  const before = text.slice(0, start).trim();
  const reasoning = text.slice(start + THINK_START.length, end).trim();
  const after = text.slice(end + THINK_END.length).replace(/^\s+/, "").trim();
  return {
    text: [before, after].filter(Boolean).join("\n\n"),
    reasoning,
  };
}

export class ThinkingStreamParser {
  private buffer = "";
  private inThinking = false;
  private sawThinking = false;
  private stripLeadingThinkingNewline = false;
  private stripLeadingTextNewlines = false;

  constructor(private readonly enabled: boolean) {}

  push(text: string): Array<{ type: "text" | "reasoning"; text: string }> {
    if (!this.enabled) {
      return text ? [{ type: "text", text }] : [];
    }

    this.buffer += text;
    const output: Array<{ type: "text" | "reasoning"; text: string }> = [];

    while (this.buffer.length > 0) {
      if (!this.inThinking && !this.sawThinking) {
        const start = this.buffer.indexOf(THINK_START);
        if (start === -1) {
          const safeLength = Math.max(0, this.buffer.length - THINK_START.length + 1);
          if (safeLength === 0) {
            break;
          }
          output.push({ type: "text", text: this.buffer.slice(0, safeLength) });
          this.buffer = this.buffer.slice(safeLength);
          continue;
        }

        if (start > 0) {
          output.push({ type: "text", text: this.buffer.slice(0, start) });
        }
        this.buffer = this.buffer.slice(start + THINK_START.length);
        this.inThinking = true;
        this.stripLeadingThinkingNewline = true;
        continue;
      }

      if (this.inThinking) {
        if (this.stripLeadingThinkingNewline) {
          if (this.buffer.startsWith("\r\n")) {
            this.buffer = this.buffer.slice(2);
          } else if (this.buffer.startsWith("\n")) {
            this.buffer = this.buffer.slice(1);
          }
          this.stripLeadingThinkingNewline = false;
        }

        const end = this.buffer.indexOf(THINK_END);
        if (end === -1) {
          const safeLength = Math.max(0, this.buffer.length - THINK_END.length + 1);
          if (safeLength === 0) {
            break;
          }
          output.push({ type: "reasoning", text: this.buffer.slice(0, safeLength) });
          this.buffer = this.buffer.slice(safeLength);
          continue;
        }

        if (end > 0) {
          output.push({ type: "reasoning", text: this.buffer.slice(0, end) });
        }
        this.buffer = this.buffer.slice(end + THINK_END.length);
        this.inThinking = false;
        this.sawThinking = true;
        this.stripLeadingTextNewlines = true;
        continue;
      }

      if (this.stripLeadingTextNewlines) {
        if (this.buffer.startsWith("\r\n\r\n")) {
          this.buffer = this.buffer.slice(4);
        } else if (this.buffer.startsWith("\n\n")) {
          this.buffer = this.buffer.slice(2);
        }
        this.stripLeadingTextNewlines = false;
      }

      output.push({ type: "text", text: this.buffer });
      this.buffer = "";
    }

    return output.filter((entry) => entry.text.length > 0);
  }

  flush(): Array<{ type: "text" | "reasoning"; text: string }> {
    if (!this.buffer) {
      return [];
    }

    const remainder = this.buffer;
    this.buffer = "";
    if (this.inThinking) {
      return remainder ? [{ type: "reasoning", text: remainder }] : [];
    }
    return remainder ? [{ type: "text", text: remainder }] : [];
  }
}

export function parseKiroResponse(raw: string): KiroResponseEnvelope {
  const parser = new RawKiroStreamParser();
  const events = parser.pushChunk(raw);
  let text = "";
  let contextUsagePercentage: number | undefined;
  const toolCalls = new Map<string, ParsedToolCall>();

  for (const event of events) {
    if (event.type === "content") {
      text += event.content;
    } else if (event.type === "tool_start") {
      toolCalls.set(event.id, { id: event.id, name: event.name, arguments: "" });
    } else if (event.type === "tool_delta") {
      const current = toolCalls.get(event.id);
      if (current) {
        current.arguments += event.argumentsDelta;
      }
    } else if (event.type === "context_usage") {
      contextUsagePercentage = event.percentage;
    }
  }

  const bracket = parseBracketToolCalls(text);
  for (const toolCall of bracket.toolCalls) {
    toolCalls.set(toolCall.id, toolCall);
  }

  const split = splitThinkingBlocks(bracket.cleanText);
  return {
    text: split.text,
    reasoning: split.reasoning,
    toolCalls: [...toolCalls.values()],
    contextUsagePercentage,
  };
}
