import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { McpStdioServerConfig } from "@anthropic-ai/claude-agent-sdk";
import { daypassEnv } from "./env";
import type { WorkspaceStatus } from "./types";

const run = promisify(execFile);

export const TARGET = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
type Target = WorkspaceStatus["db"]["targets"][number];

/**
 * `daypass status` prints one line per lease:
 *   Lease ab12 on "demo" by dev@laptop: 42 min left. Reason: checking a bug
 *   Lease ab12 on "demo" expired at 2027-01-01T10:00:00.000Z. Run: daypass close demo
 */
export function parseStatus(text: string, now = Date.now()): Target[] {
  const out = new Map<string, Target>();
  for (const line of text.split("\n")) {
    const m = /^Lease \S+ on "([^"]+)" (?:by .*?: (-?\d+) min left\.|expired at (\S+?)\. )/.exec(line);
    if (!m || !TARGET.test(m[1])) continue;
    const open = m[2] !== undefined;
    out.set(m[1], { name: m[1], open, expiresAt: open ? new Date(now + Number(m[2]) * 60_000).toISOString() : Number.isNaN(Date.parse(m[3])) ? null : m[3] });
  }
  return [...out.values()];
}

/** Target names to offer even while their lease is closed. Daypass itself lists only leases. */
function known(): string[] {
  return (process.env.AGENT_DB_TARGETS ?? "").split(",").map((s) => s.trim()).filter((s) => TARGET.test(s));
}

/** Only reads the lease list. This app never opens or closes a lease. */
export async function daypassStatus(): Promise<WorkspaceStatus["db"]> {
  const closed = (names: string[]): Target[] => names.map((name) => ({ name, open: false, expiresAt: null }));
  try {
    const { stdout } = await run("daypass", ["status"], { env: daypassEnv() as NodeJS.ProcessEnv, timeout: 10_000 });
    const leases = parseStatus(stdout);
    return { installed: true, targets: [...leases, ...closed(known().filter((n) => !leases.some((l) => l.name === n)))] };
  } catch (e) {
    return { installed: (e as NodeJS.ErrnoException).code !== "ENOENT", targets: closed(known()) };
  }
}

/** One line for the agent about its database, or null when all is well or it has none. */
export async function databaseProblem(target: string | null): Promise<string | null> {
  if (!target) return null;
  const { installed, targets } = await daypassStatus();
  if (!installed) return "Daypass is not installed on this machine, so the database cannot be reached.";
  return targets.some((t) => t.name === target && t.open) ? null : `There is no open Daypass lease on "${target}". The owner can open one with: daypass open ${target} --reason "..."`;
}

export function daypassServer(): McpStdioServerConfig {
  return { type: "stdio", command: "daypass", args: ["mcp"], env: daypassEnv() };
}
