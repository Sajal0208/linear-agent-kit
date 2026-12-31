"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { LogLine } from "@/lib/logParser";
import { redact } from "@/lib/redact";
import type { Snapshot } from "@/lib/types";
import { HealthSection, HistorySection, LogSection, NowSection, PrSection } from "./sections";

const MAX_LINES = 2000;

// Second layer: the server already redacts every line before it leaves the process.
const clean = (l: LogLine): LogLine => ({
  ...l,
  message: redact(l.message),
  attrs: l.attrs && JSON.parse(redact(JSON.stringify(l.attrs))),
});
const cleanSnap = (s: Snapshot): Snapshot => {
  for (const v of [...s.now, ...s.history]) v.lastLines = v.lastLines.map(clean);
  return s;
};

export function Dashboard() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const es = new EventSource("/api/stream");
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    es.addEventListener("snapshot", (e) => setSnap(cleanSnap(JSON.parse((e as MessageEvent).data))));
    es.addEventListener("backlog", (e) =>
      setLogs((JSON.parse((e as MessageEvent).data) as LogLine[]).map(clean)),
    );
    es.addEventListener("log", (e) => {
      const line = clean(JSON.parse((e as MessageEvent).data));
      setLogs((prev) => {
        if (prev.length && prev[prev.length - 1].id === line.id) return prev;
        const next = [...prev, line];
        return next.length > MAX_LINES ? next.slice(-MAX_LINES) : next;
      });
    });
    return () => es.close();
  }, []);

  const toggleTheme = () => {
    const dark = document.documentElement.classList.toggle("dark");
    try {
      localStorage.setItem("theme", dark ? "dark" : "light");
    } catch {}
  };

  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6">
      <header className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Cyrus agent</h1>
          <p className="text-muted-foreground text-sm">Read-only live view</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-sm">
            <span className={`size-2 rounded-full ${live ? "bg-emerald-500" : "bg-amber-500"}`} />
            {live ? "Live" : "Reconnecting…"}
          </span>
          <Button variant="outline" size="sm" onClick={toggleTheme} aria-label="Toggle theme">
            Theme
          </Button>
        </div>
      </header>

      {snap?.errors.length ? (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          {snap.errors.map((e) => (
            <div key={e}>{e}</div>
          ))}
        </div>
      ) : null}

      <NowSection sessions={snap?.now ?? null} at={snap?.at ?? 0} />
      <LogSection logs={logs} />
      <PrSection prs={snap?.prs ?? null} />
      <HistorySection history={snap?.history ?? null} perDay={snap?.perDay ?? []} />
      <HealthSection health={snap?.health ?? null} at={snap?.at ?? 0} />
    </main>
  );
}
