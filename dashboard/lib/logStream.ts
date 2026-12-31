import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { parseJournalLine, type LogLine } from "./logParser";

const MAX = 2000;

class LogStream {
  lines: LogLine[] = [];
  private subs = new Set<(l: LogLine) => void>();
  private child: ChildProcess | null = null;
  private seen = new Set<string>();

  start() {
    if (this.child) return;
    // JOURNAL_CMD lets local dev replay a fixture instead of the real journal.
    // --all: without it journald's JSON output nulls any field over 4 KB, dropping long lines.
    const cmd =
      process.env.JOURNAL_CMD ??
      `journalctl -u ${process.env.CYRUS_UNIT ?? "cyrus"} -o json --all -n 500 -f --no-pager`;
    const child = spawn("sh", ["-c", cmd], { stdio: ["ignore", "pipe", "pipe"] });
    this.child = child;
    createInterface({ input: child.stdout! }).on("line", (raw) => this.push(raw));
    child.stderr!.on("data", (d) => console.error(`[logStream] ${String(d).trim()}`));
    child.on("exit", (code) => {
      console.error(`[logStream] journal reader exited (${code}); restarting in 5s`);
      this.child = null;
      setTimeout(() => this.start(), 5000);
    });
  }

  private push(raw: string) {
    const line = parseJournalLine(raw);
    // a restarted reader replays its -n 500 backlog; skip what we already have
    if (!line || this.seen.has(line.id)) return;
    this.seen.add(line.id);
    this.lines.push(line);
    if (this.lines.length > MAX) {
      for (const old of this.lines.splice(0, this.lines.length - MAX)) this.seen.delete(old.id);
    }
    for (const fn of this.subs) fn(line);
  }

  subscribe(fn: (l: LogLine) => void) {
    this.start();
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }
}

const g = globalThis as { __logStream?: LogStream };
export const logStream: LogStream = (g.__logStream ??= new LogStream());
