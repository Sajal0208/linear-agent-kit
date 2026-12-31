import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseJournalLine } from "./logParser";

// Records in the shape `journalctl -u cyrus -o json` prints; MESSAGE follows Cyrus 0.2.73's
// Logger.formatPrefix (packages/core/src/logging/Logger.ts).
const lines = readFileSync(join(__dirname, "fixtures/journal.jsonl"), "utf8").split("\n");
const parse = (i: number) => parseJournalLine(lines[i]);

describe("parseJournalLine", () => {
  it("parses a prefixed line with session context", () => {
    expect(parse(1)).toEqual({
      id: "s=abc;i=1",
      ts: Date.parse("2026-10-30T10:00:01.000Z"),
      level: "INFO",
      component: "EdgeWorker",
      session: "1a2b3c4d",
      issue: "ACM-12",
      repo: "acme-backend",
      event: null,
      attrs: null,
      message: "Created worktree at /home/ubuntu/.cyrus/worktrees/ACM-12",
    });
  });

  it("parses an event line without context", () => {
    const e = parse(0)!;
    expect(e.event).toBe("webhook_received");
    expect(e.attrs).toEqual({ source: "linear", action: "created", type: "AgentSessionEvent" });
    expect(e.issue).toBeNull();
    expect(e.session).toBeNull();
    expect(e.message).toBe("webhook_received");
  });

  it("parses an event line with context", () => {
    const e = parse(2)!;
    expect(e.event).toBe("session_started");
    expect(e.issue).toBe("ACM-12");
    expect(e.attrs).toEqual({ model: "claude-opus-4-5", claudeSessionId: null });
  });

  it("reads WARN, ERROR and DEBUG levels from the prefix", () => {
    expect(parse(3)!.level).toBe("WARN");
    expect(parse(4)!.level).toBe("ERROR");
    expect(parse(7)!.level).toBe("DEBUG");
    expect(parse(7)!.session).toBe("9f8e7d6c");
  });

  it("redacts secrets in the message", () => {
    expect(parse(4)!.message).toBe(
      "Session error: request failed (Authorization: Bearer [REDACTED])",
    );
  });

  it("falls back to journald PRIORITY and timestamp for an unprefixed line", () => {
    const e = parse(5)!;
    expect(e.level).toBe("ERROR");
    expect(e.ts).toBe(Date.parse("2026-10-30T10:00:05.000Z"));
    expect(e.component).toBeNull();
    expect(e.message).toBe(
      "    at ClaudeRunner.start (file:///home/ubuntu/.npm-global/lib/node_modules/cyrus-ai/dist/index.js:1:1)",
    );
  });

  it("decodes a MESSAGE that journald sent as a byte array", () => {
    const e = parse(6)!;
    expect(e.issue).toBe("ACM-13");
    expect(e.message.startsWith("caf")).toBe(true);
  });

  it("returns null for a line that is not JSON or has no MESSAGE", () => {
    expect(parse(8)).toBeNull();
    expect(parseJournalLine("")).toBeNull();
    expect(parseJournalLine('{"PRIORITY":"6"}')).toBeNull();
  });

  it("keeps the event name when the attrs are not valid JSON", () => {
    const e = parseJournalLine(
      JSON.stringify({ MESSAGE: "2026-10-30T10:00:00.000Z [INFO ] [X] [event:oops] {bad" }),
    )!;
    expect(e.event).toBe("oops");
    expect(e.attrs).toBeNull();
  });
});
