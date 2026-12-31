"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, ChevronRight, GitPullRequest, Search } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Input } from "@/components/ui/input";
import { VmBanner } from "@/components/vm-banner";
import { age } from "@/lib/age";
import type { Run, RunStatus } from "@/lib/runs";
import { cn } from "@/lib/utils";
import { VM_FIX_COMMAND } from "@/lib/vm";

type RunRow = Run & { service: string | null };

const ACTIVE: RunStatus[] = ["working", "asked", "queued", "pr-open"];
const TABS = [
  { id: "active", label: "Active" },
  { id: "done", label: "Done" },
  { id: "all", label: "All" },
] as const;

export default function RunsPage() {
  const [runs, setRuns] = useState<RunRow[] | null>(null);
  const [vmReachable, setVmReachable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("active");
  const [q, setQ] = useState("");

  useEffect(() => {
    const load = () =>
      fetch("/api/runs")
        .then(async (r) => {
          const data = await r.json();
          if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
          setRuns(data.runs);
          setVmReachable(data.vmReachable);
          setError(null);
        })
        .catch((e) => setError(e.message));
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, []);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (runs ?? [])
      .filter((r) => (tab === "all" ? true : tab === "active" ? ACTIVE.includes(r.status) : !ACTIVE.includes(r.status)))
      .filter((r) => !needle || `${r.issue} ${r.title} ${r.repoId ?? ""}`.toLowerCase().includes(needle));
  }, [runs, tab, q]);

  const count = (id: (typeof TABS)[number]["id"]) =>
    (runs ?? []).filter((r) => (id === "all" ? true : id === "active" ? ACTIVE.includes(r.status) : !ACTIVE.includes(r.status))).length;

  return (
    <div>
      <PageHeader title="Runs" subtitle="Tickets handed to the agent. Updates every 15 seconds." />
      {!vmReachable && <div className="mb-4"><VmBanner fix={VM_FIX_COMMAND} /></div>}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border bg-card p-0.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm transition-colors",
                tab === t.id ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label} <span className="ml-1 text-xs opacity-60">{runs ? count(t.id) : ""}</span>
            </button>
          ))}
        </div>
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search runs" className="h-9 pl-8" />
        </div>
      </div>

      {error && <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
      {!runs && !error && (
        <div className="grid gap-2">
          {[0, 1, 2].map((i) => <div key={i} className="h-[72px] animate-pulse rounded-xl border bg-card/60" />)}
        </div>
      )}
      {runs && shown.length === 0 && (
        <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
          {runs.length === 0 ? "No runs yet. Start one from New run." : "Nothing here."}
        </div>
      )}

      <ul className="grid gap-2">
        {shown.map((r) => (
          <li key={r.issue}>
            <Link
              href={`/runs/${r.issue}${r.service ? `?service=${r.service}` : ""}`}
              className="group flex items-center gap-4 rounded-xl border bg-card/80 px-4 py-3.5 shadow-xs transition-all hover:border-primary/30 hover:shadow-md"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{r.title}</div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <span className="font-mono">{r.issue}</span>
                  {r.repoId && <><span>·</span><span>{r.repoId.split("/")[1]}</span></>}
                  <span>·</span>
                  <span>{age(r.createdAt)} ago</span>
                  {r.prNumber && (
                    <>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1"><GitPullRequest className="size-3" />#{r.prNumber}</span>
                    </>
                  )}
                </div>
              </div>
              <StatusBadge status={r.status} />
              {/* A link inside the row link would be invalid HTML, so this opens Linear by hand. */}
              <span
                role="link"
                tabIndex={0}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  window.open(r.url, "_blank", "noopener,noreferrer");
                }}
                className="hidden cursor-pointer items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground sm:inline-flex"
              >
                Linear <ArrowUpRight className="size-3" />
              </span>
              <ChevronRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
