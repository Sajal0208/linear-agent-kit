"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Activity, Archive, ArchiveRestore, ChevronRight, CircleHelp, GitPullRequest, PanelLeft, ScanSearch, Search, SquarePen } from "lucide-react";
import type { Thread } from "@/lib/agent/types";
import { age } from "@/lib/age";
import { cn } from "@/lib/utils";
import { statusView, usd } from "./lib/format";
import { IconButton, Kbd, RepoTile } from "./primitives";
import { useWorkspace } from "./provider";
import { Status } from "./status";
import { ThemeToggle } from "./theme-toggle";
import { keysFor } from "./lib/shortcuts";

const rowClass =
  "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10 [&_svg]:size-4 [&_svg]:shrink-0";

export function Sidebar({ current, onCollapse }: { current: string | null; onCollapse: () => void }) {
  const { threads, repo, setDialog } = useWorkspace();
  const [q, setQ] = useState("");
  const [showArchived, setShowArchived] = useState(false);

  const { open, archived } = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const found = (threads ?? [])
      .filter((t) => {
        const text = [t.title, ...t.repos.flatMap((r) => [repo(r.repoId)?.label ?? r.repoId, r.branch, r.pr ? `#${r.pr.number}` : ""])].join(" ").toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { open: found.filter((t) => !t.archived), archived: found.filter((t) => t.archived) };
  }, [threads, repo, q]);

  const archivedShown = showArchived || q !== "";

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 pr-2 pl-4">
        <span className="flex-1 truncate text-sm font-semibold">Agent Console</span>
        <IconButton label="Hide threads" shortcut="sidebar" onClick={onCollapse}><PanelLeft /></IconButton>
      </div>

      <nav aria-label="Workspace" className="grid gap-px px-2">
        <Link href="/" aria-current={current === null ? "page" : undefined} className={cn(rowClass, "font-medium text-foreground", current === null && "bg-sidebar-accent")}>
          <SquarePen aria-hidden /> <span className="flex-1">New thread</span> <Kbd keys={keysFor("newThread")} className="pointer-coarse:hidden" />
        </Link>
        <button type="button" onClick={() => setDialog("review")} className={rowClass}><ScanSearch aria-hidden /> Review a PR</button>
        <Link href="/runs" className={rowClass}><Activity aria-hidden /> Runs</Link>
        <Link href="/prs" className={rowClass}><GitPullRequest aria-hidden /> Pull requests</Link>
      </nav>

      <div className="relative mx-2 mt-3 mb-1">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && q && (e.stopPropagation(), setQ(""))}
          aria-label="Search threads"
          placeholder="Search threads"
          className="h-8 w-full rounded-md bg-transparent pr-2 pl-8 text-[13px] outline-none placeholder:text-muted-foreground hover:bg-sidebar-accent/60 focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10 pointer-coarse:text-base"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {threads === null ? (
          <ThreadSkeleton />
        ) : (
          <>
            <ul aria-label="Threads" className="grid grid-cols-1 gap-px">
              {open.map((t) => <ThreadRow key={t.id} thread={t} current={t.id === current} />)}
            </ul>
            {open.length === 0 && (
              <p className="px-2 py-3 text-[13px] text-muted-foreground">{q ? "No thread matches." : "Threads you start show up here."}</p>
            )}
            {archived.length > 0 && (
              <>
                <button type="button" aria-expanded={archivedShown} onClick={() => setShowArchived(!showArchived)} className={cn(rowClass, "mt-2")}>
                  <span className="flex-1">Archived</span>
                  <span className="text-xs tabular-nums">{archived.length}</span>
                  <ChevronRight aria-hidden className={cn("!size-3.5 transition-transform", archivedShown && "rotate-90")} />
                </button>
                {archivedShown && (
                  <ul aria-label="Archived threads" className="grid grid-cols-1 gap-px">
                    {archived.map((t) => <ThreadRow key={t.id} thread={t} current={t.id === current} />)}
                  </ul>
                )}
              </>
            )}
          </>
        )}
      </div>

      <Footer />
    </div>
  );
}

function ThreadRow({ thread: t, current }: { thread: Thread; current: boolean }) {
  const { repo, seen, archive, queued, sending } = useWorkspace();
  const view = t.archived ? null : statusView(t.status, !current && seen[t.id] !== t.updatedAt);
  const labels = t.repos.map((r) => repo(r.repoId)?.label ?? r.repoId);
  return (
    <li className={cn("group relative rounded-lg", current ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/60")}>
      <Link
        href={`/t/${t.id}`}
        aria-current={current ? "page" : undefined}
        className="grid grid-cols-1 gap-1 rounded-lg px-2 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex h-4 items-center gap-1.5 text-xs text-muted-foreground">
          {labels[0] && <RepoTile label={labels[0]} />}
          <span className="min-w-0 flex-1 truncate">
            {labels[0] ?? "No repo"}{labels.length > 1 && ` +${labels.length - 1}`}
          </span>
          <span className="group-focus-within:opacity-0 group-hover:opacity-0 pointer-coarse:mr-8 pointer-coarse:!opacity-100">
            {view ? <Status view={view} /> : <time dateTime={t.updatedAt}>{age(t.updatedAt)}</time>}
          </span>
        </span>
        <span className={cn("flex items-center gap-1.5 text-[13px]", current || view ? "font-medium text-foreground" : "text-foreground/80")}>
          {t.kind === "review" && <ScanSearch aria-label="Review" className="size-3.5 shrink-0 text-muted-foreground" />}
          <span className="truncate">{t.title}</span>
          {(queued[t.id] || sending[t.id]?.unsure) && <span className="shrink-0 text-xs font-normal text-muted-foreground">1 queued</span>}
        </span>
      </Link>
      <IconButton
        label={t.archived ? "Move out of the archive" : "Archive"}
        onClick={() => archive(t, !t.archived)}
        className="absolute top-1 right-1 h-6 min-w-6 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:top-0 pointer-coarse:right-0 pointer-coarse:opacity-100 [&_svg]:size-3.5"
      >
        {t.archived ? <ArchiveRestore /> : <Archive />}
      </IconButton>
    </li>
  );
}

function ThreadSkeleton() {
  return (
    <div role="status" aria-label="Loading threads" className="grid gap-3 px-2 py-2">
      {[70, 90, 55].map((w) => (
        <div key={w} className="grid gap-2">
          <div className="h-3 w-20 rounded bg-muted" />
          <div className="h-3 rounded bg-muted" style={{ width: `${w}%` }} />
        </div>
      ))}
    </div>
  );
}

function Footer() {
  const { status, down, setDialog } = useWorkspace();
  return (
    <div className="shrink-0 border-t px-4 pt-3 pb-2">
      {down ? (
        <p className="text-xs text-destructive">{down.status ? down.message : "The server is not answering. Trying again."}</p>
      ) : status ? (
        <div className="grid gap-2 text-xs text-muted-foreground">
          <div
            role="meter"
            aria-label="Spent against the cap"
            aria-valuenow={status.spentUsd}
            aria-valuemin={0}
            aria-valuemax={status.budgetUsd}
            aria-valuetext={`${usd(status.spentUsd)} of ${usd(status.budgetUsd)}`}
            className="h-1 overflow-hidden rounded-full bg-muted"
          >
            <div
              className={cn("h-full rounded-full", status.spentUsd >= status.budgetUsd * 0.9 ? "bg-destructive" : "bg-primary")}
              style={{ width: `${Math.min(100, (100 * status.spentUsd) / (status.budgetUsd || 1))}%` }}
            />
          </div>
          <dl className="grid gap-1.5">
            <div className="flex justify-between gap-2">
              <dt>Spent</dt>
              <dd className="text-foreground tabular-nums">{usd(status.spentUsd)} of {usd(status.budgetUsd)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>Engine</dt>
              <dd className={cn(!status.hasKey && status.engine === "claude" && "text-warning")}>
                {status.engine === "demo" ? "Demo, no cost" : status.hasKey ? "Claude" : "Claude, no key"}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt>Database</dt>
              <dd className="truncate">{databaseState(status.db)}</dd>
            </div>
          </dl>
        </div>
      ) : (
        <div className="h-16" />
      )}
      <div className="mt-1.5 -ml-2 flex items-center">
        <ThemeToggle />
        <IconButton label="Keyboard shortcuts" shortcut="help" tipSide="top" onClick={() => setDialog("help")}><CircleHelp /></IconButton>
      </div>
    </div>
  );
}

function databaseState(db: { installed: boolean; targets: { name: string; open: boolean }[] }): string {
  if (!db.installed) return "Daypass not installed";
  const open = db.targets.filter((t) => t.open).map((t) => t.name);
  return open.length ? `${open.join(", ")} open` : "No lease open";
}
