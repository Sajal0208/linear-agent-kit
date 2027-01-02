import type { StreamMessage, Thread, ThreadEvent } from "@/lib/agent/types";

/** Text still being written. The saved event with the same id replaces it. */
export type LiveBlock = { id: string; channel: "assistant" | "thinking"; text: string };

export type StreamState = {
  thread: Thread | null;
  /** Saved history, in seq order. Keeps its identity when only live text changes. */
  events: ThreadEvent[];
  lastSeq: number;
  live: LiveBlock[];
};

export type StreamAction =
  | { type: "loaded"; thread: Thread; events: ThreadEvent[] }
  | { type: "messages"; messages: StreamMessage[] }
  /** The connection dropped: text written meanwhile is lost, so half-written blocks start again. */
  | { type: "reconnected" }
  | { type: "thread"; thread: Thread };

export const initialStream: StreamState = { thread: null, events: [], lastSeq: 0, live: [] };

export function streamReducer(state: StreamState, action: StreamAction): StreamState {
  switch (action.type) {
    case "loaded":
      return applyMessages(
        { ...state, thread: action.thread },
        action.events.map((event) => ({ kind: "event", event })),
      );
    case "messages":
      return applyMessages(state, action.messages);
    case "reconnected":
      return state.live.length ? { ...state, live: [] } : state;
    case "thread":
      return { ...state, thread: action.thread };
  }
}

function applyMessages(state: StreamState, messages: StreamMessage[]): StreamState {
  let { thread, lastSeq, live } = state;
  const added: ThreadEvent[] = [];

  for (const m of messages) {
    if (m.kind === "thread") {
      thread = m.thread;
    } else if (m.kind === "event") {
      if (m.event.seq <= lastSeq) continue;
      lastSeq = m.event.seq;
      added.push(m.event);
      const e = m.event;
      if (e.type === "turn_end") live = [];
      else if (e.type === "assistant" || e.type === "thinking") {
        live = live.filter((b) => !(b.id === e.id && b.channel === e.type));
      }
    } else {
      // A late piece of a block that is already saved.
      const saved = (e: ThreadEvent) => e.type === m.channel && e.id === m.id;
      if (added.some(saved) || state.events.some(saved)) continue;
      const i = live.findIndex((b) => b.id === m.id && b.channel === m.channel);
      live =
        i < 0
          ? [...live, { id: m.id, channel: m.channel, text: m.text }]
          : live.map((b, n) => (n === i ? { ...b, text: b.text + m.text } : b));
    }
  }

  return { thread, lastSeq, live, events: added.length ? [...state.events, ...added] : state.events };
}

/** Wait before reconnect attempt `n` (from 0): 0.5s, 1s, 2s, up to 15s. */
export function backoffMs(n: number): number {
  return Math.min(15_000, 500 * 2 ** n);
}
