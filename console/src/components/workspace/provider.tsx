"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import type { Thread, WorkspaceRepo, WorkspaceStatus } from "@/lib/agent/types";
import { api, ApiError, errorText, LOCKED_EVENT } from "./lib/api";
import { readStored, store, useStored, useStoredGroup, useVisible } from "./lib/browser";
import { isBusy } from "./lib/format";
import { checkAbandoned, QUEUE, sendAgain, SENDING, sendQueued, type Sending } from "./lib/queue";

export type PanelTab = "changes" | "pr" | "review";
export type DialogName = "palette" | "review" | "help";

type Workspace = {
  status: WorkspaceStatus | null;
  /** Why the last refresh failed. Status 0 means that the server can't be reached. */
  down: ApiError | null;
  threads: Thread[] | null;
  repo: (id: string) => WorkspaceRepo | undefined;
  refresh: () => Promise<void>;
  upsert: (thread: Thread) => void;
  archive: (thread: Thread, archived: boolean) => void;
  stop: (id: string) => void;
  /** At most one waiting message per thread. It is sent when the turn ends, and survives a reload. */
  queued: Record<string, string>;
  sending: Record<string, Sending>;
  /** Sends the waiting message now, or with `again` the one that may not have arrived. */
  sendNow: (id: string, again?: boolean) => Promise<void>;
  seen: Record<string, string>;
  markSeen: (thread: Thread) => void;
  dialog: DialogName | null;
  setDialog: (d: DialogName | null) => void;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  panelTab: PanelTab;
  setPanelTab: (tab: PanelTab) => void;
};

const Ctx = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useWorkspace needs WorkspaceProvider");
  return ctx;
}

/** Answers can arrive out of order: a slow list must not undo what the live stream already said. */
const newer = (a: Thread, b: Thread | undefined) => (b && b.updatedAt > a.updatedAt ? b : a);

const NONE: Record<string, string> = {};
const SEEN_KEY = "agent-console:seen";

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<WorkspaceStatus | null>(null);
  const [down, setDown] = useState<ApiError | null>(null);
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const queued = useStoredGroup<string>(QUEUE);
  const sending = useStoredGroup<Sending>(SENDING);
  const [seen] = useStored(SEEN_KEY, NONE);
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const [panelOpen, setPanelOpen] = useStored("agent-console:panel-open", false);
  const [panelTab, setPanelTab] = useStored<PanelTab>("agent-console:panel-tab", "changes");

  const refresh = useCallback(async () => {
    const [s, t] = await Promise.allSettled([api<WorkspaceStatus>("/api/workspace"), api<{ threads: Thread[] }>("/api/threads")]);
    if (s.status === "fulfilled") setStatus(s.value);
    if (t.status === "fulfilled") {
      const fresh = t.value.threads;
      setThreads((list) => fresh.map((x) => newer(x, list?.find((o) => o.id === x.id))));
    }
    const failed = [s, t].find((r) => r.status === "rejected");
    setDown(failed ? ((failed as PromiseRejectedResult).reason as ApiError) : null);
  }, []);

  useEffect(() => {
    const onLocked = (e: Event) => setDown((e as CustomEvent<ApiError>).detail);
    window.addEventListener(LOCKED_EVENT, onLocked);
    return () => window.removeEventListener(LOCKED_EVENT, onLocked);
  }, []);

  // The contract has no live feed for the list, so it is polled: faster while an agent works.
  // A hidden tab has no stream either. It polls slowly while there is something to wait for, so its title can say
  // "Needs you" and a queued message still goes out.
  const active = threads?.some(isBusy) ?? false;
  const visible = useVisible();
  const poll = visible || active || Object.keys(queued).length > 0;
  useEffect(() => {
    if (!poll) return;
    refresh();
    const timer = setInterval(refresh, visible && active ? 3000 : 12_000);
    return () => clearInterval(timer);
  }, [poll, visible, active, refresh]);

  const upsert = useCallback((thread: Thread) => {
    setThreads((list) => {
      const rest = list ?? [];
      return rest.some((t) => t.id === thread.id) ? rest.map((t) => (t.id === thread.id ? newer(thread, t) : t)) : [thread, ...rest];
    });
  }, []);

  const markSeen = useCallback((t: Thread) => {
    const all = readStored(SEEN_KEY, NONE);
    if (all[t.id] !== t.updatedAt) store(SEEN_KEY, { ...all, [t.id]: t.updatedAt });
  }, []);

  const archive = useCallback(
    async (thread: Thread, archived: boolean) => {
      try {
        const res = await api<{ thread: Thread }>(`/api/threads/${thread.id}`, { archived }, "PATCH");
        upsert(res.thread);
        markSeen(res.thread);
        if (archived) toast(`Archived "${thread.title}"`, { action: { label: "Undo", onClick: () => archive(thread, false) } });
      } catch (e) {
        toast.error(errorText(e));
      }
    },
    [upsert, markSeen],
  );

  const stop = useCallback((id: string) => {
    api(`/api/threads/${id}/stop`, {}).catch((e) => toast.error(`Could not stop: ${errorText(e)}`));
  }, []);

  const sendNow = useCallback(
    async (id: string, again = false) => {
      const error = await (again ? sendAgain(id) : sendQueued(id, "person"));
      if (error) toast.error(`The queued message was not sent: ${error.message}`);
      refresh();
    },
    [refresh],
  );

  // Sends waiting messages. This lives here and not in the thread page, so it also works for threads in the background.
  // After a stop or an error the message is held until the user sends it.
  useEffect(() => {
    for (const t of threads ?? []) {
      if (!queued[t.id] || sending[t.id] || t.status !== "idle") continue;
      sendQueued(t.id, "turn end")
        .then((error) => {
          if (error) toast.error(`The queued message was not sent: ${error.message}`);
          refresh();
        })
        .catch(() => {}); // The status check failed, nothing was sent. The next refresh tries again.
    }
  }, [threads, queued, sending, refresh]);

  useEffect(() => {
    for (const [id, s] of Object.entries(sending)) if (!s.unsure) checkAbandoned(id);
  }, [sending]);

  const repo = useCallback((id: string) => status?.repos.find((r) => r.id === id), [status]);

  const value = useMemo<Workspace>(
    () => ({
      status, down, threads, repo, refresh, upsert, archive, stop, queued, sending, sendNow, seen, markSeen,
      dialog, setDialog, panelOpen, setPanelOpen, panelTab, setPanelTab,
    }),
    [status, down, threads, repo, refresh, upsert, archive, stop, queued, sending, sendNow, seen, markSeen, dialog, panelOpen, setPanelOpen, panelTab, setPanelTab],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
