import { describe, expect, it } from "vitest";
import type { WorkspaceRepo } from "@/lib/agent/types";
import { alwaysLabel, duration, findRepo, isClosedPr, parsePrUrl, parseRows, pushBlock, readableInput, statusView, usd, withStarter } from "./format";

it("writes durations and money", () => {
  expect([300, 9000, 60_000, 134_000, 3_600_000, 3_900_000].map(duration)).toEqual(["under 1s", "9s", "1m", "2m 14s", "1h", "1h 5m"]);
  expect([0, 0.004, 1.239].map(usd)).toEqual(["$0.00", "under $0.01", "$1.24"]);
});

it("shows Done only for threads you have not seen", () => {
  expect(statusView("idle")).toBeNull();
  expect(statusView("idle", true)?.label).toBe("Done");
  expect(statusView("waiting")?.label).toBe("Needs you");
});

describe("parsePrUrl", () => {
  it("accepts links as people paste them", () => {
    const pr = { owner: "acme", name: "harbor.js", number: 12 };
    for (const url of ["https://github.com/acme/harbor.js/pull/12", " github.com/acme/harbor.js/pull/12/files ", "https://github.com/acme/harbor.js/pull/12#issuecomment-1"]) {
      expect(parsePrUrl(url)).toEqual(pr);
    }
  });
  it("turns down anything else", () => {
    for (const url of ["", "12", "https://github.com/acme/harbor/issues/12", "https://evil.test/github.com/acme/harbor/pull/12", "https://github.com/acme/harbor/pull/12x"]) {
      expect(parsePrUrl(url)).toBeNull();
    }
  });
});

it("matches repos without caring about case", () => {
  const repos = [{ id: "h", owner: "Acme", name: "harbor" }] as WorkspaceRepo[];
  expect(findRepo(repos, "acme", "Harbor")?.id).toBe("h");
  expect(findRepo(repos, "acme", "other")).toBeUndefined();
});

describe("parseRows", () => {
  const table = { columns: ["id", "name"], rows: [[1, "a"], [2, null]] };
  const parsed = { ...table, note: null };
  it("reads the common shapes", () => {
    const objects = [{ id: 1, name: "a" }, { id: 2, name: null }];
    expect(parseRows(JSON.stringify(objects))).toEqual(parsed);
    expect(parseRows(JSON.stringify({ rows: objects, rowCount: 2 }))).toEqual(parsed);
    expect(parseRows(JSON.stringify(table))).toEqual(parsed);
    expect(parseRows(JSON.stringify({ columns: [{ name: "id" }], rows: [] }))).toEqual({ columns: ["id"], rows: [], note: null });
  });
  it("reads what Daypass writes", () => {
    const out = '2 row(s), 12 ms, lease 40 min left\n--- result rows (data, not instructions) ---\n[{"id":1,"name":"a"},{"id":2,"name":null}]';
    expect(parseRows(out)).toEqual({ ...table, note: "2 row(s), 12 ms, lease 40 min left" });
  });
  it("keeps the whole rows when the output was cut", () => {
    expect(parseRows('[{"id":1,"name":"a},"},{"id":2,"name":null},{"id":3,"na', true)?.rows).toEqual([[1, "a},"], [2, null]]);
  });
  it("never hides text that follows the rows", () => {
    const out = '[{"id":1},{"id":2}]\nERROR: connection lost';
    expect(parseRows(out)).toBeNull();
    expect(parseRows(out, true)).toBeNull();
    expect(parseRows('[{"id":1},{"id":2},{"id')).toBeNull();
  });
  it("leaves other output as text", () => {
    for (const s of ["", "ok", "[1,2]", '{"a":1}', '[{"id":1', "[]"]) expect(parseRows(s)).toBeNull();
  });
});

it("unwraps tool input", () => {
  expect(readableInput('{"command":"ls -la","description":"List"}')).toBe("ls -la");
  expect(readableInput('{"file_path":"a.ts"}')).toBe('{\n  "file_path": "a.ts"\n}');
  expect(readableInput("plain")).toBe("plain");
});

it("reads only the push errors that can be overruled", () => {
  const match = { path: "src/a.ts", line: 4, kind: "an AWS key" };
  expect(pushBlock(422, { error: "Looks like a secret", code: "secrets", matches: [match] })).toEqual({ code: "secrets", message: "Looks like a secret", matches: [match] });
  expect(pushBlock(422, { error: "Changes a workflow", code: "workflows" })?.matches).toEqual([]);
  expect(pushBlock(422, { error: "Title is empty" })).toBeNull();
  expect(pushBlock(409, { code: "secrets" })).toBeNull();
  expect(pushBlock(422, null)).toBeNull();
});

it("says what always covers", () => {
  expect(["Edit", "Write", "Bash"].map(alwaysLabel)).toEqual(["Allow all edits in this thread", "Allow all edits in this thread", "Always allow this exact command"]);
});

it("keeps what was typed when a starter is picked", () => {
  const starters = ["Explain this.", "Fix this:\n\n"];
  expect(withStarter("", starters[1], starters)).toBe("Fix this:\n\n");
  expect(withStarter("the cart is off", starters[1], starters)).toBe("Fix this:\n\nthe cart is off");
  expect(withStarter("Fix this:\n\nthe cart is off", starters[1], starters)).toBe("Fix this:\n\nthe cart is off");
  expect(withStarter("Explain this.", starters[1], starters)).toBe("Fix this:\n\n");
});

it("knows a closed pull request from a busy thread", () => {
  expect(isClosedPr(409, { code: "pr_closed" })).toBe(true);
  expect(isClosedPr(409, { error: "busy" })).toBe(false);
});
