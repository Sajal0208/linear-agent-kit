import type { LogLine } from "./log";
import { reposFor } from "./registry";

export type RunStatus = "queued" | "working" | "asked" | "pr-open" | "merged" | "failed" | "stopped";

export type AgentIssue = {
  /** Company whose Linear workspace the issue lives in. */
  org: string;
  identifier: string;
  title: string;
  url: string;
  stateName: string;
  /** Linear workflow state type: triage, backlog, unstarted, started, completed, canceled. */
  stateType: string;
  labels: string[];
  createdAt: string;
  updatedAt: string;
};

export type RunPr = {
  repoId: string;
  number: number;
  url: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  headRefName: string;
};

export type Run = {
  issue: string;
  title: string;
  repoId: string | null;
  status: RunStatus;
  url: string;
  stateName: string;
  prUrl?: string;
  prNumber?: number;
  createdAt: string;
  updatedAt: string;
};

const WORKING_MS = 10 * 60_000;
const ASKED_RE = /\basked\b|question|waiting for/i;

export function prIssueId(headRefName: string): string | null {
  return /\b([A-Za-z][A-Za-z0-9]+-\d+)/.exec(headRefName)?.[1].toUpperCase() ?? null;
}

// Labels are unique within a company, not across them (both use "backend").
export function repoIdForLabels(labels: string[], org: string): string | null {
  return reposFor(org).find((r) => labels.includes(r.label))?.id ?? null;
}

function statusOf(issue: AgentIssue, prs: RunPr[], lastLog: LogLine | null, now: number): RunStatus {
  const merged = prs.some((p) => p.state === "MERGED");
  if (issue.stateType === "completed" || issue.stateType === "canceled") return merged ? "merged" : "stopped";
  if (prs.some((p) => p.state === "OPEN")) return "pr-open";
  if (merged) return "merged";
  if (!lastLog) return "queued";
  if (lastLog.level === "ERROR") return "failed";
  if (ASKED_RE.test(lastLog.message)) return "asked";
  return now - Date.parse(lastLog.ts) <= WORKING_MS ? "working" : "queued";
}

/** prs: the PRs already matched to this issue. */
export function toRun(issue: AgentIssue, prs: RunPr[], lastLog: LogLine | null, now = Date.now()): Run {
  const pr = prs.find((p) => p.state === "OPEN") ?? prs.find((p) => p.state === "MERGED") ?? prs[0];
  const updatedAt = [issue.updatedAt, lastLog?.ts].filter(Boolean).sort().at(-1)!;
  return {
    issue: issue.identifier,
    title: issue.title,
    repoId: repoIdForLabels(issue.labels, issue.org),
    status: statusOf(issue, prs, lastLog, now),
    url: issue.url,
    stateName: issue.stateName,
    prUrl: pr?.url,
    prNumber: pr?.number,
    createdAt: issue.createdAt,
    updatedAt,
  };
}
