import type { Effort, Mode, Thread, ThreadStatus, WorkspaceRepo } from "@/lib/agent/types";

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 1) return "under 1s";
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`;
}

export function usd(n: number): string {
  if (n > 0 && n < 0.01) return "under $0.01";
  return `$${n.toFixed(2)}`;
}

export const EFFORT_LABEL: Record<Effort, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high" };

export const MODE_LABEL: Record<Mode, { label: string; help: string }> = {
  ask: { label: "Ask first", help: "You approve every edit and command" },
  edits: { label: "Allow edits", help: "Edits run, commands ask" },
  auto: { label: "Auto", help: "Edits and commands run in the sandbox" },
  plan: { label: "Plan only", help: "Reads and plans, changes nothing" },
};

/** What "always" covers, per tool. Keep in step with the keys in lib/agent/policy.ts. */
export function alwaysLabel(tool: string): string {
  switch (tool) {
    case "Edit":
    case "Write":
      return "Allow all edits in this thread";
    case "Bash":
      return "Always allow this exact command";
    case "SandboxNetworkAccess":
      return "Always allow this host in this thread";
    default:
      return "Always allow this in this thread";
  }
}

/** Puts a starter in front of what was typed. A starter that was only clicked is swapped for the new one. */
export function withStarter(text: string, starter: string, starters: string[]): string {
  const typed = starters.reduce((t, s) => (t.startsWith(s) ? t.slice(s.length) : t), text).trim();
  return typed ? `${starter.trimEnd()}\n\n${typed}` : starter;
}

export type StatusView = { label: string; tone: "busy" | "attention" | "good" | "bad" | "quiet" };

/** What the sidebar and header say. `unseen` marks a thread that finished while you were elsewhere. */
export function statusView(status: ThreadStatus, unseen = false): StatusView | null {
  switch (status) {
    case "preparing":
      return { label: "Setting up", tone: "busy" };
    case "running":
      return { label: "Running", tone: "busy" };
    case "waiting":
      return { label: "Needs you", tone: "attention" };
    case "error":
      return { label: "Error", tone: "bad" };
    case "interrupted":
      return { label: "Stopped", tone: "quiet" };
    case "idle":
      return unseen ? { label: "Done", tone: "good" } : null;
  }
}

export const isBusy = (t: Pick<Thread, "status">) => t.status === "preparing" || t.status === "running" || t.status === "waiting";

export const leaseCommand = (target: string) => `daypass open ${target} -t 8h -r "agent console"`;

/** Reads a pasted GitHub pull request link, with or without /files and the like after it. */
export function parsePrUrl(text: string): { owner: string; name: string; number: number } | null {
  const m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/.exec(text.trim());
  return m ? { owner: m[1], name: m[2], number: Number(m[3]) } : null;
}

export function findRepo(repos: WorkspaceRepo[], owner: string, name: string): WorkspaceRepo | undefined {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  return repos.find((r) => same(r.owner, owner) && same(r.name, name));
}

export type Rows = { columns: string[]; rows: unknown[][]; note: string | null };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Long output is cut by the server. A list of rows that lost its end still has whole rows before the cut. */
function parseCut(text: string, truncated: boolean): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Without a cut, something else follows the JSON, such as an error. A table would hide it.
    if (!truncated || !text.startsWith("[{")) return null;
  }
  try {
    JSON.parse(text.slice(0, text.lastIndexOf("}]") + 2));
    return null; // The list is whole, so here too something follows it.
  } catch {}
  for (let at = text.lastIndexOf("},"), tries = 0; at > 0 && tries < 20; at = text.lastIndexOf("},", at - 1), tries++) {
    try {
      return JSON.parse(`${text.slice(0, at + 1)}]`);
    } catch {
      // That "}," was inside a value. Go further back.
    }
  }
  return null;
}

/**
 * Reads tool output as a table when it is JSON rows: a list of objects, `{ rows: [objects] }` or
 * `{ columns, rows: [lists] }`. Lines before the JSON are kept as a note, because Daypass writes the row
 * count and a "--- result rows" line first. Null means "show it as text".
 */
export function parseRows(output: string, truncated = false): Rows | null {
  const start = output.search(/^\s*[[{]/m);
  if (start < 0) return null;
  const note = output.slice(0, start).split("\n").filter((l) => l.trim() && !l.startsWith("---")).join(" ") || null;
  const value = parseCut(output.slice(start).trim(), truncated);
  const names = isObject(value) && Array.isArray(value.columns) ? value.columns : null;
  const rows = isObject(value) ? value.rows : value;
  if (!Array.isArray(rows)) return null;
  const columns = names?.map((c) => (isObject(c) ? String(c.name ?? "") : String(c))) ?? null;
  if (rows.length === 0) return columns ? { columns, rows: [], note } : null;
  if (rows.every(isObject)) {
    const keys = columns ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
    return keys.length ? { columns: keys, rows: rows.map((r) => keys.map((k) => r[k])), note } : null;
  }
  if (columns && rows.every(Array.isArray)) return { columns, rows, note };
  return null;
}

export function cellText(v: unknown): string {
  if (v === null || v === undefined) return "null";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** Tool input as people want to read it: the bare command or query, or tidy JSON. */
export function readableInput(input: string): string {
  try {
    const v: unknown = JSON.parse(input);
    if (!isObject(v)) return input;
    for (const key of ["command", "sql", "query"]) if (typeof v[key] === "string") return v[key];
    return JSON.stringify(v, null, 2);
  } catch {
    return input;
  }
}

/** The push was refused because its pull request was merged or closed meanwhile. */
export const isClosedPr = (status: number, data: unknown) => status === 409 && isObject(data) && data.code === "pr_closed";

export type PushBlock = { code: "workflows" | "secrets"; message: string; matches: { path: string; line: number | null; kind: string }[] };

/** Reads a 422 from the PR route that a person may overrule. Null for every other error. */
export function pushBlock(status: number, data: unknown): PushBlock | null {
  if (status !== 422 || !isObject(data) || (data.code !== "workflows" && data.code !== "secrets")) return null;
  const matches = Array.isArray(data.matches) ? data.matches.filter(isObject) : [];
  return {
    code: data.code,
    message: typeof data.error === "string" ? data.error : "",
    matches: matches.map((m) => ({ path: String(m.path ?? ""), line: typeof m.line === "number" ? m.line : null, kind: String(m.kind ?? "") })),
  };
}
