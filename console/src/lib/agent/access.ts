import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { agentHome } from "./home";

// The Host and Origin checks stop websites, but a program on this machine can send any header. So a browser also
// needs this key once. Agents cannot read it: AGENT_HOME is closed to their commands and tools.
export const ACCESS_COOKIE = "agent_console_key";
const YEAR = 365 * 24 * 60 * 60;

/** The key of this workspace, made on first use. */
export function accessKey(): string {
  const file = path.join(agentHome(), "access-key");
  const read = () => readFileSync(file, "utf8").trim();
  let key = "";
  try {
    key = read();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    try {
      writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; // another request made it first
    }
    key = read();
  }
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error(`${file} is damaged. Delete it and run "pnpm workspace" again.`);
  return key;
}

const hash = (s: string) => createHash("sha256").update(s).digest();

export function isKey(given: string | null | undefined): boolean {
  const key = accessKey(); // made even when nothing was given: the start script reads it after its first, keyless request
  return Boolean(given) && timingSafeEqual(hash(given!), hash(key));
}

export function keyCookie(): string {
  return `${ACCESS_COOKIE}=${accessKey()}; Path=/; Max-Age=${YEAR}; HttpOnly; SameSite=Strict`;
}
