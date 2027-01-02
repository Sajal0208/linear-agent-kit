// Loaded before every test file. No test may reach GitHub or the real `gh`, whoever's code starts it.
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, vi } from "vitest";

const g = globalThis as typeof globalThis & { __blocked?: string[] };
/** Calls that were stopped. A test that expects one empties this itself. */
export const blocked = (g.__blocked ??= []);

const NETWORK = new Set(["fetch", "push", "pull", "clone", "ls-remote", "send-pack", "fetch-pack", "submodule"]);

vi.mock("node:child_process", async (original) => {
  const real = await original<typeof import("node:child_process")>();
  type Call = (file: string, ...rest: unknown[]) => unknown;

  const check = (file: string, rest: unknown[]) => {
    const args = Array.isArray(rest[0]) ? (rest[0] as string[]) : [];
    // A sandboxed program is named inside the arguments.
    const words = [file, ...args].map(String);
    const gh = words.find((w, i) => path.basename(w) === "gh" && (i === 0 || path.isAbsolute(w)));
    const git = words.some((w) => path.basename(w) === "git");
    const remote = git && args.some((a) => NETWORK.has(a)) && args.some((a) => /^(https?|ssh|git):\/\/|^git@/.test(a));
    if (!gh && !remote) return;
    const call = words.join(" ").slice(0, 300);
    blocked.push(call);
    throw new Error(`A test tried to reach GitHub: ${call}`);
  };
  // Names a remote, such as `git fetch origin`, hide the address. So git itself may only use folders.
  const local = (file: string, rest: unknown[]) => {
    if (path.basename(file) !== "git") return rest;
    const at = rest.findIndex((r) => r !== null && typeof r === "object" && !Array.isArray(r));
    const options = (at < 0 ? {} : rest[at]) as { env?: NodeJS.ProcessEnv };
    const env = { ...(options.env ?? process.env) };
    if (env.GIT_ALLOW_PROTOCOL !== "") env.GIT_ALLOW_PROTOCOL = "file";
    const next = [...rest];
    if (at >= 0) next[at] = { ...options, env };
    else next.splice(Array.isArray(rest[0]) ? 1 : 0, 0, { env });
    return next;
  };
  const wrap = <T>(fn: T): T => {
    const call = fn as unknown as Call;
    const safe: Call = (file, ...rest) => (check(file, rest), call(file, ...local(file, rest)));
    const custom = (fn as unknown as Record<symbol, Call>)[promisify.custom];
    if (custom) Object.assign(safe, { [promisify.custom]: (file: string, ...rest: unknown[]) => (check(file, rest), custom(file, ...local(file, rest))) });
    return safe as unknown as T;
  };
  const safe = { ...real, execFile: wrap(real.execFile), execFileSync: wrap(real.execFileSync), spawn: wrap(real.spawn), spawnSync: wrap(real.spawnSync) };
  return { ...safe, default: safe };
});

// Also when the code under test caught the error.
afterEach(() => {
  const calls = blocked.splice(0);
  if (calls.length) throw new Error(`This test tried to reach GitHub:\n${calls.join("\n")}`);
});
