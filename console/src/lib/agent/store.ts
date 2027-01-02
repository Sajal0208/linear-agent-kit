import { appendFile, readFile, readdir } from "node:fs/promises";
import { z } from "zod";
import { redact } from "@/lib/log";
import { agentHome, ensureDir, eventsFile, threadDir, threadFile, threadsDir, writeJson } from "./home";
import { AgentError } from "./guard";
import { MODES, type StreamMessage, type Thread, type ThreadEvent } from "./types";

type Unsaved<T> = T extends unknown ? Omit<T, "seq" | "at"> : never;
export type NewEvent = Unsaved<ThreadEvent>;

/** Saved with the thread but never sent to the browser. */
export type ThreadMeta = {
  /** Claude session to resume. */
  sessionId: string | null;
  /** The last session total Claude reported. Totals keep growing across resumed turns. */
  sessionUsd: number;
  /** True once every clone is ready. */
  prepared: boolean;
  /** Tracked .env samples the agent may read, as "<repo>/<path>". */
  samples: string[];
  /** Approvals the person chose to remember, as policy keys. */
  remembered: string[];
  /** What the agent should hear with its next message, such as a push from the panel. */
  notes: string[];
};
type Saved = Thread & { meta: ThreadMeta };
type Listener = (m: StreamMessage) => void;
type Partial_ = { channel: "assistant" | "thinking"; text: string };
type Entry = {
  saved: Saved;
  seq: number;
  /** The file ends in the middle of a line, so the next event needs a new one. */
  torn: boolean;
  /** Writes run one after another, so files keep the order of the calls. */
  tail: Promise<unknown>;
  listeners: Set<Listener>;
  /** Text of blocks still being written, for browsers that connect midway. */
  partials: Map<string, Partial_>;
};
type State = { home: string; entries: Map<string, Entry>; ready: Promise<void> };

const BUSY = new Set(["preparing", "running", "waiting"]);

// On globalThis, so a dev reload keeps listeners and order.
const g = globalThis as typeof globalThis & { __agentStore?: State };

function state(): State {
  const home = agentHome();
  if (g.__agentStore?.home !== home) {
    const s: State = { home, entries: new Map(), ready: Promise.resolve() };
    g.__agentStore = s;
    s.ready = load(s);
  }
  return g.__agentStore!;
}

async function ready(): Promise<State> {
  const s = state();
  await s.ready;
  return s;
}

// ---- redaction

const EXTRA: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, "PRIVATE_KEY_REDACTED"],
  [/\b(gh[osur]_)[A-Za-z0-9_]+/g, "$1REDACTED"],
  [/\bsk-(?!ant-)[A-Za-z0-9_-]{20,}/g, "sk-REDACTED"],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, "AWS_KEY_REDACTED"],
  [/\bxox[a-z]-[A-Za-z0-9-]+/g, "SLACK_TOKEN_REDACTED"],
  [/\b([a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@]*):[^\s/@]+@/gi, "$1:REDACTED@"],
];
// A JWT is three parts joined by dots, the first starting with "eyJ". Each chain of parts is looked at once, whole:
// searching for "eyJ" first would scan the same text again and again.
const CHAIN = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2,}/g;
function redactJwt(chain: string): string {
  const parts = chain.split(".");
  const at = parts.findIndex((p, i) => i + 2 < parts.length && /eyJ[A-Za-z0-9_-]{8}/.test(p));
  return at < 0 ? chain : [...parts.slice(0, at), parts[at].replace(/eyJ.*$/, "JWT_REDACTED")].join(".");
}
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|PASS)(_|$)/;

/** Known secret shapes, plus the exact values of this server's own secrets. */
export function redactText(s: string): string {
  let out = s;
  for (const [k, v] of Object.entries(process.env)) {
    if (v && v.length >= 12 && SECRET_NAME.test(k) && !v.startsWith("/")) out = out.replaceAll(v, "REDACTED");
  }
  return EXTRA.reduce((acc, [re, rep]) => acc.replace(re, rep), redact(out)).replace(CHAIN, redactJwt);
}

// Ids, urls and enums pass through redactText unchanged, so every string can go through it.
function clean<T>(v: T): T {
  if (typeof v === "string") return redactText(v) as T;
  if (Array.isArray(v)) return v.map(clean) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) as T;
  return v;
}

// ---- files

function parseEvents(text: string): ThreadEvent[] {
  return text.split("\n").flatMap((line) => {
    try {
      const e = line ? (JSON.parse(line) as ThreadEvent | null) : null;
      return typeof e?.seq === "number" ? [e] : [];
    } catch {
      return []; // half a line from a crash, or one being written now
    }
  });
}

const readEvents = async (id: string) => parseEvents(await readFile(eventsFile(id), "utf8").catch(() => ""));

// Enough to list and open a thread. A folder that does not fit is left out, and never stops the others.
const SavedShape = z.looseObject({
  id: z.string(),
  kind: z.enum(["chat", "review"]),
  title: z.string(),
  status: z.enum(["preparing", "idle", "running", "waiting", "interrupted", "error"]),
  model: z.string(),
  effort: z.string(),
  mode: z.enum(MODES),
  repos: z.array(z.looseObject({ repoId: z.string(), branch: z.string(), base: z.string() })),
  dbTarget: z.string().nullable(),
  costUsd: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  meta: z.object({
    sessionId: z.string().nullable().default(null),
    sessionUsd: z.number().default(0),
    prepared: z.boolean().default(false),
    samples: z.array(z.string()).default([]),
    remembered: z.array(z.string()).default([]),
    notes: z.array(z.string()).default([]),
  }),
});

async function load(s: State): Promise<void> {
  const dirs = await readdir(threadsDir(), { withFileTypes: true }).catch(() => []);
  await Promise.all(
    dirs.filter((d) => d.isDirectory()).map(async ({ name: id }) => {
      try {
        const saved = SavedShape.parse(JSON.parse(await readFile(threadFile(id), "utf8"))) as unknown as Saved;
        if (saved.id !== id) throw new Error("the id does not match the folder");
        const text = await readFile(eventsFile(id), "utf8").catch((e: NodeJS.ErrnoException) => {
          if (e.code === "ENOENT") return "";
          throw e;
        });
        const events = parseEvents(text);
        const seq = events.reduce((max, e) => Math.max(max, e.seq), 0);
        const entry: Entry = { saved, seq, torn: text !== "" && !text.endsWith("\n"), tail: Promise.resolve(), listeners: new Set(), partials: new Map() };
        s.entries.set(id, entry);
        if (BUSY.has(saved.status)) await interrupt(entry, events);
      } catch (e) {
        console.warn(`[agent] thread ${id} could not be loaded:`, e instanceof z.ZodError ? z.prettifyError(e) : (e as Error).message);
      }
    }),
  );
}

/** The server stopped mid-turn: nobody can answer the open approvals any more. */
async function interrupt(entry: Entry, events: ThreadEvent[]): Promise<void> {
  const before = entry.saved.status;
  patch(entry, { status: "interrupted" }); // first, so it also holds when the disk is full
  const answered = new Set(events.flatMap((e) => (e.type === "approval_result" ? [e.id] : [])));
  for (const e of events) {
    if (e.type === "approval" && !answered.has(e.approval.id)) {
      await save(entry, { type: "approval_result", id: e.approval.id, decision: "expired", note: null });
    }
  }
  if (events.length && before !== "preparing") {
    await save(entry, { type: "turn_end", reason: "stopped", costUsd: 0, ms: 0, message: "The server restarted during this turn." });
  }
  await writeJson(threadFile(entry.saved.id), entry.saved);
}

function patch(entry: Entry, change: Partial<Thread>): void {
  Object.assign(entry.saved, clean(change), { id: entry.saved.id, updatedAt: new Date().toISOString() });
}

async function save(entry: Entry, event: NewEvent): Promise<ThreadEvent> {
  const full = { seq: entry.seq + 1, at: new Date().toISOString(), ...clean(event) } as ThreadEvent;
  const line = `${entry.torn ? "\n" : ""}${JSON.stringify(full)}\n`;
  entry.torn = true; // until all of it is written
  await appendFile(eventsFile(entry.saved.id), line, { mode: 0o600 });
  entry.torn = false;
  entry.seq = full.seq;
  return full;
}

function queue<T>(entry: Entry, work: () => Promise<T>): Promise<T> {
  const next = entry.tail.then(work);
  entry.tail = next.catch(() => {});
  return next;
}

function send(entry: Entry, m: StreamMessage): void {
  for (const l of entry.listeners) l(m);
}

/** The thread without its private part. */
function open(saved: Saved): Thread {
  const { meta, ...thread } = structuredClone(saved);
  void meta;
  return thread;
}

async function need(id: string): Promise<Entry> {
  const entry = (await ready()).entries.get(id);
  if (!entry) throw new AgentError("no such thread", 404);
  return entry;
}

// ---- threads and events

export async function listThreads(): Promise<Thread[]> {
  const { entries } = await ready();
  return [...entries.values()].map((e) => open(e.saved)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function addThread(thread: Thread): Promise<Thread> {
  const s = await ready();
  const saved: Saved = { ...clean(thread), meta: { sessionId: null, sessionUsd: 0, prepared: false, samples: [], remembered: [], notes: [] } };
  const entry: Entry = { saved, seq: 0, torn: false, tail: Promise.resolve(), listeners: new Set(), partials: new Map() };
  await ensureDir(threadDir(thread.id));
  await writeJson(threadFile(thread.id), saved);
  s.entries.set(thread.id, entry);
  return open(saved);
}

export async function getThread(id: string): Promise<Thread | null> {
  const entry = (await ready()).entries.get(id);
  return entry ? open(entry.saved) : null;
}

/** Saves the change and tells every open browser. */
export async function updateThread(id: string, change: Partial<Thread>): Promise<Thread> {
  const entry = await need(id);
  patch(entry, change);
  const thread = open(entry.saved);
  send(entry, { kind: "thread", thread });
  await queue(entry, () => writeJson(threadFile(id), entry.saved));
  return thread;
}

export async function getMeta(id: string): Promise<ThreadMeta> {
  return structuredClone((await need(id)).saved.meta);
}

export async function updateMeta(id: string, change: Partial<ThreadMeta>): Promise<void> {
  const entry = await need(id);
  Object.assign(entry.saved.meta, change);
  await queue(entry, () => writeJson(threadFile(id), entry.saved));
}

export async function getEvents(id: string, after = 0): Promise<ThreadEvent[]> {
  await need(id);
  return (await readEvents(id)).filter((e) => e.seq > after);
}

/** Redacts, saves, then broadcasts, in the order of the calls. */
export async function appendEvent(id: string, event: NewEvent): Promise<ThreadEvent> {
  const entry = await need(id);
  return queue(entry, async () => {
    const saved = await save(entry, event);
    if ("id" in saved) entry.partials.delete(saved.id);
    send(entry, { kind: "event", event: saved });
    return saved;
  });
}

// ---- live text

// A secret can arrive in pieces, so hold back the word still being written (and the one before, for "Bearer x").
function settled(text: string): string {
  const key = text.lastIndexOf("-----BEGIN ");
  const until = key >= 0 && !text.slice(key).includes("-----END ") ? key : text.length;
  return /^[\s\S]*\s(?=\S+\s+\S*$)/.exec(text.slice(0, until))?.[0] ?? "";
}

/** Sends the new, already safe part of a block. `text` is the whole block so far. */
export async function sendDelta(id: string, blockId: string, channel: "assistant" | "thinking", text: string): Promise<void> {
  const entry = await need(id);
  const before = entry.partials.get(blockId)?.text ?? "";
  const now = redactText(settled(text));
  if (!now.startsWith(before) || now.length === before.length) return;
  entry.partials.set(blockId, { channel, text: now });
  send(entry, { kind: "delta", id: blockId, channel, text: now.slice(before.length) });
}

/** A stopped or failed turn leaves blocks that will never finish. */
export async function clearPartials(id: string): Promise<void> {
  (await need(id)).partials.clear();
}

/**
 * Everything after `after`, then live messages, with no gap and no repeat.
 * The listener joins before the file is read, so an event is in the file, in the buffer, or in both.
 */
export async function subscribe(id: string, after: number, listener: Listener): Promise<() => void> {
  const entry = await need(id);
  let last = after;
  const done = new Set<string>();
  const pass = (m: StreamMessage) => {
    if (m.kind === "delta" && done.has(m.id)) return;
    if (m.kind === "event") {
      if (m.event.seq <= last) return;
      last = m.event.seq;
      if ("id" in m.event) done.add(m.event.id);
    }
    listener(m);
  };
  let held: StreamMessage[] | null = [];
  const live: Listener = (m) => (held ? void held.push(m) : pass(m));
  entry.listeners.add(live);
  const partials = [...entry.partials].map(([pid, p]): StreamMessage => ({ kind: "delta", id: pid, channel: p.channel, text: p.text }));
  const thread = open(entry.saved);
  try {
    for (const event of await readEvents(id)) pass({ kind: "event", event });
  } catch (e) {
    entry.listeners.delete(live);
    throw e;
  }
  pass({ kind: "thread", thread });
  partials.forEach(pass);
  held.forEach(pass);
  held = null;
  return () => void entry.listeners.delete(live);
}
