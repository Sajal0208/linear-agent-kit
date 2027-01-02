/** Shared contract for the agent workspace. Browser-safe: types and constants only. */

export const MODELS = [
  { id: "claude-opus-5-6", label: "Opus 5.6" },
  { id: "claude-sonnet-5-6", label: "Sonnet 5.6" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5" },
] as const;
export type ModelId = (typeof MODELS)[number]["id"];

export const EFFORTS = ["low", "medium", "high", "xhigh"] as const;
export type Effort = (typeof EFFORTS)[number];

/** ask = approve every edit and command. edits = edits run, commands ask. auto = both run in the sandbox. plan = read only. */
export const MODES = ["ask", "edits", "auto", "plan"] as const;
export type Mode = (typeof MODES)[number];

/** idle = ready for a message. waiting = an approval is open. interrupted = stopped, or the server restarted mid-turn. */
export type ThreadStatus = "preparing" | "idle" | "running" | "waiting" | "interrupted" | "error";

export type WorkspaceRepo = { id: string; label: string; owner: string; name: string; base: string };

export type ThreadRepo = {
  repoId: string;
  branch: string;
  base: string;
  /** Commit the branch started from. Diffs compare against this. */
  baseSha: string | null;
  pr: { number: number; url: string; draft: boolean } | null;
};

export type Thread = {
  id: string;
  kind: "chat" | "review";
  title: string;
  status: ThreadStatus;
  error: string | null;
  model: ModelId;
  effort: Effort;
  mode: Mode;
  repos: ThreadRepo[];
  /** Daypass target this thread may query, or null for no database access. */
  dbTarget: string | null;
  /** Set when kind is "review". */
  review: { repoId: string; number: number; title: string; url: string; headSha: string } | null;
  archived: boolean;
  costUsd: number;
  createdAt: string;
  updatedAt: string;
};

export type Approval = {
  id: string;
  tool: string;
  title: string;
  /** Exactly what will run or change, redacted. */
  detail: string;
  /** False when only a one-time answer is allowed (pull requests, for example). */
  canRemember: boolean;
};

export type Finding = {
  severity: "high" | "medium" | "low";
  path: string;
  /** Line on the new side of the diff, or null for a file-level note. */
  line: number | null;
  title: string;
  body: string;
};

export type ReviewDraft = { summary: string; findings: Finding[]; postedUrl: string | null };

/** Saved, ordered history. `seq` starts at 1 and never repeats in a thread. All text is redacted before it is saved. */
export type ThreadEvent = { seq: number; at: string } & (
  | { type: "user"; id: string; text: string }
  | { type: "assistant"; id: string; text: string }
  | { type: "thinking"; id: string; text: string }
  | { type: "tool"; id: string; name: string; summary: string; input: string }
  | { type: "tool_result"; id: string; ok: boolean; output: string; truncated: boolean }
  | { type: "approval"; approval: Approval }
  | { type: "approval_result"; id: string; decision: Decision | "expired"; note: string | null }
  | { type: "pr"; repoId: string; number: number; url: string; draft: boolean }
  | { type: "review"; draft: ReviewDraft }
  | { type: "turn_end"; reason: "done" | "stopped" | "error" | "budget"; costUsd: number; ms: number; message: string | null }
);

export type Decision = "allow" | "allow_always" | "deny";

/** Server-sent events on /api/threads/:id/events. Only `event` carries an SSE id (its seq). */
export type StreamMessage =
  | { kind: "event"; event: ThreadEvent }
  | { kind: "delta"; id: string; channel: "assistant" | "thinking"; text: string }
  | { kind: "thread"; thread: Thread };

export type FileDiff = {
  path: string;
  oldPath: string | null;
  status: "added" | "modified" | "deleted" | "renamed";
  additions: number;
  deletions: number;
  binary: boolean;
  /** Unified diff hunks, or "" when binary or too large. */
  patch: string;
  tooLarge: boolean;
};
export type RepoDiff = { repoId: string; files: FileDiff[] };

export type OpenPr = { repoId: string; number: number; title: string; url: string; author: string; headRefName: string; baseRefName: string; isDraft: boolean; updatedAt: string };

export type WorkspaceStatus = {
  /** False in hosted mode: the workspace runs only on the owner's own machine. */
  available: boolean;
  engine: "claude" | "demo";
  hasKey: boolean;
  spentUsd: number;
  budgetUsd: number;
  repos: WorkspaceRepo[];
  db: { installed: boolean; targets: { name: string; open: boolean; expiresAt: string | null }[] };
};
