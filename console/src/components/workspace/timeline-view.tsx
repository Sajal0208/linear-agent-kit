"use client";

import { memo, useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUpRight, Brain, ChevronRight, CirclePause, FileDiff, GitPullRequest, LoaderCircle, ScanSearch } from "lucide-react";
import type { RepoDiff, Thread } from "@/lib/agent/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Activity, Thought } from "./activity";
import { ApprovalCard } from "./approval-card";
import { duration, usd } from "./lib/format";
import type { LiveBlock } from "./lib/stream";
import type { Item, Turn } from "./lib/timeline";
import { Markdown } from "./markdown";
import { Notice } from "./notices";
import { CopyButton } from "./primitives";
import { useWorkspace } from "./provider";

const PAGE = 20;

export function Timeline({ thread, turns, live, pending, diff }: {
  thread: Thread;
  turns: Turn[];
  live: LiveBlock[];
  /** A message that is on its way to the server. */
  pending: string | null;
  diff: RepoDiff[] | null;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const before = useRef<number | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [shown, setShown] = useState(PAGE);

  const measure = () => {
    const el = scroller.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    stick.current = near;
    setAtBottom(near);
  };

  const toBottom = () => {
    const el = scroller.current;
    if (!el) return;
    stick.current = true;
    setAtBottom(true);
    el.scrollTop = el.scrollHeight;
  };

  // Follow new text only while the reader is at the bottom.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !content.current) return;
    const watch = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
      else measure();
    });
    watch.observe(content.current);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // Your own message always scrolls into view.
  useLayoutEffect(() => {
    if (pending) toBottom();
  }, [pending]);

  // Earlier turns are added above, so keep the reader on the same line.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && before.current !== null) el.scrollTop += el.scrollHeight - before.current;
    before.current = null;
  }, [shown]);

  const busy = thread.status === "running" || thread.status === "waiting";
  const lastItem = turns.at(-1)?.items.at(-1);
  const endedInError = lastItem?.kind === "end" && lastItem.event.reason === "error";
  const visible = turns.slice(-shown);
  const hidden = turns.length - visible.length;

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        onScroll={measure}
        // Opening something at the bottom should not push it out of view.
        onClickCapture={(e) => {
          if ((e.target as HTMLElement).closest("[aria-expanded], summary")) stick.current = false;
        }}
        className="h-full overflow-y-auto [scrollbar-gutter:stable_both-edges]"
      >
        <div ref={content} className="mx-auto grid grid-cols-1 max-w-[calc(var(--chat-width)+2rem)] gap-6 px-4 pt-4 pb-8">
          {hidden > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="justify-self-center text-muted-foreground"
              onClick={() => {
                before.current = scroller.current?.scrollHeight ?? null;
                stick.current = false;
                setShown(shown + PAGE);
              }}
            >
              Show {Math.min(PAGE, hidden)} earlier {hidden === 1 ? "turn" : "turns"}
            </Button>
          )}
          {visible.map((turn, i) => (
            <TurnView key={turn.key} turn={turn} threadId={thread.id} last={i === visible.length - 1} busy={busy && i === visible.length - 1} />
          ))}
          {pending && <UserMessage text={pending} faded />}
          {(live.length > 0 || busy || thread.status === "preparing") && <Live thread={thread} live={live} turn={turns.at(-1)} />}
          {thread.status === "error" && thread.error && !endedInError && <Notice tone="bad">{thread.error}</Notice>}
          {!busy && diff && <ChangedFiles diff={diff} />}
        </div>
      </div>
      {!atBottom && (
        <Button
          size="sm"
          variant="outline"
          onClick={toBottom}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-popover shadow-md hover:bg-muted dark:bg-popover dark:hover:bg-muted pointer-coarse:h-9"
        >
          <ArrowDown aria-hidden /> Latest
        </Button>
      )}
    </div>
  );
}

const TurnView = memo(function TurnView({ turn, threadId, last, busy }: { turn: Turn; threadId: string; last: boolean; busy: boolean }) {
  const reply = turn.items.flatMap((i) => (i.kind === "assistant" ? [i.event.text] : [])).at(-1);
  return (
    <div className={cn("grid grid-cols-1 gap-3", !last && "turn")}>
      {turn.items.map((item, i) => {
        switch (item.kind) {
          case "user":
            return <UserMessage key={item.key} text={item.event.text} />;
          case "assistant":
            return <Markdown key={item.key} text={item.event.text} />;
          case "activity":
            return <Activity key={item.key} item={item} working={busy && i === turn.items.length - 1} />;
          case "approval":
            return <ApprovalCard key={item.key} threadId={threadId} item={item} open={busy} />;
          case "pr":
            return <PrLine key={item.key} item={item} />;
          case "review":
            return <ReviewLine key={item.key} item={item} />;
          case "end":
            return <TurnEnd key={item.key} item={item} reply={reply} />;
        }
      })}
    </div>
  );
});

function UserMessage({ text, faded }: { text: string; faded?: boolean }) {
  const long = text.length > 900 || text.split("\n").length > 10;
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("group/user flex flex-col items-end", faded && "opacity-60")}>
      <div className="max-w-[85%] rounded-2xl bg-secondary px-3.5 py-2.5 text-secondary-foreground">
        <p className={cn("leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap", long && !open && "line-clamp-6")}>{text}</p>
        {long && (
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-1 rounded text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            {open ? "Show less" : "Show all"}
          </button>
        )}
      </div>
    </div>
  );
}

function Live({ thread, live, turn }: { thread: Thread; live: LiveBlock[]; turn: Turn | undefined }) {
  const reply = live.filter((b) => b.channel === "assistant");
  const thinking = live.filter((b) => b.channel === "thinking").map((b) => b.text).join("\n\n");
  const started = turn?.items[0]?.kind === "user" ? turn.items[0].event.at : thread.updatedAt;
  return (
    <div className="grid grid-cols-1 gap-3">
      {thinking && <LiveThinking text={thinking} />}
      {reply.map((b) => <LiveReply key={b.id} text={b.text} />)}
      {thread.status === "preparing" && (
        <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <LoaderCircle aria-hidden className="size-3.5 animate-spin text-primary" /> Making a private copy of the code
        </p>
      )}
      {thread.status === "running" && <Elapsed since={started} />}
    </div>
  );
}

function LiveReply({ text }: { text: string }) {
  // Markdown is parsed again for every piece of a reply. React may skip versions that are already out of date.
  return <Markdown text={useDeferredValue(text)} />;
}

function LiveThinking({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-mx-1.5 flex min-h-7 items-center gap-2 rounded-md px-1.5 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <Brain aria-hidden className="status-pulse size-3.5 text-primary" /> Thinking
        <ChevronRight aria-hidden className={cn("size-3.5 transition-transform", open && "rotate-90")} />
      </button>
      {open && <Thought text={text} />}
    </div>
  );
}

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const ms = now - Date.parse(since);
  return (
    <p className="flex items-center gap-2 text-[13px] text-muted-foreground tabular-nums">
      <span aria-hidden className="status-pulse size-1.5 rounded-full bg-primary" /> Working{ms >= 1000 && ` for ${duration(ms)}`}
    </p>
  );
}

function TurnEnd({ item: { event: e }, reply }: { item: Extract<Item, { kind: "end" }>; reply: string | undefined }) {
  return (
    <div className="grid gap-2">
      {e.reason === "error" && <Notice tone="bad">{e.message ?? "The turn failed. Send a message to try again."}</Notice>}
      {e.reason === "budget" && (
        <Notice>
          The spend cap stopped this turn. Raise <code className="font-mono text-xs">AGENT_BUDGET_USD</code>, restart the server, and send a message to go on.
        </Notice>
      )}
      {e.reason === "stopped" && (
        <p className="flex items-center gap-2 text-[13px] text-muted-foreground"><CirclePause aria-hidden className="size-3.5" /> {e.message ?? "Stopped. Send a message to go on."}</p>
      )}
      <div className="flex h-6 items-center gap-3 text-xs text-muted-foreground tabular-nums">
        {e.ms > 0 && <span>Worked for {duration(e.ms)}</span>}
        {e.ms > 0 && <span>{usd(e.costUsd)}</span>}
        {reply && <CopyButton text={reply} label="Copy reply" className="-ml-1" />}
      </div>
    </div>
  );
}

const cardClass = "flex items-center gap-2.5 rounded-xl border bg-card px-3.5 py-2.5 text-[13px]";

function PrLine({ item: { event: e } }: { item: Extract<Item, { kind: "pr" }> }) {
  const { repo } = useWorkspace();
  return (
    <div className={cardClass}>
      <GitPullRequest aria-hidden className="size-4 shrink-0 text-success" />
      <span className="min-w-0 flex-1 truncate">{e.draft ? "Draft pull request" : "Pull request"} #{e.number} opened in {repo(e.repoId)?.label ?? e.repoId}</span>
      <a href={e.url} target="_blank" rel="noopener noreferrer" className={linkClass}>Open <ArrowUpRight aria-hidden className="size-3.5" /></a>
    </div>
  );
}

function ReviewLine({ item: { draft } }: { item: Extract<Item, { kind: "review" }> }) {
  const { setPanelOpen, setPanelTab } = useWorkspace();
  const n = draft.findings.length;
  return (
    <div className={cardClass}>
      <ScanSearch aria-hidden className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">{draft.postedUrl ? "Review posted" : n === 0 ? "Review ready, nothing found" : `Review ready, ${n} finding${n === 1 ? "" : "s"}`}</span>
      <button type="button" onClick={() => { setPanelTab("review"); setPanelOpen(true); }} className={linkClass}>{draft.postedUrl ? "Open" : "Check and post"}</button>
    </div>
  );
}

function ChangedFiles({ diff }: { diff: RepoDiff[] }) {
  const { setPanelOpen, setPanelTab } = useWorkspace();
  const files = diff.flatMap((d) => d.files);
  if (files.length === 0) return null;
  return (
    <div className={cardClass}>
      <FileDiff aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span>{files.length} changed file{files.length === 1 ? "" : "s"}</span>
      <span className="flex-1"><DiffCount files={files} /></span>
      <button type="button" onClick={() => { setPanelTab("changes"); setPanelOpen(true); }} className={linkClass}>Open changes</button>
    </div>
  );
}

const linkClass = "inline-flex shrink-0 items-center gap-0.5 rounded font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring";

export function DiffCount({ files }: { files: { additions: number; deletions: number }[] }) {
  const add = files.reduce((n, f) => n + f.additions, 0);
  const del = files.reduce((n, f) => n + f.deletions, 0);
  return (
    <span className="inline-flex gap-1.5 text-xs tabular-nums">
      <span className="text-success" aria-label={`${add} lines added`}>+{add}</span>
      <span className="text-destructive" aria-label={`${del} lines removed`}>−{del}</span>
    </span>
  );
}
