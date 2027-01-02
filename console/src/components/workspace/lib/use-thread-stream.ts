"use client";

import { useEffect, useReducer, useState } from "react";
import type { StreamMessage, Thread, ThreadEvent } from "@/lib/agent/types";
import { api, ApiError, errorText, isLocked } from "./api";
import { backoffMs, initialStream, streamReducer } from "./stream";

export type Connection = { state: "loading" | "open" | "reconnecting" } | { state: "failed"; message: string };

/**
 * Loads a thread, then follows it live. After a drop it goes on from the last saved event.
 * A hidden tab lets go of its stream: browsers allow about six connections per host, over all tabs together.
 */
export function useThreadStream(id: string) {
  const [stream, dispatch] = useReducer(streamReducer, initialStream);
  const [connection, setConnection] = useState<Connection>({ state: "loading" });

  useEffect(() => {
    let closed = false;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let lastSeq = 0;
    let loading = false;
    let loaded = false;
    let pending: StreamMessage[] = [];

    const flush = () => {
      clearTimeout(flushTimer);
      flushTimer = undefined;
      if (pending.length) dispatch({ type: "messages", messages: pending });
      pending = [];
    };

    const again = (run: () => void) => {
      setConnection({ state: "reconnecting" });
      retry = setTimeout(run, backoffMs(attempt++));
    };

    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const data = await api<{ thread: Thread; events: ThreadEvent[] }>(`/api/threads/${id}`);
        if (closed) return;
        dispatch({ type: "loaded", ...data });
        lastSeq = data.events.at(-1)?.seq ?? 0;
        loaded = true;
        setConnection({ state: "open" });
        connect();
      } catch (e) {
        if (closed) return;
        // A wrong id will not get better. Anything else may be the server restarting, or a browser to unlock.
        if (!isLocked(e) && e instanceof ApiError && e.status >= 400 && e.status < 500) setConnection({ state: "failed", message: errorText(e) });
        else again(load);
      } finally {
        loading = false;
      }
    };

    const connect = () => {
      if (source || document.hidden) return;
      const es = new EventSource(`/api/threads/${id}/events?after=${lastSeq}`);
      source = es;
      let openedAt = 0;
      es.onopen = () => {
        openedAt = Date.now();
        dispatch({ type: "reconnected" });
        setConnection({ state: "open" });
      };
      es.onmessage = (m) => {
        let message: StreamMessage;
        try {
          message = JSON.parse(m.data);
        } catch {
          return;
        }
        if (message.kind === "event") lastSeq = Math.max(lastSeq, message.event.seq);
        pending.push(message);
        // One render per frame or so, however fast the text comes in.
        flushTimer ??= setTimeout(flush, 32);
      };
      es.onerror = () => {
        // The browser would retry on its own, but without backoff and with an old `after`.
        es.close();
        source = null;
        if (closed) return;
        flush();
        if (openedAt && Date.now() - openedAt > 5000) attempt = 0;
        // EventSource hides the status. This call tells a locked browser from a server that is down.
        api("/api/workspace").catch(() => {});
        again(connect);
      };
    };

    const onVisibility = () => {
      if (!loaded) return;
      clearTimeout(retry);
      if (document.hidden) {
        source?.close();
        source = null;
        flush();
      } else {
        attempt = 0;
        connect();
      }
    };

    load();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      source?.close();
      clearTimeout(retry);
      clearTimeout(flushTimer);
    };
  }, [id]);

  return { stream, dispatch, connection };
}
