export type LogLine = {
  /** ISO timestamp from journald's __REALTIME_TIMESTAMP. */
  ts: string;
  /** Cyrus level tag (INFO, WARN, ERROR, DEBUG), or null when the message has none. */
  level: string | null;
  /** systemd unit without the ".service" suffix. */
  unit: string;
  /** Message text with the Cyrus "<iso> [LEVEL] [Component]" prefix removed. */
  message: string;
  /** First Linear issue id (e.g. AGT-12) found in the message, or null. */
  issue: string | null;
  /** Cyrus component tag (e.g. EdgeWorker), or null. */
  component?: string | null;
};

// Order matters: specific prefixes first, generic token=/Bearer last.
const REDACTIONS: [RegExp, string][] = [
  [/sk-ant-[A-Za-z0-9_-]+/g, "sk-ant-REDACTED"],
  [/lin_oauth_[A-Za-z0-9_]+/g, "lin_oauth_0123456789abcdef0123456789abcdef"],
  [/lin_api_[A-Za-z0-9_]+/g, "lin_api_REDACTED"],
  [/ghp_[A-Za-z0-9_]+/g, "ghp_REDACTED"],
  [/github_pat_[A-Za-z0-9_]+/g, "github_pat_REDACTED"],
  [/token=[^&\s]+/g, "token=REDACTED"],
  [/Bearer\s+\S+/gi, "Bearer REDACTED"],
];

export function redact(s: string): string {
  return REDACTIONS.reduce((acc, [re, rep]) => acc.replace(re, rep), s);
}

const ISSUE_RE = /\b[A-Z][A-Z0-9]+-\d+\b/g;
// Uppercase-dash-number tokens that are never Linear issue ids.
const NOT_ISSUES = /^(UTF|UCS|SHA|MD|ISO|RFC|CVE|HTTP|TLS|SSL|AES|RSA|ECMA|IPV|GMT|UTC)-\d+$/;

export function issueIdOf(s: string): string | null {
  for (const m of s.matchAll(ISSUE_RE)) {
    if (!NOT_ISSUES.test(m[0])) return m[0];
  }
  return null;
}

// "2026-10-30T08:20:47.835Z [INFO ] [EdgeWorker] text"
const CYRUS_PREFIX = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+\[([A-Z]+)\s*\](?:\s+\[([^\]]+)\])?\s?/;

function microsToIso(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const d = new Date(Math.floor(n / 1000));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function parseJournalLine(line: string): LogLine | null {
  let obj: unknown;
  try {
    obj = JSON.parse(line);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const rec = obj as Record<string, unknown>;
  const raw = rec.MESSAGE;
  // journald emits non-UTF-8 messages as byte arrays.
  const text = typeof raw === "string" ? raw : Array.isArray(raw) ? Buffer.from(raw as number[]).toString("utf8") : null;
  if (text === null) return null;

  const m = CYRUS_PREFIX.exec(text);
  const message = m ? text.slice(m[0].length) : text;
  const unit = typeof rec._SYSTEMD_UNIT === "string" ? rec._SYSTEMD_UNIT.replace(/\.service$/, "") : "";

  return {
    ts: microsToIso(rec.__REALTIME_TIMESTAMP) ?? new Date(0).toISOString(),
    level: m ? m[1].trim() : null,
    unit,
    message,
    issue: issueIdOf(message),
    component: m?.[2]?.trim() || null,
  };
}
