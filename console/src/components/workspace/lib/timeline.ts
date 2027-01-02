import type { Approval, Decision, ReviewDraft, ThreadEvent } from "@/lib/agent/types";

type Of<T extends ThreadEvent["type"]> = Extract<ThreadEvent, { type: T }>;

export type Step =
  | { kind: "thinking"; id: string; text: string }
  | { kind: "tool"; id: string; call: Of<"tool">; result: Of<"tool_result"> | null };

export type Item =
  | { kind: "user"; key: string; event: Of<"user"> }
  | { kind: "assistant"; key: string; event: Of<"assistant"> }
  | { kind: "activity"; key: string; steps: Step[] }
  | { kind: "approval"; key: string; approval: Approval; answer: { decision: Decision | "expired"; note: string | null } | null }
  | { kind: "pr"; key: string; event: Of<"pr"> }
  | { kind: "review"; key: string; draft: ReviewDraft }
  | { kind: "end"; key: string; event: Of<"turn_end"> };

/** One message from the user and everything that followed it. */
export type Turn = { key: string; lastSeq: number; items: Item[] };

/**
 * Groups history into turns. Turns that did not change are returned as the same objects from
 * `previous`, so React can skip them while the last one is still being written.
 */
export function buildTurns(events: ThreadEvent[], previous: Turn[] = []): Turn[] {
  const groups: ThreadEvent[][] = [];
  for (const e of events) {
    // A turn can also end without a new user message, for example after a server restart.
    if (e.type === "user" || groups.length === 0) groups.push([e]);
    else groups[groups.length - 1].push(e);
  }
  return groups.map((group, i) => {
    const key = `turn-${group[0].seq}`;
    const lastSeq = group[group.length - 1].seq;
    const old = previous[i];
    return old && old.key === key && old.lastSeq === lastSeq ? old : { key, lastSeq, items: buildItems(group) };
  });
}

function buildItems(events: ThreadEvent[]): Item[] {
  const items: Item[] = [];
  const tools = new Map<string, Extract<Step, { kind: "tool" }>>();
  const approvals = new Map<string, Extract<Item, { kind: "approval" }>>();

  const addStep = (step: Step, seq: number) => {
    const last = items[items.length - 1];
    if (last?.kind === "activity") last.steps.push(step);
    else items.push({ kind: "activity", key: `a${seq}`, steps: [step] });
  };

  for (const e of events) {
    const key = `e${e.seq}`;
    switch (e.type) {
      case "user":
        items.push({ kind: "user", key, event: e });
        break;
      case "assistant":
        if (e.text.trim()) items.push({ kind: "assistant", key, event: e });
        break;
      case "thinking":
        if (e.text.trim()) addStep({ kind: "thinking", id: e.id, text: e.text }, e.seq);
        break;
      case "tool": {
        const step: Step = { kind: "tool", id: e.id, call: e, result: null };
        tools.set(e.id, step);
        addStep(step, e.seq);
        break;
      }
      case "tool_result": {
        const step = tools.get(e.id);
        if (step) step.result = e;
        break;
      }
      case "approval": {
        const item: Item = { kind: "approval", key, approval: e.approval, answer: null };
        approvals.set(e.approval.id, item);
        items.push(item);
        break;
      }
      case "approval_result": {
        const item = approvals.get(e.id);
        if (item) item.answer = { decision: e.decision, note: e.note };
        break;
      }
      case "pr":
        items.push({ kind: "pr", key, event: e });
        break;
      case "review":
        items.push({ kind: "review", key, draft: e.draft });
        break;
      case "turn_end":
        items.push({ kind: "end", key, event: e });
        break;
    }
  }
  return items;
}

/** `seq` names the draft when it is posted, so a newer one can't slip in unseen. */
export type SavedReview = ReviewDraft & { seq: number };

/** The newest review draft in a thread, or null. */
export function latestReview(events: ThreadEvent[]): SavedReview | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.type === "review") return { ...e.draft, seq: e.seq };
  }
  return null;
}

export type ToolKind = "read" | "search" | "edit" | "command" | "database" | "web" | "github" | "plan" | "other";

export function toolKind(name: string): ToolKind {
  const n = name.toLowerCase();
  if (n.startsWith("mcp__github")) return "github";
  if (/daypass|postgres|database|sql/.test(n)) return "database";
  if (["read", "notebookread", "ls"].includes(n)) return "read";
  if (["grep", "glob", "toolsearch"].includes(n)) return "search";
  if (["edit", "write", "multiedit", "notebookedit"].includes(n)) return "edit";
  if (n === "bash" || n === "bashoutput" || n === "killshell") return "command";
  if (n.startsWith("web")) return "web";
  if (n === "todowrite" || n === "exitplanmode" || n.startsWith("task")) return "plan";
  return "other";
}

const PHRASES: Record<ToolKind, (n: number) => string> = {
  read: (n) => `read ${n} file${n === 1 ? "" : "s"}`,
  search: (n) => `searched ${times(n)}`,
  edit: (n) => `made ${n} edit${n === 1 ? "" : "s"}`,
  command: (n) => `ran ${n} command${n === 1 ? "" : "s"}`,
  database: (n) => `queried the database ${times(n)}`,
  web: (n) => `looked at ${n} web page${n === 1 ? "" : "s"}`,
  github: (n) => `used GitHub ${times(n)}`,
  plan: () => "updated its plan",
  other: (n) => `used ${n} other tool${n === 1 ? "" : "s"}`,
};
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

/** "Read 3 files, ran 1 command". Kinds keep the order in which they first came up. */
export function activitySummary(steps: Step[]): string {
  const counts = new Map<ToolKind, number>();
  for (const s of steps) {
    if (s.kind !== "tool") continue;
    const k = toolKind(s.call.name);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  if (counts.size === 0) return "Thought about it";
  const text = [...counts].map(([k, n]) => PHRASES[k](n)).join(", ");
  return text[0].toUpperCase() + text.slice(1);
}

const VERB: Partial<Record<ToolKind, [todo: string, done: string]>> = {
  read: ["Read", "Read"],
  search: ["Search for", "Searched for"],
  edit: ["Edit", "Edited"],
  web: ["Look at", "Looked at"],
};

/** One step in words. Past tense only once it worked. Commands and queries stand on their own, next to their icon. */
export function stepLabel({ call, result }: Pick<Extract<Step, { kind: "tool" }>, "call" | "result">): string {
  // "mcp__github__create_pull_request" says more as "create pull request".
  const name = call.name.replace(/^mcp__\w+?__/, "").replace(/_/g, " ");
  if (!call.summary) return name;
  const kind = toolKind(call.name);
  if (kind === "command" || kind === "database") return call.summary;
  const verb = call.name === "Write" ? ["Write", "Wrote"] : VERB[kind];
  return `${verb ? verb[result?.ok ? 1 : 0] : `${name}:`} ${call.summary}`;
}
