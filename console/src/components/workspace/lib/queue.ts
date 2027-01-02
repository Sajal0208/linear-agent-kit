import type { Thread } from "@/lib/agent/types";
import { api, ApiError, isLocked } from "./api";
import { draftKey, readStored, store } from "./browser";

/** One waiting message per thread. */
export const QUEUE = "agent-console:queue:";
/** A message that was handed to the server and has no answer yet. */
export const SENDING = "agent-console:sending:";

/** `unsure` means that the answer never came, so only a person may send it again. */
export type Sending = { text: string; at: string; unsure?: boolean };

const join = (...parts: string[]) => parts.filter(Boolean).join("\n\n");
const queuedText = (id: string) => readStored(QUEUE + id, "");
const sendingNow = (id: string) => readStored<Sending | null>(SENDING + id, null);

/** A second message joins the one that waits. */
export const enqueue = (id: string, text: string) => store(QUEUE + id, join(queuedText(id), text));
export const unqueue = (id: string) => store(QUEUE + id, null);
export const forget = (id: string) => store(SENDING + id, null);

/** Gives a message back to the person, in front of what they have typed since. */
export const toDraft = (id: string, text: string) => store(draftKey(id), join(text, readStored(draftKey(id), "")));

/** One tab at a time. The browser frees the lock when a tab closes or reloads. */
const lockName = (id: string) => `agent-console:send:${id}`;
/** Lets other tabs see the last write before they get the lock. Storage reaches them a moment late. */
const settle = () => new Promise((r) => setTimeout(r, 100));

/**
 * Sends one message. The caller holds the lock. The mark is written before the request goes out, so a tab that
 * dies halfway leaves a mark, never a message that goes out again.
 */
async function deliver(id: string, text: string): Promise<{ sent: boolean; error: Error | null }> {
  const mark: Sending = { text, at: new Date().toISOString() };
  store(SENDING + id, mark);
  try {
    await api(`/api/threads/${id}/messages`, { text });
    forget(id);
    return { sent: true, error: null };
  } catch (e) {
    const status = e instanceof ApiError ? e.status : 0;
    if (status === 0) {
      store(SENDING + id, { ...mark, unsure: true });
      return { sent: false, error: null };
    }
    forget(id);
    if (status === 409 || isLocked(e)) {
      // Refused for now: it goes out later, before anything queued since.
      store(QUEUE + id, join(text, queuedText(id)));
      return { sent: false, error: null };
    }
    toDraft(id, text);
    return { sent: false, error: e as Error };
  } finally {
    await settle();
  }
}

/** Sends what was just typed. Holding the lock keeps a message queued right after it from overtaking it. */
export async function sendTyped(id: string, text: string): Promise<{ sent: boolean; error: Error | null }> {
  return await navigator.locks.request(lockName(id), async () => {
    const old = sendingNow(id);
    if (old) toDraft(id, old.text); // one the person left unresolved
    return deliver(id, text);
  });
}

/** Sends the waiting message at most once, whatever other tabs do. Returns an error to show, or null. */
export async function sendQueued(id: string, by: "turn end" | "person"): Promise<Error | null> {
  return await navigator.locks.request(lockName(id), { ifAvailable: by === "turn end" }, async (lock) => {
    if (!lock || !queuedText(id) || sendingNow(id)) return null;
    if (by === "turn end") {
      // This tab's list can be old: the turn may have been stopped, or another tab may have started a new one.
      const { threads } = await api<{ threads: Thread[] }>("/api/threads");
      if (threads.find((t) => t.id === id)?.status !== "idle") return null;
    }
    const text = queuedText(id);
    if (!text) return null;
    const done = deliver(id, text); // writes its mark at once, so the text is never in neither place
    unqueue(id);
    return (await done).error;
  });
}

/** Waits for the tab that is sending. A mark still there after that was left by a tab that closed or reloaded. */
export async function checkAbandoned(id: string): Promise<void> {
  await navigator.locks.request(lockName(id), () => {
    const s = sendingNow(id);
    if (s && !s.unsure) store(SENDING + id, { ...s, unsure: true });
  });
}

/** A person chose to send an unsure message again. */
export function sendAgain(id: string): Promise<Error | null> {
  const s = sendingNow(id);
  if (s) {
    store(QUEUE + id, join(s.text, queuedText(id)));
    forget(id);
  }
  return sendQueued(id, "person");
}
