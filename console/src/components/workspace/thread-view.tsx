"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Clock, PanelRight, X } from "lucide-react";
import { toast } from "sonner";
import type { FileDiff, RepoDiff, Thread } from "@/lib/agent/types";
import { Button } from "@/components/ui/button";
import { Composer, type Options } from "./composer";
import { api, errorText } from "./lib/api";
import { draftKey, isComposing, useMedia, useStored } from "./lib/browser";
import { isBusy, statusView } from "./lib/format";
import { enqueue, forget, sendTyped, toDraft, unqueue } from "./lib/queue";
import { buildTurns, latestReview, type Turn } from "./lib/timeline";
import { useThreadStream } from "./lib/use-thread-stream";
import { canRun, Notice, SetupNotice } from "./notices";
import { IconButton, RepoTile, ResizeHandle, Sheet } from "./primitives";
import { useWorkspace } from "./provider";
import { RightPanel } from "./right-panel";
import { SidebarOpener } from "./sidebar-opener";
import { Status } from "./status";
import { DiffCount, Timeline } from "./timeline-view";

const PANEL = { min: 340, max: 900, initial: 480 };

export function ThreadView({ id }: { id: string }) {
  const { status, down, threads, upsert, markSeen, stop, queued, sending, sendNow, panelOpen, setPanelOpen } = useWorkspace();
  const { stream, dispatch, connection } = useThreadStream(id);
  const [text, setText] = useStored(draftKey(id), "");
  const [pending, setPending] = useState<{ text: string; afterSeq: number } | null>(null);
  const [panelWidth, setPanelWidth] = useStored("agent-console:panel-width", PANEL.initial);
  const docked = useMedia("(min-width: 1180px)");

  // The stream is the faster source, but after a dropped connection the polled list can be newer.
  const listed = threads?.find((t) => t.id === id);
  const thread = stream.thread && listed && listed.updatedAt > stream.thread.updatedAt ? listed : (stream.thread ?? listed);

  const streamed = stream.thread;
  useEffect(() => {
    if (streamed) upsert(streamed);
  }, [streamed, upsert]);
  useEffect(() => {
    if (thread) markSeen(thread);
  }, [thread, markSeen]);
  useEffect(() => {
    if (!thread) return;
    document.title = `${thread.status === "waiting" ? "Needs you: " : ""}${thread.title} | Agent Console`;
    return () => void (document.title = "Agent Console");
  }, [thread]);

  const previous = useRef<Turn[]>([]);
  const turns = useMemo(() => {
    previous.current = buildTurns(stream.events, previous.current);
    return previous.current;
  }, [stream.events]);
  const review = useMemo(() => latestReview(stream.events), [stream.events]);

  const reply = useMemo(() => lastReply(turns), [turns]);
  const closePanel = useCallback(() => setPanelOpen(false), [setPanelOpen]);
  const { diff, diffError, loadDiff } = useDiff(id, thread, stream.events.length > 0);

  // The real message has arrived.
  const shownPending = pending && !stream.events.some((e) => e.type === "user" && e.seq > pending.afterSeq) ? pending.text : null;

  const busy = (thread ? isBusy(thread) : false) || shownPending !== null;
  const waitingText = queued[id];
  const unsure = sending[id]?.unsure ? sending[id] : null;
  // The server and this page share one clock, so a matching message since then means that it did arrive.
  const arrived = unsure !== null && stream.events.some((e) => e.type === "user" && e.at >= unsure.at && e.text === unsure.text);
  useEffect(() => {
    if (arrived) forget(id);
  }, [arrived, id]);

  async function send(message: string) {
    setPending({ text: message, afterSeq: stream.lastSeq });
    const { sent, error } = await sendTyped(id, message);
    if (!sent) setPending(null);
    if (error) toast.error(error.message);
  }

  function submit() {
    const message = text.trim();
    setText("");
    if (busy) enqueue(id, message);
    else send(message);
  }

  async function change(change: Partial<Options>) {
    if (!thread) return;
    dispatch({ type: "thread", thread: { ...thread, ...change } });
    try {
      const res = await api<{ thread: Thread }>(`/api/threads/${id}`, change, "PATCH");
      dispatch({ type: "thread", thread: res.thread });
    } catch (e) {
      dispatch({ type: "thread", thread });
      toast.error(errorText(e));
    }
  }

  if (!thread) {
    return (
      <div className="flex flex-1 flex-col">
        <header className="flex h-12 items-center px-3"><SidebarOpener /></header>
        <div className="grid flex-1 place-items-center p-6 text-center text-muted-foreground">
          {connection.state === "failed" ? (
            <div>
              <p className="text-foreground">{connection.message}</p>
              <Link href="/" className="mt-2 inline-block text-primary hover:underline">Start a new thread</Link>
            </div>
          ) : (
            <p role="status">{connection.state === "reconnecting" ? "The server is not answering. Trying again." : "Loading"}</p>
          )}
        </div>
      </div>
    );
  }

  const files = diff?.flatMap((d) => d.files) ?? [];
  const panel = (
    <RightPanel thread={thread} review={review} diff={diff} diffError={diffError} reloadDiff={loadDiff} onClose={closePanel} lastReply={reply} />
  );

  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-2 px-3 md:px-4">
          <SidebarOpener />
          <Title thread={thread} onRename={(title) => change({ title } as Partial<Options>)} />
          <Status view={statusView(thread.status) ?? { label: "Ready", tone: "quiet" }} className={thread.status === "idle" ? "sr-only" : ""} />
          <span className="flex-1" />
          <IconButton label={panelOpen ? "Hide changes" : "Show changes"} shortcut="panel" aria-label={`${panelOpen ? "Hide" : "Show"} changes${files.length ? `: +${total(files, "additions")} −${total(files, "deletions")}` : ""}`} aria-expanded={panelOpen} onClick={() => setPanelOpen(!panelOpen)} className="px-1.5">
            {files.length > 0 && <DiffCount files={files} />}
            <PanelRight />
          </IconButton>
        </header>

        <Timeline thread={thread} turns={turns} live={stream.live} pending={shownPending} diff={thread.kind === "chat" ? diff : null} />
        <Announcer thread={thread} />

        <div className="mx-auto grid w-full max-w-[calc(var(--chat-width)+2rem)] shrink-0 gap-2 px-4 pb-4">
          {connection.state === "reconnecting" && <Notice>Connection lost. Connecting again, nothing is lost.</Notice>}
          <SetupNotice dbTarget={thread.dbTarget} />
          {unsure && !arrived && (
            <div role="status" className="flex items-center gap-2 rounded-lg border bg-muted/50 py-1 pr-1 pl-3 text-[13px]">
              <Clock aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate"><span className="text-muted-foreground">May not have been sent:</span> {unsure.text}</span>
              <Button size="xs" variant="ghost" onClick={() => sendNow(id, true)}>Send again</Button>
              <Button size="xs" variant="ghost" onClick={() => { forget(id); toDraft(id, unsure.text); }}>Edit</Button>
              <IconButton label="Remove unsent message" tipSide="top" onClick={() => forget(id)} className="h-6 min-w-6"><X /></IconButton>
            </div>
          )}
          {waitingText && (
            <div className="flex items-center gap-2 rounded-lg border bg-muted/50 py-1 pr-1 pl-3 text-[13px]">
              <Clock aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate"><span className="text-muted-foreground">{busy ? "Next:" : "Not sent yet:"}</span> {waitingText}</span>
              {!busy && <Button size="xs" variant="ghost" onClick={() => sendNow(id)}>Send now</Button>}
              <Button size="xs" variant="ghost" onClick={() => { unqueue(id); toDraft(id, waitingText); }}>Edit</Button>
              <IconButton label="Remove queued message" tipSide="top" onClick={() => unqueue(id)} className="h-6 min-w-6"><X /></IconButton>
            </div>
          )}
          <Composer
            value={text}
            onChange={setText}
            onSubmit={submit}
            options={thread}
            onOptions={(next) => {
              change(next);
              if (busy) toast("This applies from your next message.");
            }}
            busy={busy}
            onStop={() => stop(id)}
            blocked={!canRun(status, down)}
            readOnly={thread.kind === "review"}
            autoFocus={docked}
            placeholder={busy ? "Write the next message" : thread.kind === "review" ? "Ask about this review" : "Ask for a change or a follow-up"}
          />
        </div>
      </div>

      {docked
        ? panelOpen && (
            <aside aria-label="Changes and pull request" className="relative shrink-0 border-l" style={{ width: panelWidth, maxWidth: "60vw" }}>
              <ResizeHandle label="Resize the panel" edge="left" width={panelWidth} {...PANEL} onResize={setPanelWidth} />
              {panel}
            </aside>
          )
        : (
            <Sheet open={panelOpen} onOpenChange={setPanelOpen} side="right" title="Changes and pull request">{panel}</Sheet>
          )}
    </>
  );
}

const total = (files: FileDiff[], key: "additions" | "deletions") => files.reduce((n, f) => n + f[key], 0);

const lastReply = (turns: Turn[]) => turns.flatMap((t) => t.items.flatMap((i) => (i.kind === "assistant" ? [i.event.text] : []))).at(-1) ?? "";

/** Loads the diff when the thread opens and each time the agent stops or waits. */
function useDiff(id: string, thread: Thread | undefined, ready: boolean) {
  const [diff, setDiff] = useState<RepoDiff[] | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);

  const loadDiff = useCallback(async () => {
    try {
      const res = await api<{ repos: RepoDiff[] }>(`/api/threads/${id}/diff`);
      setDiff(res.repos);
      setDiffError(null);
    } catch (e) {
      setDiffError(errorText(e));
    }
  }, [id]);

  const status = thread?.status;
  useEffect(() => {
    if (ready && status && status !== "preparing" && status !== "running") loadDiff();
  }, [ready, status, loadDiff]);

  return { diff, diffError, loadDiff };
}

function Title({ thread, onRename }: { thread: Thread; onRename: (title: string) => void }) {
  const { repo } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const labels = thread.repos.map((r) => repo(r.repoId)?.label ?? r.repoId);

  function save(value: string) {
    setEditing(false);
    const title = value.trim();
    if (title && title !== thread.title) onRename(title);
  }

  return (
    <div className="flex min-w-0 items-center gap-2 text-[13px]">
      {labels.length > 0 && (
        <span className="hidden shrink-0 items-center gap-1.5 text-muted-foreground sm:flex" title={labels.join(", ")}>
          <RepoTile label={labels[0]} /> {labels[0]}{labels.length > 1 && ` +${labels.length - 1}`} <span aria-hidden className="text-border dark:text-muted-foreground/50">/</span>
        </span>
      )}
      {editing ? (
        <input
          autoFocus
          defaultValue={thread.title}
          maxLength={120}
          aria-label="Thread title"
          onFocus={(e) => e.target.select()}
          onBlur={(e) => save(e.target.value)}
          onKeyDown={(e) => {
            if (isComposing(e)) return;
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setEditing(false);
          }}
          className="h-7 w-72 min-w-0 rounded-md border border-input bg-background px-1.5 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      ) : (
        <h1 className="min-w-0">
          <button type="button" title="Rename" onClick={() => setEditing(true)} className="block max-w-full truncate rounded-md px-1.5 py-1 font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
            {thread.title}
          </button>
        </h1>
      )}
    </div>
  );
}

/** Tells screen readers when the agent needs something or is done, and nothing in between. */
function Announcer({ thread }: { thread: Thread }) {
  const text = { waiting: "The agent needs your approval.", idle: "The agent is done.", error: "The agent hit an error.", interrupted: "The agent stopped.", running: "The agent is working.", preparing: "" }[thread.status];
  return <p role="status" className="sr-only">{text}</p>;
}
