"use client";

import { useState } from "react";
import { ArrowUpRight, CircleAlert, CircleDot, Info } from "lucide-react";
import { toast } from "sonner";
import type { Finding, Thread } from "@/lib/agent/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api, errorText } from "./lib/api";
import { useStored } from "./lib/browser";
import { isBusy } from "./lib/format";
import type { SavedReview } from "./lib/timeline";
import { Markdown } from "./markdown";
import { Notice } from "./notices";

const SEVERITY = {
  high: { label: "High", icon: CircleAlert, className: "text-destructive" },
  medium: { label: "Medium", icon: CircleDot, className: "text-warning" },
  low: { label: "Low", icon: Info, className: "text-muted-foreground" },
};
const ORDER = ["high", "medium", "low"] as const;

export function ReviewPanel({ thread, review, onOpen }: { thread: Thread; review: SavedReview | null; onOpen: (path: string, line: number | null) => void }) {
  return (
    <div className="px-4 pt-1 pb-8">
      {thread.review && (
        <a href={thread.review.url} target="_blank" rel="noopener noreferrer" className="mb-4 flex items-start gap-1 rounded text-[13px] font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          <span className="min-w-0">{thread.review.title} <span className="font-normal text-muted-foreground">#{thread.review.number}</span></span>
          <ArrowUpRight aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        </a>
      )}
      {review ? (
        <Draft thread={thread} review={review} onOpen={onOpen} />
      ) : (
        <p className="pt-10 text-center text-[13px] text-muted-foreground">
          {isBusy(thread) ? "The agent is reading the pull request. Its findings show up here." : "No findings yet. Ask the agent to finish the review."}
        </p>
      )}
    </div>
  );
}

const NOTHING_SKIPPED: { of: string | null; skipped: number[] } = { of: null, skipped: [] };

function Draft({ thread, review, onOpen }: { thread: Thread; review: SavedReview; onOpen: (path: string, line: number | null) => void }) {
  // Saved, so a look at the code or a closed panel does not tick everything again. A newer draft starts fresh.
  const [saved, setSaved] = useStored(`agent-console:review:${thread.id}`, NOTHING_SKIPPED);
  // Not the seq: posting saves the same draft again under a new one.
  const of = [review.summary, ...review.findings.map((f) => f.title)].join("\n");
  const skipped = saved.of === of ? saved.skipped : NOTHING_SKIPPED.skipped;
  // Indexes into review.findings, which is what the server wants back.
  const picked = review.findings.map((_, i) => i).filter((i) => !skipped.includes(i));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const posted = review.postedUrl ?? url;
  const total = review.findings.length;

  const toggle = (i: number) =>
    setSaved({ of, skipped: skipped.includes(i) ? skipped.filter((n) => n !== i) : [...skipped, i] });

  async function post() {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ url: string; warning: string | null }>(`/api/threads/${thread.id}/review/post`, { findings: picked, seq: review.seq });
      setUrl(res.url);
      setWarning(res.warning);
      toast.success("Review posted");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="text-[13px]"><Markdown text={review.summary} /></div>

      {ORDER.map((severity) => {
        const found = review.findings.flatMap((f, i) => (f.severity === severity ? [{ f, i }] : []));
        if (!found.length) return null;
        const { label, icon: Icon, className } = SEVERITY[severity];
        return (
          <section key={severity}>
            <h2 className={cn("mb-1 flex items-center gap-1.5 text-[13px] font-semibold", className)}><Icon aria-hidden className="size-4" /> {label} <span className="font-normal text-muted-foreground">{found.length}</span></h2>
            <ul className="divide-y">
              {found.map(({ f, i }) => <FindingRow key={i} finding={f} checked={picked.includes(i)} locked={!!posted} onToggle={() => toggle(i)} onOpen={() => onOpen(f.path, f.line)} />)}
            </ul>
          </section>
        );
      })}

      {warning && <Notice>{warning}</Notice>}
      {posted ? (
        <a href={posted} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 justify-self-start rounded text-[13px] font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          Posted to GitHub <ArrowUpRight aria-hidden className="size-3.5" />
        </a>
      ) : (
        <div className="grid justify-items-start gap-2">
          <Button onClick={post} disabled={busy || isBusy(thread)} className="px-4 pointer-coarse:h-10">
            {busy ? "Posting" : total === 0 || picked.length === 0 ? "Post the summary" : `Post summary and ${picked.length} finding${picked.length === 1 ? "" : "s"}`}
          </Button>
          <p className="text-xs text-muted-foreground">Goes to GitHub as a comment. It never approves or blocks the pull request.</p>
          {isBusy(thread) && <p className="text-xs text-muted-foreground">Wait until the agent has finished its turn.</p>}
          {error && <p role="alert" className="text-[13px] [overflow-wrap:anywhere] text-destructive">{error}</p>}
        </div>
      )}
    </div>
  );
}

function FindingRow({ finding: f, checked, locked, onToggle, onOpen }: { finding: Finding; checked: boolean; locked: boolean; onToggle: () => void; onOpen: () => void }) {
  return (
    <li className={cn("grid grid-cols-[1rem_1fr] gap-x-2.5 py-3", !checked && "opacity-60")}>
      <input type="checkbox" checked={checked} disabled={locked} onChange={onToggle} aria-label={`Post: ${f.title}`} className="mt-0.5 size-4 accent-primary" />
      <div className="min-w-0">
        <h3 className="text-[13px] leading-5 font-medium">{f.title}</h3>
        <button type="button" onClick={onOpen} className="mt-0.5 block max-w-full truncate rounded font-mono text-xs text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          {f.path}{f.line !== null && `:${f.line}`}
        </button>
        <div className="mt-1.5 text-[13px] text-foreground/85"><Markdown text={f.body} /></div>
      </div>
    </li>
  );
}
