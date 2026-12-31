import type { LogLine } from "./log";
import { ORGS } from "./registry";

const SERVICES = new Set(ORGS.map((o) => o.service));
const WINDOW_MS = 2_000;

export function isService(s: string): boolean {
  return SERVICES.has(s);
}

// ubuntu is in systemd-journal on the VM, so no sudo is needed for either unit.
export function journalCommand(service: string): string {
  if (!isService(service)) throw new Error(`unknown service ${service}`);
  return `journalctl -u ${service} -o json -f -n 200 --no-pager`;
}

// Keeps lines that name the issue, plus id-less lines within 2 s after one
// (multi-line Cyrus output). A line for a different issue closes the window.
export function issueFilter(issue: string): (line: LogLine) => boolean {
  let lastMatch: number | null = null;
  return (line) => {
    const t = Date.parse(line.ts);
    if (line.issue === issue) {
      lastMatch = t;
      return true;
    }
    if (line.issue) {
      lastMatch = null;
      return false;
    }
    return lastMatch !== null && t - lastMatch <= WINDOW_MS;
  };
}
