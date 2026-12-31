"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ago, bytes, clock, duration } from "@/lib/format";
import type { Level, LogLine } from "@/lib/logParser";
import type { Health, Outcome, PrView, SessionView } from "@/lib/types";

const LEVELS: Level[] = ["DEBUG", "INFO", "WARN", "ERROR"];
const LEVEL_TEXT: Record<Level, string> = {
  DEBUG: "text-muted-foreground",
  INFO: "text-sky-600 dark:text-sky-400",
  WARN: "text-amber-600 dark:text-amber-400",
  ERROR: "text-red-600 dark:text-red-400",
};
const OUTCOME: Record<Outcome, { label: string; cls: string }> = {
  running: { label: "running", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  pr: { label: "PR opened", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  question: { label: "asked a question", cls: "bg-violet-500/15 text-violet-700 dark:text-violet-300" },
  failed: { label: "failed", cls: "bg-red-500/15 text-red-700 dark:text-red-300" },
  stopped: { label: "stopped", cls: "bg-zinc-500/15 text-zinc-700 dark:text-zinc-300" },
  done: { label: "done, no PR", cls: "bg-zinc-500/15 text-zinc-700 dark:text-zinc-300" },
};
const selectCls =
  "border-input bg-background h-9 rounded-md border px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function Section({ title, extra, children }: { title: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="text-muted-foreground rounded-md border border-dashed px-4 py-6 text-center text-sm">{children}</p>
);

function IssueLink({ s }: { s: SessionView }) {
  const label = s.issue ?? s.id.slice(0, 8);
  return s.linearUrl ? (
    <a href={s.linearUrl} target="_blank" rel="noreferrer" className="font-mono underline-offset-2 hover:underline">
      {label}
    </a>
  ) : (
    <span className="font-mono">{label}</span>
  );
}

function LogRow({ l }: { l: LogLine }) {
  return (
    <div className="font-mono text-xs leading-5 break-all whitespace-pre-wrap">
      <span className="text-muted-foreground">{clock(l.ts)} </span>
      <span className={LEVEL_TEXT[l.level]}>{l.level.padEnd(5)} </span>
      {l.component && <span className="text-muted-foreground">[{l.component}] </span>}
      {l.issue && <span className="text-violet-600 dark:text-violet-400">{l.issue} </span>}
      {l.event ? (
        <span className="font-semibold">
          {l.event}
          {l.attrs && <span className="text-muted-foreground font-normal"> {JSON.stringify(l.attrs)}</span>}
        </span>
      ) : (
        l.message
      )}
    </div>
  );
}

export function NowSection({ sessions, at }: { sessions: SessionView[] | null; at: number }) {
  const now = useNow();
  return (
    <Section title="Now">
      {sessions === null ? (
        <Empty>Loading…</Empty>
      ) : sessions.length === 0 ? (
        <Empty>No active sessions. The agent is idle.</Empty>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {sessions.map((s) => (
            <Card key={s.id} className="gap-3 py-4">
              <CardHeader className="px-4">
                <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                  <IssueLink s={s} />
                  <Badge className={OUTCOME[s.outcome].cls}>
                    {s.status === "awaitingInput" ? "waiting for reply" : s.status}
                  </Badge>
                  <span className="text-muted-foreground ml-auto text-sm font-normal tabular-nums">
                    {duration(Math.max(now, at) - s.startedAt)}
                  </span>
                </CardTitle>
                <p className="text-sm">{s.title}</p>
                <p className="text-muted-foreground font-mono text-xs break-all">
                  {s.repo ?? "?"} · {s.branch ?? "?"} → {s.baseBranch ?? "?"}
                </p>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 px-4">
                {s.step && (
                  <p className="text-sm">
                    <span className="text-muted-foreground">Now: </span>
                    {s.step}
                  </p>
                )}
                <div className="bg-muted/50 rounded-md p-2">
                  {s.lastLines.length ? s.lastLines.map((l) => <LogRow key={l.id} l={l} />) : (
                    <span className="text-muted-foreground text-xs">No log lines yet</span>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </Section>
  );
}

export function LogSection({ logs }: { logs: LogLine[] }) {
  const [issue, setIssue] = useState("");
  const [minLevel, setMinLevel] = useState<Level>("INFO");
  const [q, setQ] = useState("");
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);

  const issues = useMemo(
    () => [...new Set(logs.map((l) => l.issue).filter((i): i is string => !!i))].sort(),
    [logs],
  );
  const shown = useMemo(() => {
    const min = LEVELS.indexOf(minLevel);
    const needle = q.toLowerCase();
    return logs
      .filter(
        (l) =>
          LEVELS.indexOf(l.level) >= min &&
          (!issue || l.issue === issue) &&
          (!needle || l.message.toLowerCase().includes(needle)),
      )
      .slice(-500);
  }, [logs, issue, minLevel, q]);

  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown, follow]);

  const onScroll = () => {
    const el = box.current;
    if (el) setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
  };

  return (
    <Section
      title="Live log"
      extra={
        <div className="flex flex-wrap items-center gap-2">
          <select className={selectCls} value={issue} onChange={(e) => setIssue(e.target.value)} aria-label="Issue">
            <option value="">All issues</option>
            {issues.map((i) => (
              <option key={i}>{i}</option>
            ))}
          </select>
          <select
            className={selectCls}
            value={minLevel}
            onChange={(e) => setMinLevel(e.target.value as Level)}
            aria-label="Minimum level"
          >
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}+
              </option>
            ))}
          </select>
          <Input className="h-9 w-40" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      }
    >
      <div className="relative">
        <div ref={box} onScroll={onScroll} className="bg-muted/40 h-96 overflow-y-auto rounded-md border p-3">
          {shown.length ? shown.map((l) => <LogRow key={l.id} l={l} />) : (
            <span className="text-muted-foreground text-sm">No matching lines.</span>
          )}
        </div>
        {!follow && (
          <button
            onClick={() => setFollow(true)}
            className="bg-primary text-primary-foreground absolute right-3 bottom-3 rounded-md px-3 py-1 text-xs shadow"
          >
            Jump to latest
          </button>
        )}
      </div>
    </Section>
  );
}

const REVIEW: Record<string, string> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes requested",
  REVIEW_REQUIRED: "review required",
};
const PR_STATE: Record<PrView["state"], string> = {
  OPEN: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  MERGED: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  CLOSED: "bg-zinc-500/15 text-zinc-700 dark:text-zinc-300",
};

export function PrSection({ prs }: { prs: PrView[] | null }) {
  return (
    <Section title="Pull requests">
      {prs === null ? (
        <Empty>Loading…</Empty>
      ) : prs.length === 0 ? (
        <Empty>No PRs by the bot yet.</Empty>
      ) : (
        <div className="divide-y rounded-md border">
          {prs.map((p) => (
            <a
              key={p.url}
              href={p.url}
              target="_blank"
              rel="noreferrer"
              className="hover:bg-muted/50 flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:gap-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge className={PR_STATE[p.state]}>{p.state.toLowerCase()}</Badge>
                {p.mergedByHuman && <Badge variant="outline">merged by {p.mergedBy}</Badge>}
                {p.reviewDecision && p.state === "OPEN" && (
                  <Badge variant="outline">{REVIEW[p.reviewDecision] ?? p.reviewDecision}</Badge>
                )}
              </div>
              <span className="min-w-0 flex-1 truncate text-sm">{p.title}</span>
              <span className="text-muted-foreground font-mono text-xs whitespace-nowrap">
                {p.repo}#{p.number} → {p.base} · {ago(Date.parse(p.createdAt))}
              </span>
            </a>
          ))}
        </div>
      )}
    </Section>
  );
}

function Sparkline({ perDay }: { perDay: { day: string; count: number }[] }) {
  const max = Math.max(1, ...perDay.map((d) => d.count));
  const w = 140;
  const h = 32;
  const step = perDay.length > 1 ? w / (perDay.length - 1) : w;
  const pts = perDay.map((d, i) => `${(i * step).toFixed(1)},${(h - 2 - (d.count / max) * (h - 4)).toFixed(1)}`);
  const total = perDay.reduce((s, d) => s + d.count, 0);
  return (
    <div className="flex items-center gap-2" title={perDay.map((d) => `${d.day}: ${d.count}`).join("\n")}>
      <svg width={w} height={h} className="text-sky-500" aria-label="Sessions per day, last 14 days">
        <polyline points={pts.join(" ")} fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
      <span className="text-muted-foreground text-xs">{total} in 14 days</span>
    </div>
  );
}

export function HistorySection({
  history,
  perDay,
}: {
  history: SessionView[] | null;
  perDay: { day: string; count: number }[];
}) {
  return (
    <Section title="History" extra={perDay.length ? <Sparkline perDay={perDay} /> : null}>
      {history === null ? (
        <Empty>Loading…</Empty>
      ) : history.length === 0 ? (
        <Empty>No sessions yet.</Empty>
      ) : (
        <div className="divide-y rounded-md border">
          {history.map((s) => (
            <div key={s.id} className="flex flex-col gap-1 px-3 py-2 text-sm sm:flex-row sm:items-center sm:gap-3">
              <div className="flex items-center gap-2">
                <IssueLink s={s} />
                <Badge className={OUTCOME[s.outcome].cls}>{OUTCOME[s.outcome].label}</Badge>
              </div>
              <span className="min-w-0 flex-1 truncate">{s.title}</span>
              <span className="text-muted-foreground text-xs whitespace-nowrap">
                {s.repo ?? "?"} · {duration((s.outcome === "running" ? Date.now() : s.updatedAt) - s.startedAt)}
                {s.costUsd !== null && ` · $${s.costUsd.toFixed(2)}`} · {ago(s.startedAt)}
                {s.prUrl && (
                  <>
                    {" · "}
                    <a href={s.prUrl} target="_blank" rel="noreferrer" className="underline">
                      PR
                    </a>
                  </>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

function Stat({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <Card className="gap-1 py-3">
      <CardContent className="px-4">
        <p className="text-muted-foreground text-xs">{label}</p>
        <p className={`text-lg font-semibold tabular-nums ${warn ? "text-red-600 dark:text-red-400" : ""}`}>{value}</p>
        {sub && <p className="text-muted-foreground text-xs">{sub}</p>}
      </CardContent>
    </Card>
  );
}

export function HealthSection({ health, at }: { health: Health | null; at: number }) {
  if (!health) return <Section title="Health"><Empty>Loading…</Empty></Section>;
  const memPct = Math.round((health.memUsed / health.memTotal) * 100);
  const diskPct = health.diskTotal ? Math.round(((health.diskUsed ?? 0) / health.diskTotal) * 100) : null;
  const up = health.cyrus.active === "active";
  return (
    <Section title="Health">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat
          label="cyrus service"
          value={health.cyrus.active}
          warn={!up}
          sub={[
            up && health.cyrus.since ? `up ${duration(at - health.cyrus.since)}` : health.cyrus.sub,
            health.cyrusBusy,
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        <Stat label="CPU" value={`${health.cpuPct}%`} sub={`load ${health.load1.toFixed(2)}`} warn={health.cpuPct > 90} />
        <Stat label="RAM" value={`${memPct}%`} sub={`${bytes(health.memUsed)} / ${bytes(health.memTotal)}`} warn={memPct > 90} />
        <Stat
          label="Disk /"
          value={diskPct === null ? "?" : `${diskPct}%`}
          sub={`${bytes(health.diskUsed)} / ${bytes(health.diskTotal)}`}
          warn={(diskPct ?? 0) > 85}
        />
        {health.certs.map((c) => {
          const days = c.validTo ? Math.floor((c.validTo - at) / 86_400_000) : null;
          return (
            <Stat
              key={c.host}
              label={`TLS ${c.host}`}
              value={days === null ? "unknown" : `${days} days`}
              sub={c.validTo ? `expires ${new Date(c.validTo).toLocaleDateString()}` : c.error}
              warn={days === null || days < 14}
            />
          );
        })}
        <Stat
          label="Agent spend this month"
          value={`$${health.spendMonthUsd.toFixed(2)}`}
          sub="sum of session costs; Console is the source of truth"
        />
      </div>
    </Section>
  );
}
