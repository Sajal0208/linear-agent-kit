import { parseJournalLine, redact, type LogLine } from "./log";
import { sshOutput } from "./ssh";
import { isService } from "./stream";

const cache = new Map<string, { at: number; byIssue: Map<string, LogLine> }>();

/** Last log line per issue id for one service; empty when the VM is unreachable. */
export async function lastLogs(service: string): Promise<{ byIssue: Map<string, LogLine>; reachable: boolean }> {
  if (!isService(service)) throw new Error(`unknown service ${service}`);
  const hit = cache.get(service);
  if (hit && Date.now() - hit.at < 30_000) return { byIssue: hit.byIssue, reachable: true };
  try {
    const out = await sshOutput(`journalctl -u ${service} -o json -n 5000 --no-pager`);
    const byIssue = new Map<string, LogLine>();
    for (const raw of out.split("\n")) {
      const line = parseJournalLine(raw);
      if (line?.issue) byIssue.set(line.issue, { ...line, message: redact(line.message) });
    }
    cache.set(service, { at: Date.now(), byIssue });
    return { byIssue, reachable: true };
  } catch {
    return { byIssue: new Map(), reachable: false };
  }
}
