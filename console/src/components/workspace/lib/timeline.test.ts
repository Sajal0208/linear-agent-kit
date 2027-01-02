import { describe, expect, it } from "vitest";
import type { ThreadEvent } from "@/lib/agent/types";
import { activitySummary, buildTurns, latestReview, stepLabel, toolKind } from "./timeline";

type Body = ThreadEvent extends infer E ? (E extends ThreadEvent ? Omit<E, "seq" | "at"> : never) : never;
const log = (...bodies: Body[]) => bodies.map((b, i) => ({ ...b, seq: i + 1, at: "2027-01-01T00:00:00Z" }) as ThreadEvent);
const tool = (id: string, name: string): Body => ({ type: "tool", id, name, summary: name, input: "{}" });
const result = (id: string, ok = true): Body => ({ type: "tool_result", id, ok, output: "out", truncated: false });
const user = (id: string): Body => ({ type: "user", id, text: id });
const end: Body = { type: "turn_end", reason: "done", costUsd: 0.1, ms: 1000, message: null };

describe("buildTurns", () => {
  it("groups steps between messages and pairs results with calls", () => {
    const [turn] = buildTurns(log(user("u1"), { type: "thinking", id: "k", text: "hmm" }, tool("a", "Read"), tool("b", "Bash"), result("b", false), result("a"), { type: "assistant", id: "m", text: "Done" }, end));
    expect(turn.items.map((i) => i.kind)).toEqual(["user", "activity", "assistant", "end"]);
    const activity = turn.items[1];
    if (activity.kind !== "activity") throw new Error("expected activity");
    expect(activity.steps.map((s) => (s.kind === "tool" ? [s.id, s.result?.ok] : "thinking"))).toEqual(["thinking", ["a", true], ["b", false]]);
  });

  it("starts a turn at each user message and reuses turns that did not change", () => {
    const events = log(user("u1"), end, user("u2"), tool("a", "Read"));
    const first = buildTurns(events);
    expect(first).toHaveLength(2);
    const next = buildTurns([...events, { ...result("a"), seq: 5, at: "" } as ThreadEvent], first);
    expect(next[0]).toBe(first[0]);
    expect(next[1]).not.toBe(first[1]);
  });

  it("puts the answer on its approval and ignores results it has no call for", () => {
    const approval = { id: "p1", tool: "Bash", title: "Run a command", detail: "ls", canRemember: true };
    const [turn] = buildTurns(log(user("u1"), { type: "approval", approval }, { type: "approval_result", id: "p1", decision: "deny", note: "not now" }, { type: "approval_result", id: "zz", decision: "allow", note: null }, result("nope")));
    expect(turn.items[1]).toMatchObject({ kind: "approval", answer: { decision: "deny", note: "not now" } });
    expect(turn.items).toHaveLength(2);
  });

  it("leaves out empty text", () => {
    expect(buildTurns(log(user("u1"), { type: "assistant", id: "m", text: " \n" }))[0].items).toHaveLength(1);
  });
});

it("finds the newest review", () => {
  const review = (summary: string): Body => ({ type: "review", draft: { summary, findings: [], postedUrl: null } });
  expect(latestReview(log(review("one"), review("two"), end))).toMatchObject({ summary: "two", seq: 2 });
  expect(latestReview([])).toBeNull();
});

it("names tools and sums them up", () => {
  expect(toolKind("mcp__daypass__query")).toBe("database");
  expect(toolKind("mcp__github__create_pull_request")).toBe("github");
  expect(toolKind("Edit")).toBe("edit");
  expect(toolKind("Something")).toBe("other");
  const steps = (...names: string[]) => names.map((name, i) => ({ kind: "tool" as const, id: `${i}`, call: { ...tool(`${i}`, name), seq: i, at: "" } as never, result: null }));
  expect(activitySummary(steps("Read", "Read", "Bash", "mcp__daypass__query"))).toBe("Read 2 files, ran 1 command, queried the database once");
  expect(activitySummary([{ kind: "thinking", id: "k", text: "x" }])).toBe("Thought about it");
});

it("says what a step did, or is about to do", () => {
  const label = (name: string, summary: string, ok?: boolean) =>
    stepLabel({ call: { ...tool("t", name), summary, seq: 1, at: "" } as never, result: ok === undefined ? null : ({ ok } as never) });
  expect(label("Write", "a.ts")).toBe("Write a.ts");
  expect(label("Write", "a.ts", false)).toBe("Write a.ts");
  expect(label("Write", "a.ts", true)).toBe("Wrote a.ts");
  expect(label("Bash", "npm test", true)).toBe("npm test");
  expect(label("mcp__github__create_pull_request", "Fix it")).toBe("create pull request: Fix it");
  expect(label("mcp__daypass__list_tables", "")).toBe("list tables");
});
