"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Bot, ChevronRight, GitPullRequest, MessageCircleQuestion, Send, TriangleAlert, Wrench } from "lucide-react";
import { useParams, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { VmBanner } from "@/components/vm-banner";
import type { Chat, ChatMessage } from "@/lib/chat";
import type { LogLine } from "@/lib/log";
import type { Run } from "@/lib/runs";
import { cn } from "@/lib/utils";

type RunRow = Run & { service: string | null };
type StreamState = "connecting" | "live" | "ended" | "unreachable";

// The log panel is always dark, so these are tuned for a dark background.
const LEVEL_CLASS: Record<string, string> = {
  ERROR: "text-red-400",
  WARN: "text-amber-300",
  DEBUG: "text-zinc-500",
};
const STREAM_LABEL: Record<StreamState, string> = {
  connecting: "Connecting",
  live: "Live",
  ended: "Ended",
  unreachable: "Server unreachable",
};
const MAX_LINES = 2000;

function RunView() {
  const { issue } = useParams<{ issue: string }>();
  const search = useSearchParams();
  const [run, setRun] = useState<RunRow | null>(null);
  const service = search.get("service") ?? run?.service ?? null;

  const [lines, setLines] = useState<LogLine[]>([]);
  const [stream, setStream] = useState<StreamState>("connecting");
  const [fix, setFix] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const replyRef = useRef<HTMLTextAreaElement>(null);
  const [chat, setChat] = useState<(Chat & { sessionId: string | null }) | null>(null);
  const chatRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const load = () =>
      fetch("/api/runs")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setRun(d.runs.find((r: RunRow) => r.issue === issue) ?? null))
        .catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [issue]);

  const loadChat = useRef(() => {});
  useEffect(() => {
    loadChat.current = () =>
      fetch(`/api/runs/${issue}/chat`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setChat(d))
        .catch(() => {});
    loadChat.current();
    const t = setInterval(() => loadChat.current(), 4_000);
    return () => clearInterval(t);
  }, [issue]);

  const chatCount = chat?.messages.length ?? 0;
  useEffect(() => {
    if (chatRef.current) chatRef.current.scrollTop = chatRef.current.scrollHeight;
  }, [chatCount]);

  useEffect(() => {
    if (!service) return;
    setLines([]);
    setStream("connecting");
    const es = new EventSource(`/api/runs/${issue}/log?service=${service}`);
    es.onopen = () => setStream("live");
    es.onmessage = (m) => {
      const ev = JSON.parse(m.data);
      if (ev.type === "line") setLines((prev) => [...prev, ev].slice(-MAX_LINES));
      else if (ev.type === "vm-unreachable") {
        setFix(ev.fix);
        setStream("unreachable");
        es.close();
      } else if (ev.type === "end") {
        setStream("ended");
        es.close();
      }
    };
    return () => es.close();
  }, [issue, service]);

  useEffect(() => {
    if (stick.current && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [lines]);

  useEffect(() => {
    if (chat?.question) replyRef.current?.focus();
  }, [chat?.question]);

  async function send(text = reply) {
    setSending(true);
    try {
      const res = await fetch(`/api/runs/${issue}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      if (text === reply) setReply("");
      toast.success(data.via === "agent" ? "Sent to the agent" : "Posted on the Linear ticket");
      loadChat.current();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const shown = filter ? lines.filter((l) => l.message.toLowerCase().includes(filter.toLowerCase())) : lines;

  return (
    <div className="grid gap-5">
      <Link href="/runs" className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Runs
      </Link>

      <header className="rounded-2xl border bg-card/80 p-5 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-sm text-muted-foreground">{issue}</span>
          {run && <StatusBadge status={run.status} />}
          <span className="ml-auto flex gap-2">
            {run && (
              <a
                className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs hover:bg-accent"
                href={run.url}
                target="_blank"
                rel="noreferrer"
              >
                Open in Linear <ArrowUpRight className="size-3" />
              </a>
            )}
            {run?.prUrl && (
              <a
                className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs hover:bg-accent"
                href={run.prUrl}
                target="_blank"
                rel="noreferrer"
              >
                <GitPullRequest className="size-3" /> PR #{run.prNumber}
              </a>
            )}
          </span>
        </div>
        <h1 className="mt-2 text-xl font-semibold tracking-tight">{run?.title ?? "Loading…"}</h1>
        {run?.repoId && <p className="mt-1 text-sm text-muted-foreground">{run.repoId.split("/")[1]}</p>}
      </header>

      <section className="overflow-hidden rounded-2xl border bg-card/80 shadow-xs">
        <div className="flex items-center gap-2 border-b px-4 py-2.5 text-sm font-medium">
          <Bot className="size-4 text-indigo-500" /> Conversation with the agent
        </div>
        <div ref={chatRef} className="grid max-h-[60vh] gap-3 overflow-y-auto p-4">
          {!chat && <p className="text-sm text-muted-foreground">Loading…</p>}
          {chat && chat.messages.length === 0 && (
            <p className="text-sm text-muted-foreground">The agent has not started on {issue} yet. It usually picks a ticket up within a minute.</p>
          )}
          {chat?.messages.map((m) => (
            <Message key={m.id} m={m} />
          ))}
        </div>

        {chat?.question && (
          <div className="flex flex-wrap items-center gap-2 border-t border-amber-500/30 bg-amber-500/10 px-4 py-3">
            <MessageCircleQuestion className="size-4 shrink-0 text-amber-500" />
            <span className="mr-auto text-sm font-medium">The agent is waiting for your answer.</span>
            {chat.question.options.map((o) => (
              <Button key={o} size="sm" variant={/^approve/i.test(o) ? "default" : "outline"} disabled={sending} onClick={() => send(o)}>
                {o}
              </Button>
            ))}
          </div>
        )}

        <div className="border-t p-4">
          <Textarea
            ref={replyRef}
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && reply.trim() && !sending) send();
            }}
            rows={2}
            placeholder={chat?.question ? "Or type your own answer, e.g. what to change…" : "Message the agent: ask a question or tell it what to change."}
            className="resize-none border-0 bg-transparent p-1 shadow-none focus-visible:ring-0"
          />
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xs text-muted-foreground">⌘ Enter to send</span>
            <Button onClick={() => send()} disabled={sending || !reply.trim()} size="sm">
              {sending ? (
                "Sending…"
              ) : (
                <>
                  Send <Send className="size-3.5" />
                </>
              )}
            </Button>
          </div>
        </div>
      </section>

      {fix && <VmBanner fix={fix} />}
      {!service && <p className="text-sm text-muted-foreground">Looking up which agent runs this issue…</p>}

      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronRight className="size-4 transition-transform group-open:rotate-90" /> Technical log (for developers)
        </summary>
        <section className="mt-3 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-lg">
          <div className="flex items-center gap-3 border-b border-zinc-800 px-4 py-2.5">
            <span className="flex items-center gap-1.5 text-xs text-zinc-400">
              <span className={cn("size-2 rounded-full", stream === "live" ? "bg-emerald-400" : stream === "connecting" ? "bg-amber-400" : "bg-zinc-600")} />
              {STREAM_LABEL[stream]} · {shown.length} lines
            </span>
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter"
              className="ml-auto h-7 max-w-48 border-zinc-800 bg-zinc-900 text-xs text-zinc-200 placeholder:text-zinc-500"
            />
          </div>
          <div
            ref={logRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            }}
            className="h-[50vh] overflow-y-auto p-4 font-mono text-xs leading-5 text-zinc-200"
          >
            {shown.length === 0 && <p className="text-zinc-500">Waiting for the agent to start on {issue}…</p>}
            {shown.map((l, i) => (
              <div key={i} className={cn("break-words whitespace-pre-wrap", l.level && LEVEL_CLASS[l.level])}>
                <span className="text-zinc-500 select-none">{l.ts.slice(11, 19)} </span>
                {l.component && <span className="text-indigo-300/70">[{l.component}] </span>}
                {l.message}
              </div>
            ))}
          </div>
        </section>
      </details>
    </div>
  );
}

function Message({ m }: { m: ChatMessage }) {
  const time = new Date(m.at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (m.kind === "steps") {
    return (
      <details className="ml-9 text-xs text-muted-foreground">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 hover:text-foreground">
          <Wrench className="size-3" /> Worked through {m.steps.length} step
          {m.steps.length === 1 ? "" : "s"}
        </summary>
        <ul className="mt-1 grid gap-0.5 pl-5 font-mono">
          {m.steps.map((s, i) => (
            <li key={i} className="truncate">
              {s}
            </li>
          ))}
        </ul>
      </details>
    );
  }
  if (m.kind === "you") {
    return (
      <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-3.5 py-2 text-sm text-primary-foreground">
        <p className="whitespace-pre-wrap break-words">{m.text}</p>
        <p className="mt-1 text-[10px] opacity-70">
          {m.author ?? "You"} · {time}
        </p>
      </div>
    );
  }
  return (
    <div className="flex max-w-[90%] gap-2">
      <span
        className={cn(
          "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full",
          m.kind === "error" ? "bg-red-500/15 text-red-500" : "bg-indigo-500/15 text-indigo-500",
        )}
      >
        {m.kind === "error" ? <TriangleAlert className="size-3.5" /> : <Bot className="size-3.5" />}
      </span>
      <div
        className={cn(
          "rounded-2xl rounded-tl-sm border px-3.5 py-2 text-sm",
          m.kind === "question" && "border-amber-500/40 bg-amber-500/5",
          m.kind === "error" && "border-red-500/40 bg-red-500/5",
        )}
      >
        <p className="whitespace-pre-wrap break-words">{m.text}</p>
        <p className="mt-1 text-[10px] text-muted-foreground">Agent · {time}</p>
      </div>
    </div>
  );
}

export default function RunPage() {
  return (
    <Suspense>
      <RunView />
    </Suspense>
  );
}
