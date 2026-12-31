import { redact } from "./redact";

export type Level = "DEBUG" | "INFO" | "WARN" | "ERROR";

export interface LogLine {
  id: string;
  ts: number;
  level: Level;
  component: string | null;
  session: string | null;
  issue: string | null;
  repo: string | null;
  event: string | null;
  attrs: Record<string, unknown> | null;
  message: string;
}

// Cyrus Logger.formatPrefix: `${iso} [${LEVEL.padEnd(5)}] [${component}] {k=v, …}`
const PREFIX =
  /^(\d{4}-\d\d-\d\dT[\d:.]+Z) \[(DEBUG|INFO|WARN|ERROR)\s*\] \[([^\]]+)\](?: \{((?:session|platform|issue|repo)=[^}]*)\})? ?([\s\S]*)$/;
const EVENT = /^\[event:([\w.:-]+)\](?: ([\s\S]*))?$/;

function priorityLevel(priority: unknown): Level {
  const p = Number(priority);
  if (p <= 3) return "ERROR";
  if (p === 4) return "WARN";
  if (p === 7) return "DEBUG";
  return "INFO";
}

function decodeMessage(m: unknown): string | null {
  if (typeof m === "string") return m;
  if (Array.isArray(m)) return new TextDecoder().decode(Uint8Array.from(m as number[]));
  return null;
}

function parseContext(ctx: string | undefined) {
  const out: Record<string, string> = {};
  for (const part of ctx?.split(", ") ?? []) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

export function parseJournalLine(line: string): LogLine | null {
  let rec: Record<string, unknown>;
  try {
    rec = JSON.parse(line);
  } catch {
    return null;
  }
  const raw = decodeMessage(rec?.MESSAGE);
  if (raw === null) return null;
  const text = redact(raw);

  const id = String(rec.__CURSOR ?? `${rec.__REALTIME_TIMESTAMP}:${text.slice(0, 40)}`);
  const journalTs = rec.__REALTIME_TIMESTAMP
    ? Math.floor(Number(rec.__REALTIME_TIMESTAMP) / 1000)
    : Date.now();

  const m = PREFIX.exec(text);
  if (!m) {
    return {
      id,
      ts: journalTs,
      level: priorityLevel(rec.PRIORITY),
      component: null,
      session: null,
      issue: null,
      repo: null,
      event: null,
      attrs: null,
      message: text,
    };
  }

  const [, iso, level, component, ctxText, rest] = m;
  const ctx = parseContext(ctxText);
  let event: string | null = null;
  let attrs: Record<string, unknown> | null = null;
  let message = rest;
  const e = EVENT.exec(rest);
  if (e) {
    event = e[1];
    message = e[1];
    try {
      attrs = e[2] ? JSON.parse(e[2]) : null;
    } catch {
      attrs = null;
    }
  }

  return {
    id,
    ts: Date.parse(iso) || journalTs,
    level: level as Level,
    component,
    session: ctx.session ?? null,
    issue: ctx.issue ?? null,
    repo: ctx.repo ?? null,
    event,
    attrs,
    message,
  };
}
