import { randomBytes } from "node:crypto";
import { lstat, mkdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { AgentError } from "./guard";

/** Folder for everything the workspace saves. */
export function agentHome(): string {
  return path.resolve(process.env.AGENT_HOME || path.join(homedir(), ".agent-console"));
}

// Ids become folder names, so nothing that could climb out of the folder.
function safe(id: string): string {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id)) throw new AgentError("not found", 404);
  return id;
}

export const threadsDir = () => path.join(agentHome(), "threads");
export const threadDir = (id: string) => path.join(threadsDir(), safe(id));
export const threadFile = (id: string) => path.join(threadDir(id), "thread.json");
export const eventsFile = (id: string) => path.join(threadDir(id), "events.jsonl");
/** The only folder an agent may read or change. */
export const workDir = (id: string) => path.join(threadDir(id), "work");
/**
 * HOME of the agent process. No command may write it: Claude Code starts shells outside the
 * sandbox too, and those read startup files from here.
 */
export const emptyHome = () => path.join(agentHome(), "empty-home");
/**
 * Temp folder for the agent's own commands. The shared one holds files of other programs and threads.
 * Its path is short, because Claude Code falls back to the shared one when it is long.
 */
export const tempDir = (id: string) => `/tmp/agent-${safe(id)}`;
/** Claude Code's settings and sessions, apart from the owner's own ~/.claude. */
export const claudeDir = () => path.join(agentHome(), "claude");

export function repoDir(threadId: string, repoId: string): string {
  return path.join(workDir(threadId), safe(repoId));
}

export function ensureDir(dir: string): Promise<string | undefined> {
  return mkdir(dir, { recursive: true, mode: 0o700 });
}

/** Makes the temp folder. Anyone on this machine can write beside it, so an existing one must really be ours. */
export async function ensureTemp(id: string): Promise<void> {
  const dir = tempDir(id);
  await ensureDir(dir);
  const s = await lstat(dir);
  if (!s.isDirectory() || s.uid !== process.getuid?.() || s.mode & 0o077) throw new AgentError(`${dir} belongs to someone else. Remove it and try again.`, 500);
}

/** Writes beside the file and swaps, so a crash never leaves half a file. */
export async function writeJson(file: string, value: unknown): Promise<void> {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await rename(tmp, file);
}
