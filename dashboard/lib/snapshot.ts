import { staleErrors } from "./cache";
import { botPrs } from "./github";
import { health } from "./health";
import { linearIssues } from "./linear";
import type { LogLine } from "./logParser";
import { redact } from "./redact";
import { logStream } from "./logStream";
import { readRepos, readSessions, type CyrusSession, type RepoInfo } from "./state";
import type { Outcome, PrView, SessionView, Snapshot } from "./types";

const LIVE = new Set(["pending", "active", "awaitingInput"]);
const TZ = process.env.DASHBOARD_TZ ?? "Asia/Kolkata";
const day = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: TZ });

async function settle<T>(p: Promise<T>, fallback: T, label: string, errors: string[]) {
  try {
    return await p;
  } catch (e) {
    errors.push(redact(`${label}: ${(e as Error).message}`));
    return fallback;
  }
}

function outcome(s: CyrusSession, pr: PrView | undefined, stopped: boolean): Outcome {
  if (s.status === "pending" || s.status === "active") return "running";
  if (pr) return "pr";
  if (s.status === "awaitingInput") return "question";
  if (s.status === "error") return "failed";
  if (s.status === "stale" || stopped) return "stopped";
  return "done";
}

function view(
  s: CyrusSession,
  repos: Map<string, RepoInfo>,
  logs: LogLine[],
  prs: PrView[],
): SessionView {
  const issue = s.issue?.identifier ?? s.issueContext?.issueIdentifier ?? null;
  const r = s.repositories?.[0];
  const repo = r ? (repos.get(r.repositoryId)?.name ?? null) : null;
  const branch = r?.branchName ?? s.issue?.branchName ?? null;
  const short = s.id.slice(0, 8);
  // A re-run ticket has several sessions on one issue, so match on the session id; fall back to
  // the issue only for lines that carry no session context.
  const mine = logs.filter(
    (l) => l.session === short || (l.session === null && issue !== null && l.issue === issue),
  );
  const pr = prs.find((p) => p.head === branch && (!repo || p.repo === repo));
  const stopped = mine.some((l) => l.event === "session_stopped");
  const lastInfo = [...mine].reverse().find((l) => l.level !== "DEBUG");
  return {
    id: s.id,
    issue,
    title: s.issue?.title ?? "(no title)",
    repo,
    branch,
    baseBranch: r?.baseBranchName ?? (r ? (repos.get(r.repositoryId)?.baseBranch ?? null) : null),
    status: s.status,
    outcome: outcome(s, pr, stopped),
    startedAt: s.createdAt,
    updatedAt: s.updatedAt,
    costUsd: s.metadata?.totalCostUsd ?? null,
    step: lastInfo?.message ?? null,
    lastLines: mine.slice(-3),
    linearUrl: s.issue?.url ?? null,
    linearState: null,
    prUrl: pr?.url ?? null,
  };
}

export async function buildSnapshot(): Promise<Snapshot> {
  const errors: string[] = [];
  const [sessions, repos, prs] = await Promise.all([
    settle(readSessions(), [], "Cyrus state", errors),
    settle(readRepos(), new Map(), "Repo map", errors),
    settle(botPrs(), [], "GitHub", errors),
  ]);
  logStream.start();
  const logs = logStream.lines;

  const views = sessions
    .map((s) => view(s, repos, logs, prs))
    .sort((a, b) => b.startedAt - a.startedAt);
  const now = views.filter((v) => LIVE.has(v.status));
  const history = views.slice(0, 50);

  const shown = [...now, ...history].map((v) => v.issue).filter((i): i is string => !!i);
  const issues = await settle(linearIssues(shown), new Map(), "Linear", errors);
  for (const v of [...now, ...history]) {
    const i = v.issue ? issues.get(v.issue) : undefined;
    if (i) {
      v.linearUrl = i.url;
      v.linearState = i.state;
    }
  }

  const days: { day: string; count: number }[] = [];
  for (let i = 13; i >= 0; i--) days.push({ day: day(Date.now() - i * 86_400_000), count: 0 });
  for (const v of views) {
    const d = days.find((x) => x.day === day(v.startedAt));
    if (d) d.count++;
  }

  const month = day(Date.now()).slice(0, 7);
  const spend = views
    .filter((v) => day(v.startedAt).startsWith(month))
    .reduce((sum, v) => sum + (v.costUsd ?? 0), 0);

  return {
    at: Date.now(),
    now,
    history,
    perDay: days,
    prs,
    health: await health(spend),
    errors: [...errors, ...staleErrors().map(redact)],
  };
}
