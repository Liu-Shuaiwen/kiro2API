import test from "node:test";
import assert from "node:assert/strict";
import { parseBracketToolCalls, RawKiroStreamParser, splitThinkingBlocks, ThinkingStreamParser } from "../src/kiro/parser.js";

test("parseBracketToolCalls extracts tool calls and removes them from text", () => {
  const input = 'Before [Called run_shell with args: {"cmd":"dir"}] after';
  const parsed = parseBracketToolCalls(input);
  assert.equal(parsed.toolCalls.length, 1);
  assert.equal(parsed.toolCalls[0]?.name, "run_shell");
  assert.match(parsed.toolCalls[0]?.arguments || "", /"cmd":"dir"/);
  assert.equal(parsed.cleanText, "Before  after");
});

test("splitThinkingBlocks separates reasoning from visible text", () => {
  const parsed = splitThinkingBlocks("<thinking>secret plan</thinking>\n\nfinal answer");
  assert.equal(parsed.reasoning, "secret plan");
  assert.equal(parsed.text, "final answer");
});

test("RawKiroStreamParser parses content and tool events from fragmented input", () => {
  const parser = new RawKiroStreamParser();
  const chunk1 = ':message-typeevent{"content":"hel"}:message-typeevent{"name":"run"';
  const chunk2 = ',"toolUseId":"tool_1"}:message-typeevent{"input":"{\\"cmd\\":\\"echo hi\\"}"}:message-typeevent{"stop":true}:message-typeevent{"content":"lo"}';
  const events = [...parser.pushChunk(chunk1), ...parser.pushChunk(chunk2)];
  assert.deepEqual(events.map((event) => event.type), ["content", "tool_start", "tool_delta", "tool_end", "content"]);
});

test("ThinkingStreamParser emits reasoning before text when thinking tags are streamed", () => {
  const parser = new ThinkingStreamParser(true);
  const pieces = [
    ...parser.push("<thinking>abc"),
    ...parser.push("</thinking>\n\nxyz"),
    ...parser.flush(),
  ];
  assert.deepEqual(pieces, [
    { type: "reasoning", text: "abc" },
    { type: "text", text: "xyz" },
  ]);
});
