import { describe, expect, it } from "vitest";
import { toChat, type RawActivity } from "./chat";

const act = (over: Partial<RawActivity> & { createdAt: string }): RawActivity => ({
  id: over.createdAt,
  ephemeral: false,
  signal: null,
  signalMetadata: null,
  user: { name: "Cyrus" },
  content: { __typename: "AgentActivityThoughtContent", body: "thinking" },
  ...over,
});

describe("toChat", () => {
  it("returns oldest first, whatever order Linear sends", () => {
    const chat = toChat("active", [
      act({ createdAt: "2026-11-04T10:00:02Z", content: { __typename: "AgentActivityResponseContent", body: "done" } }),
      act({ createdAt: "2026-11-04T10:00:01Z", content: { __typename: "AgentActivityPromptContent", body: "fix it" }, user: { name: "Sam" } }),
    ]);
    expect(chat.messages.map((m) => ("text" in m ? m.text : null))).toEqual(["fix it", "done"]);
    expect(chat.messages.map((m) => m.kind)).toEqual(["you", "agent"]);
    expect(chat.messages[0]).toMatchObject({ author: "Sam" });
  });

  it("folds tool calls between messages into one steps line, without repeats", () => {
    const action = (t: string, parameter: string) =>
      act({ createdAt: t, content: { __typename: "AgentActivityActionContent", action: "Read", parameter, result: null } });
    const chat = toChat("active", [
      action("2026-11-04T10:00:01Z", "a.ts"),
      action("2026-11-04T10:00:02Z", "a.ts"),
      action("2026-11-04T10:00:03Z", "b.ts"),
      act({ createdAt: "2026-11-04T10:00:04Z", content: { __typename: "AgentActivityThoughtContent", body: "found it" } }),
    ]);
    expect(chat.messages).toHaveLength(2);
    expect(chat.messages[0]).toMatchObject({ kind: "steps", steps: ["Read a.ts", "Read b.ts"] });
    expect(chat.messages[1]).toMatchObject({ kind: "agent", text: "found it" });
  });

  it("skips ephemeral activities", () => {
    const chat = toChat("active", [act({ createdAt: "2026-11-04T10:00:01Z", ephemeral: true })]);
    expect(chat.messages).toEqual([]);
  });

  it("offers the open question's options while the session waits for input", () => {
    const chat = toChat("awaitingInput", [
      act({
        createdAt: "2026-11-04T10:00:01Z",
        signal: "select",
        signalMetadata: { options: [{ value: "Approve" }, { value: "Change something" }, { value: "Other" }] },
        content: { __typename: "AgentActivityElicitationContent", body: "Here is my plan…" },
      }),
    ]);
    expect(chat.messages[0]).toMatchObject({ kind: "question", text: "Here is my plan…" });
    expect(chat.question).toEqual({ text: "Here is my plan…", options: ["Approve", "Change something"] });
  });

  it("has no open question once someone has answered", () => {
    const chat = toChat("active", [
      act({
        createdAt: "2026-11-04T10:00:01Z",
        signal: "select",
        signalMetadata: { options: [{ value: "Approve" }] },
        content: { __typename: "AgentActivityElicitationContent", body: "Plan" },
      }),
      act({ createdAt: "2026-11-04T10:00:02Z", content: { __typename: "AgentActivityPromptContent", body: "Approve" }, user: { name: "Sam" } }),
    ]);
    expect(chat.question).toBeNull();
  });

  it("shows errors as their own kind", () => {
    const chat = toChat("error", [
      act({ createdAt: "2026-11-04T10:00:01Z", content: { __typename: "AgentActivityErrorContent", body: "boom" } }),
    ]);
    expect(chat.messages[0]).toMatchObject({ kind: "error", text: "boom" });
  });
});
