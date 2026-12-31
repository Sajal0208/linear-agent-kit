"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowUpRight, GitPullRequest } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { age } from "@/lib/age";
import type { BotPr } from "@/lib/gh";
import { useRegistry } from "@/lib/use-registry";

const key = (p: BotPr) => `${p.repoId}#${p.number}`;

export default function PrsPage() {
  const [prs, setPrs] = useState<BotPr[] | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [merging, setMerging] = useState<string | null>(null);
  const canMerge = useRegistry()?.canMerge ?? false;

  const load = useCallback(() => {
    fetch("/api/prs").then((r) => r.json()).then(setPrs).catch((e) => toast.error(e.message));
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  async function merge(p: BotPr) {
    setMerging(key(p));
    setArmed(null);
    try {
      const res = await fetch("/api/prs/merge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repoId: p.repoId, number: p.number }),
      });
      const data = await res.json();
      if (data.ok) toast.success(`Merged ${key(p)}`);
      else toast.error(`Merge failed: ${data.output}`, { description: p.url, duration: 15_000 });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setMerging(null);
      load();
    }
  }

  return (
    <div>
      <PageHeader
        title="Pull requests"
        subtitle={canMerge ? "Open PRs from the agent." : "Open PRs from the agent. An engineer reviews and merges them."}
      />
      {!prs && (
        <div className="grid gap-2">
          {[0, 1].map((i) => <div key={i} className="h-[72px] animate-pulse rounded-xl border bg-card/60" />)}
        </div>
      )}
      {prs?.length === 0 && (
        <div className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">No open PRs from the agent.</div>
      )}
      <ul className="grid gap-2">
        {prs?.map((p) => (
          <li key={key(p)} className="flex items-center gap-4 rounded-xl border bg-card/80 px-4 py-3.5 shadow-xs">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet-500/10 text-violet-600 dark:text-violet-300">
              <GitPullRequest className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <a className="block truncate font-medium hover:underline" href={p.url} target="_blank" rel="noreferrer">
                {p.title}
              </a>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span>{p.repoId.split("/")[1]} #{p.number}</span>
                <span>·</span>
                <span>into <code className="font-mono">{p.baseRefName}</code></span>
                <span>·</span>
                <span>{age(p.createdAt)} ago</span>
                {p.reviewDecision && <><span>·</span><span>{p.reviewDecision.toLowerCase().replace(/_/g, " ")}</span></>}
                {p.mergeable === "CONFLICTING" && <><span>·</span><span className="text-red-500">conflicts</span></>}
              </div>
            </div>
            {canMerge ? (
              armed === key(p) ? (
                <span className="inline-flex gap-1">
                  <Button size="sm" variant="destructive" onClick={() => merge(p)}>Confirm merge</Button>
                  <Button size="sm" variant="ghost" onClick={() => setArmed(null)}>Cancel</Button>
                </span>
              ) : (
                <Button size="sm" variant="outline" disabled={merging !== null} onClick={() => setArmed(key(p))}>
                  {merging === key(p) ? "Merging…" : "Merge"}
                </Button>
              )
            ) : (
              <a className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" href={p.url} target="_blank" rel="noreferrer">
                GitHub <ArrowUpRight className="size-3" />
              </a>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
