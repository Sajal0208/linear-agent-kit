import { describe, expect, it } from "vitest";
import type { StreamMessage, Thread, ThreadEvent } from "@/lib/agent/types";
import { backoffMs, initialStream, streamReducer, type StreamState } from "./stream";

const at = "2027-01-01T00:00:00Z";
const thread = { id: "t1", status: "running" } as Thread;
const user = (seq: number): ThreadEvent => ({ seq, at, type: "user", id: `u${seq}`, text: "hi" });
const ev = (event: ThreadEvent): StreamMessage => ({ kind: "event", event });
const delta = (id: string, text: string, channel: "assistant" | "thinking" = "assistant"): StreamMessage => ({ kind: "delta", id, channel, text });
const send = (s: StreamState, ...messages: StreamMessage[]) => streamReducer(s, { type: "messages", messages });

describe("streamReducer", () => {
  it("loads history and remembers the last seq", () => {
    const s = streamReducer(initialStream, { type: "loaded", thread, events: [user(1), user(2)] });
    expect(s.thread).toBe(thread);
    expect(s.events.map((e) => e.seq)).toEqual([1, 2]);
    expect(s.lastSeq).toBe(2);
  });

  it("ignores events it already has", () => {
    const s = send(initialStream, ev(user(1)), ev(user(2)));
    const again = send(s, ev(user(1)), ev(user(2)), ev(user(3)));
    expect(again.events.map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it("keeps the events array when only live text changes", () => {
    const s = send(initialStream, ev(user(1)));
    expect(send(s, delta("a1", "x")).events).toBe(s.events);
  });

  it("joins deltas, then swaps them for the saved event with that id", () => {
    let s = send(initialStream, delta("a1", "Hel"), delta("a1", "lo"), delta("a2", "other"));
    expect(s.live).toEqual([
      { id: "a1", channel: "assistant", text: "Hello" },
      { id: "a2", channel: "assistant", text: "other" },
    ]);
    s = send(s, ev({ seq: 1, at, type: "assistant", id: "a1", text: "Hello there" }));
    expect(s.live.map((b) => b.id)).toEqual(["a2"]);
    expect(s.events).toHaveLength(1);
  });

  it("keeps thinking and reply text apart when they share an id", () => {
    let s = send(initialStream, delta("m1", "hmm", "thinking"), delta("m1", "Hi"));
    expect(s.live).toHaveLength(2);
    s = send(s, ev({ seq: 1, at, type: "thinking", id: "m1", text: "hmm" }));
    expect(s.live).toEqual([{ id: "m1", channel: "assistant", text: "Hi" }]);
  });

  it("drops late deltas for a saved block, in the same batch or a later one", () => {
    const saved = ev({ seq: 1, at, type: "assistant", id: "a1", text: "Done" });
    const s = send(initialStream, saved, delta("a1", "ne"));
    expect(s.live).toEqual([]);
    expect(send(s, delta("a1", "ne")).live).toEqual([]);
  });

  it("clears half-written text at the end of a turn and after a reconnect", () => {
    const s = send(initialStream, delta("a1", "half"));
    expect(send(s, ev({ seq: 1, at, type: "turn_end", reason: "stopped", costUsd: 0, ms: 1, message: null })).live).toEqual([]);
    expect(streamReducer(s, { type: "reconnected" }).live).toEqual([]);
  });

  it("takes thread updates", () => {
    expect(send(initialStream, { kind: "thread", thread }).thread).toBe(thread);
  });
});

it("backs off and stops at 15 seconds", () => {
  expect([0, 1, 2, 10].map(backoffMs)).toEqual([500, 1000, 2000, 15_000]);
});
