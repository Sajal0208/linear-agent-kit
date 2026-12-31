import type { LogLine } from "./logParser";

export type Outcome = "running" | "pr" | "question" | "failed" | "stopped" | "done";

export interface SessionView {
  id: string;
  issue: string | null;
  title: string;
  repo: string | null;
  branch: string | null;
  baseBranch: string | null;
  status: string;
  outcome: Outcome;
  startedAt: number;
  updatedAt: number;
  costUsd: number | null;
  step: string | null;
  lastLines: LogLine[];
  linearUrl: string | null;
  linearState: string | null;
  prUrl: string | null;
}

export interface PrView {
  repo: string;
  number: number;
  title: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  base: string;
  head: string;
  reviewDecision: string | null;
  mergedBy: string | null;
  mergedByHuman: boolean;
  url: string;
  createdAt: string;
}

export interface Health {
  cpuPct: number;
  load1: number;
  memUsed: number;
  memTotal: number;
  diskUsed: number | null;
  diskTotal: number | null;
  cyrus: { active: string; sub: string; since: number | null };
  cyrusBusy: "idle" | "busy" | null;
  certs: { host: string; validTo: number | null; error?: string }[];
  spendMonthUsd: number;
}

export interface Snapshot {
  at: number;
  now: SessionView[];
  history: SessionView[];
  perDay: { day: string; count: number }[];
  prs: PrView[];
  health: Health;
  errors: string[];
}
