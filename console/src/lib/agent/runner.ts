import { randomBytes, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { engineName, workspaceRepos } from "./config";
import { TARGET } from "./daypass";
import { demoEngine } from "./demo-engine";
import { claudeEngine, sessionDir, type Turn, type TurnIo, type TurnResult } from "./engine";
import { AgentError } from "./guard";
import { workDir } from "./home";
import { hostProblem, nameProblem } from "./net";
import { decide, type PolicyContext, type Verdict } from "./policy";
import { missingRepos, prepareRepos, slug } from "./repos";
import { progress, reserve, settle } from "./spend";
import { addThread, appendEvent, clearPartials, getMeta, getThread, redactText, sendDelta, updateMeta, updateThread } from "./store";
import type { Approval, Decision, Effort, Mode, ModelId, Thread } from "./types";

export type NewThread = {
  repoIds: string[];
  prompt: string;
  model: ModelId;
  effort: Effort;
  mode: Mode;
  dbTarget: string | null;
  title?: string;
  /** Review threads check out the head of `review.number`. Its `headSha` becomes the commit that was checked out. */
  kind?: Thread["kind"];
  review?: Thread["review"];
  /** The pull request's own base branch, when it is not the repo's. */
  base?: string;
};

type Pending = { key: string | null; answer: (why: string | null) => void; approval: Approval };
type Run = { stop: AbortController; approvals: Map<string, Pending> };

// Running turns live in this process only. On globalThis, so a dev reload keeps them.
const g = globalThis as typeof globalThis & { __agentRuns?: Map<string, Run> };
const runs = () => (g.__agentRuns ??= new Map());

const OUTPUT_MAX = 20_000;

/** First line of the message, cut at a word. */
export function titleFrom(text: string): string {
  const line = text.split("\n").map((l) => l.replace(/^[#>*\-\s]+/, "").replace(/[`*_]/g, "").trim()).find(Boolean) ?? "New thread";
  if (line.length <= 60) return line;
  return `${line.slice(0, 60).replace(/\s+\S*$/, "")}…`;
}

function summarize(tool: string, input: Record<string, unknown>, root: string): string {
  const s = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : "");
  const short = (p: string) => (p.startsWith(root + "/") ? p.slice(root.length + 1) : p);
  const text =
    tool === "Bash" ? s("command").split("\n")[0]
    : tool === "Grep" || tool === "Glob" ? [s("pattern"), short(s("path"))].filter(Boolean).join(" in ")
    : short(s("file_path")) || s("url") || s("query") || s("sql") || s("table") || s("title");
  return text.slice(0, 200);
}

async function existing(id: string): Promise<Thread> {
  const t = await getThread(id);
  if (!t) throw new AgentError("no such thread", 404);
  return t;
}

// ---- starting a turn

export async function createThread(input: NewThread): Promise<Thread> {
  const repos = workspaceRepos();
  const ids = [...new Set(input.repoIds)];
  if (!input.prompt.trim()) throw new AgentError("Write a message first.");
  if (!ids.length) throw new AgentError("Pick at least one repo.");
  if (input.dbTarget !== null && !TARGET.test(input.dbTarget)) throw new AgentError("Bad database name.");
  if ((input.kind === "review") !== Boolean(input.review)) throw new AgentError("A review needs a pull request.");
  const chosen = ids.map((id) => repos.find((r) => r.id === id) ?? fail(`No repo "${id}" in config/workspace.local.json.`));

  const id = randomBytes(5).toString("hex");
  const title = input.title?.trim() || titleFrom(input.prompt);
  const now = new Date().toISOString();
  const thread: Thread = {
    id, title,
    kind: input.kind ?? "chat",
    status: "preparing",
    error: null,
    model: input.model,
    effort: input.effort,
    mode: input.mode,
    repos: chosen.map((r) => ({ repoId: r.id, branch: `agent/${id}-${slug(redactText(title))}`, base: input.base ?? r.base, baseSha: null, pr: null })),
    dbTarget: input.dbTarget,
    review: input.review ?? null,
    archived: false,
    costUsd: 0,
    createdAt: now,
    updatedAt: now,
  };
  await begin(id, input.prompt, () => addThread(thread));
  return existing(id);
}

function fail(message: string): never {
  throw new AgentError(message);
}

/** Resolves once the message is saved. The turn itself goes on in the background. */
export async function sendMessage(id: string, text: string): Promise<void> {
  if (!text.trim()) fail("Write a message first.");
  await existing(id);
  await begin(id, text);
}

async function begin(id: string, text: string, create?: () => Promise<unknown>): Promise<void> {
  if (runs().has(id)) throw new AgentError("This thread is still working. Wait or stop it first.", 409);
  const run: Run = { stop: new AbortController(), approvals: new Map() };
  runs().set(id, run); // before any await, so two messages cannot both start
  const turnId = randomUUID();
  try {
    if (engineName() === "claude" && !process.env.ANTHROPIC_API_KEY) fail("Set ANTHROPIC_API_KEY in console/.env.local, then restart the console.");
    const maxBudgetUsd = await reserve(turnId, id);
    try {
      await create?.();
      const { prepared } = await getMeta(id);
      await updateThread(id, { status: prepared ? "running" : "preparing", error: null, archived: false });
      await appendEvent(id, { type: "user", id: randomUUID(), text });
      void work(id, text, run, turnId, maxBudgetUsd).catch((e) => console.error("[agent]", id, e));
    } catch (e) {
      await settle(turnId, 0).catch(logged(id));
      await updateThread(id, { status: "error", error: "The message could not be saved." }).catch(() => {}); // no thread yet, or the disk is full
      throw e;
    }
  } catch (e) {
    runs().delete(id);
    throw e;
  }
}

async function work(id: string, text: string, run: Run, turnId: string, maxBudgetUsd: number): Promise<void> {
  const from = Date.now();
  let result: TurnResult;
  let notes: string[] = [];
  try {
    let thread = await existing(id);
    const { prepared, sessionId, sessionUsd, ...meta } = await getMeta(id);
    let samples = meta.samples;
    const missing = prepared ? missingRepos(thread) : thread.repos.map((r) => r.repoId);
    if (missing.length) {
      const made = await prepareRepos(thread, missing, run.stop.signal);
      samples = [...new Set([...(prepared ? samples : []), ...made.samples])];
      await updateMeta(id, { prepared: true, samples });
      thread = await updateThread(id, { ...made.change, status: "running" });
    }
    notes = meta.notes ?? [];
    await updateMeta(id, { notes: [] });
    const turn: Turn = { thread, text, sessionId, sessionUsd, maxBudgetUsd, samples, notes, signal: run.stop.signal };
    result = await (engineName() === "demo" ? demoEngine : claudeEngine)(turn, io(thread, run, turnId));
    await updateMeta(id, { sessionUsd: result.sessionUsd });
  } catch (e) {
    const stopped = run.stop.signal.aborted;
    if (!stopped && !(e instanceof AgentError)) console.error("[agent]", id, e);
    result = { reason: stopped ? "stopped" : "error", costUsd: 0, sessionUsd: 0, message: stopped ? null : (e as Error).message };
  }
  // The agent may not have heard them, so they come again.
  const again = async () => {
    if (notes.length && result.reason !== "done") await updateMeta(id, { notes: [...new Set([...notes, ...((await getMeta(id)).notes ?? [])])] });
  };
  await again().catch(logged(id));
  // Each step on its own, so one failed save cannot leave the thread running for ever.
  await expire(id, run).catch(logged(id));
  await clearPartials(id).catch(logged(id));
  const costUsd = (await settle(turnId, result.costUsd).catch(logged(id))) ?? result.costUsd;
  await appendEvent(id, { type: "turn_end", reason: result.reason, costUsd, ms: Date.now() - from, message: result.message }).catch(logged(id));
  const before = (await getThread(id).catch(() => null))?.costUsd ?? 0;
  runs().delete(id); // first, so a message sent on seeing "idle" is not refused
  await updateThread(id, {
    status: result.reason === "error" ? "error" : result.reason === "stopped" ? "interrupted" : "idle",
    error: result.reason === "error" ? result.message : null,
    costUsd: before + costUsd,
  }).catch(logged(id));
}

const logged = (id: string) => (e: unknown) => void console.error("[agent]", id, e);

// ---- what an engine may do

function io(thread: Thread, run: Run, turnId: string): TurnIo {
  const { id } = thread;
  const root = realpathSync(workDir(id));
  // Mode and database as they were when the turn began: the sandbox was built for them and cannot change midway.
  const hostOf = (tool: string, input: Record<string, unknown>) =>
    tool === "WebFetch" ? new URL(String(input.url)).hostname : tool === "SandboxNetworkAccess" ? String(input.host) : null;
  const check = async (tool: string, input: Record<string, unknown>): Promise<Verdict> => {
    const { remembered, samples } = await getMeta(id);
    const ctx: PolicyContext = { kind: thread.kind, mode: thread.mode, dbTarget: thread.dbTarget, root, readable: [sessionDir(id)], samples, remembered };
    const v = decide(tool, input, ctx);
    if (v.do === "deny") return v;
    const host = hostOf(tool, input);
    const bad = host === null ? null : nameProblem(host);
    return bad ? { do: "deny", reason: bad } : v;
  };
  let sent = 0;
  const cut = (s: string) => (s.length > OUTPUT_MAX ? s.slice(0, OUTPUT_MAX) : s);

  return {
    check,
    block: async (type, blockId, text) => void (await appendEvent(id, { type, id: blockId, text })),
    delta: (channel, blockId, text) => {
      // Each call carries the whole text, so skipping some loses nothing.
      if (Date.now() - sent < 40) return;
      sent = Date.now();
      void sendDelta(id, blockId, channel, text);
    },
    tool: async (callId, name, input) => void (await appendEvent(id, { type: "tool", id: callId, name, summary: summarize(name, input, root), input: cut(redactText(JSON.stringify(input, null, 2))) })),
    // Redacted before the cut, so a secret cut in half cannot slip through.
    result: async (callId, ok, output) => {
      const text = redactText(output);
      await appendEvent(id, { type: "tool_result", id: callId, ok, output: cut(text), truncated: text.length > OUTPUT_MAX });
    },
    session: (sessionId) => updateMeta(id, { sessionId }),
    cost: (usd) => void progress(turnId, usd).catch((e) => console.error("[agent]", id, e)),
    ask: async (tool, input, signal, why) => {
      const v = await check(tool, input);
      if (v.do === "deny") return v.reason;
      const host = hostOf(tool, input);
      if (v.do === "allow" && tool === "SandboxNetworkAccess") return hostProblem(host!); // this host was remembered
      // Claude Code can ask about a call the policy allows, such as a dangerous delete. Then a person decides, once.
      const q = v.do === "ask" ? v : { key: null, title: `Allow ${tool}${why ? `: ${why}` : ""}`, detail: tool === "Bash" ? String(input.command) : JSON.stringify(input, null, 2) };
      if (tool === "mcp__github__create_pull_request") {
        const open = (await existing(id)).repos.find((r) => r.repoId === input.repoId)?.pr;
        if (open) q.title = `Update pull request #${open.number}`;
      }
      const no = await ask(id, run, tool, q, AbortSignal.any([signal, run.stop.signal]));
      if (no !== null) return no;
      const now = await check(tool, input); // the answer can take hours, and a folder may have become a link since
      return now.do === "deny" ? now.reason : host === null ? null : hostProblem(host);
    },
  };
}

// ---- approvals

const STOPPED = "The user stopped this turn.";

async function ask(id: string, run: Run, tool: string, q: { key: string | null; title: string; detail: string }, signal: AbortSignal): Promise<string | null> {
  if (signal.aborted) return STOPPED;
  // The person must see exactly what they allow.
  if (redactText(q.detail) !== q.detail || redactText(q.title) !== q.title) {
    return "Nobody was asked, because part of this looks like a secret and would be hidden from the person who decides. Write it in another way, without a variable or URL parameter named token, an Authorization header, a key, or a password in a URL.";
  }
  const approval: Approval = { id: randomUUID(), tool, title: q.title, detail: q.detail, canRemember: q.key !== null };
  const answer = new Promise<string | null>((resolve) => run.approvals.set(approval.id, { key: q.key, answer: resolve, approval }));
  const gone = () => void close(id, run, approval.id, "expired", null, STOPPED);
  signal.addEventListener("abort", gone, { once: true });
  await appendEvent(id, { type: "approval", approval });
  if (signal.aborted) gone();
  else await updateThread(id, { status: "waiting" });
  const why = await answer; // no time limit
  signal.removeEventListener("abort", gone);
  if (!run.approvals.size && !run.stop.signal.aborted) await updateThread(id, { status: "running" });
  return why;
}

/** Ends one approval. False when it was already answered. */
async function close(id: string, run: Run, approvalId: string, decision: Decision | "expired", note: string | null, why: string | null): Promise<boolean> {
  const pending = run.approvals.get(approvalId);
  if (!pending) return false;
  run.approvals.delete(approvalId);
  try {
    if (decision === "allow_always" && pending.key) {
      const { remembered } = await getMeta(id);
      await updateMeta(id, { remembered: [...new Set([...remembered, pending.key])] });
    }
    await appendEvent(id, { type: "approval_result", id: approvalId, decision, note });
  } catch (e) {
    pending.answer("The workspace could not save the answer, so this call was not allowed.");
    throw e;
  }
  pending.answer(why);
  return true;
}

const expire = (id: string, run: Run) => Promise.all([...run.approvals.keys()].map((a) => close(id, run, a, "expired", null, STOPPED)));

export async function answerApproval(id: string, approvalId: string, decision: Decision, note: string | null): Promise<void> {
  await existing(id);
  const run = runs().get(id);
  const pending = run?.approvals.get(approvalId);
  if (!run || !pending) throw new AgentError("This approval is no longer open.", 409);
  if (decision === "allow_always" && !pending.key) fail("This can only be allowed once.");
  const why = decision === "deny" ? `The user did not allow this.${note ? ` They said: ${note}` : " Do not try it another way."}` : null;
  if (!(await close(id, run, approvalId, decision, note, why))) throw new AgentError("This approval is no longer open.", 409);
}

export async function stopThread(id: string): Promise<void> {
  const { status } = await existing(id);
  const run = runs().get(id);
  if (run) run.stop.abort();
  // Nothing runs, whatever was saved. Never leave a thread that cannot be used.
  else if (["preparing", "running", "waiting"].includes(status)) await updateThread(id, { status: "interrupted" });
}
