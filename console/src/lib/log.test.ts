import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseJournalLine, redact, issueIdOf } from "./log";

const fixtureLines = readFileSync(path.join(__dirname, "fixtures", "journal-sample.jsonl"), "utf8").split("\n");

describe("redact", () => {
  it.each([
    ["key sk-ant-api03-abcDEF123_-xyz end", "key sk-ant-REDACTED end"],
    ["lin_oauth_0123456789abcdef0123456789abcdef", "lin_oauth_0123456789abcdef0123456789abcdef"],
    ["ghp_abcdefghijklmnopqrstuvwxyz0123456789", "ghp_REDACTED"],
    ["github_pat_11AAAA_bbbb", "github_pat_REDACTED"],
    ["url?token=abc123&x=1", "url?token=REDACTED&x=1"],
    ["Authorization: Bearer eyJhbGciOi.payload.sig", "Authorization: Bearer REDACTED"],
  ])("redacts %s", (input, out) => expect(redact(input)).toBe(out));

  it("redacts lin_api_ keys", () => {
    expect(redact("LINEAR_API_KEY=lin_api_AbC123xyz done")).toBe("LINEAR_API_KEY=lin_api_REDACTED done");
  });

  it("redacts a token= value ending at whitespace", () => {
    expect(redact("GET /x?token=abc123 HTTP/1.1")).toBe("GET /x?token=REDACTED HTTP/1.1");
  });

  it("redacts several secrets in one string", () => {
    expect(redact("a sk-ant-xyz b ghp_123 c Bearer q.w.e")).toBe("a sk-ant-REDACTED b ghp_REDACTED c Bearer REDACTED");
  });

  it("leaves a normal fixture message unchanged", () => {
    const msg = JSON.parse(fixtureLines[0]).MESSAGE as string;
    expect(redact(msg)).toBe(msg);
    const warn = JSON.parse(fixtureLines.find((l) => l.includes("[WARN ]"))!).MESSAGE as string;
    expect(redact(warn)).toBe(warn);
  });
});

describe("parseJournalLine", () => {
  it("extracts ts, level, message, issue id", () => {
    const line = JSON.stringify({ __REALTIME_TIMESTAMP: "1793343405335535", MESSAGE: "2026-10-30T07:54:32.341Z [INFO ] [EdgeWorker] Session started for AGT-12: Fix typo", _SYSTEMD_UNIT: "cyrus.service" });
    expect(parseJournalLine(line)).toMatchObject({ level: "INFO", issue: "AGT-12", unit: "cyrus", message: expect.stringContaining("Session started") });
  });
  it("returns null on junk", () => { expect(parseJournalLine("not json")).toBeNull(); });
  it("issueIdOf finds TEAM-123 anywhere", () => { expect(issueIdOf("worktree /home/x/.cyrus/worktrees/AGT-7-fix")).toBe("AGT-7"); });

  it("converts the microsecond timestamp to ISO", () => {
    const line = JSON.stringify({ __REALTIME_TIMESTAMP: "1793348447835967", MESSAGE: "hi", _SYSTEMD_UNIT: "cyrus.service" });
    expect(parseJournalLine(line)?.ts).toBe("2026-10-30T08:20:47.835Z");
  });

  it("returns null when MESSAGE is missing or the JSON is not an object", () => {
    expect(parseJournalLine(JSON.stringify({ __REALTIME_TIMESTAMP: "1793348447835967" }))).toBeNull();
    expect(parseJournalLine("42")).toBeNull();
    expect(parseJournalLine("null")).toBeNull();
    expect(parseJournalLine("")).toBeNull();
  });

  it("parses a WARN fixture line with trimmed level and component", () => {
    const parsed = parseJournalLine(fixtureLines.find((l) => l.includes("[WARN ]"))!);
    expect(parsed).toMatchObject({
      level: "WARN",
      unit: "cyrus",
      component: "LinearEventTransport",
      issue: null,
      message: expect.stringContaining("Rejected Linear webhook"),
    });
  });

  it("gives level null for a fixture line without a [LEVEL] tag", () => {
    const raw = fixtureLines.find((l) => l.includes("Managing 4 repositories"))!;
    expect(parseJournalLine(raw)).toMatchObject({ level: null, issue: null, unit: "cyrus", message: "📦 Managing 4 repositories:" });
  });

  it("does not take the ISO date in a plain Cyrus line for an issue id", () => {
    const parsed = parseJournalLine(fixtureLines[0]);
    expect(parsed?.issue).toBeNull();
    expect(parsed?.level).toBe("INFO");
  });

  it("parses every fixture line without throwing", () => {
    for (const raw of fixtureLines) {
      const parsed = parseJournalLine(raw);
      if (raw.trim()) expect(parsed).not.toBeNull();
    }
  });

  it("no fixture line yields an issue id", () => {
    for (const raw of fixtureLines.filter((l) => l.trim())) expect(parseJournalLine(raw)?.issue).toBeNull();
  });
});

describe("issueIdOf", () => {
  it("ignores encodings and hash names", () => {
    expect(issueIdOf("charset UTF-8 and SHA-256, ISO-8601")).toBeNull();
  });
  it("still finds a real id next to them", () => {
    expect(issueIdOf("UTF-8 decoded for PIN-42")).toBe("PIN-42");
  });
  it("ignores an ISO timestamp", () => {
    expect(issueIdOf("2026-10-30T08:20:47.835Z nothing here")).toBeNull();
  });
});
