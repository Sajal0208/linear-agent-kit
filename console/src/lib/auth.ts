// Session cookies for hosted mode. Web Crypto only, so middleware can import it.

export const SESSION_COOKIE = "console_session";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const ORG_RE = /^[a-z][a-z0-9-]*$/;
const enc = new TextEncoder();

async function hmacHex(data: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** "org.expiresAtMs.sigHex" */
export async function signSession(org: string, secret: string, now = Date.now(), ttlMs = SESSION_TTL_MS): Promise<string> {
  if (!ORG_RE.test(org)) throw new Error(`bad org ${org}`);
  const body = `${org}.${now + ttlMs}`;
  return `${body}.${await hmacHex(body, secret)}`;
}

/** The org in a valid, unexpired token; otherwise null. */
export async function verifySession(token: string, secret: string, now = Date.now()): Promise<string | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [org, exp, sig] = parts;
  if (!ORG_RE.test(org) || !/^\d+$/.test(exp) || !/^[0-9a-f]{64}$/.test(sig)) return null;
  if (Number(exp) <= now) return null;
  return sameString(sig, await hmacHex(`${org}.${exp}`, secret)) ? org : null;
}

/** CONSOLE_PASS_<ORG>=<saltHex>.<keyHex> → Map(org → stored hash). */
export function loginOrgs(env: Record<string, string | undefined>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(env)) {
    const m = /^CONSOLE_PASS_([A-Z][A-Z0-9_]*)$/.exec(k);
    if (m && v) out.set(m[1].toLowerCase().replace(/_/g, "-"), v);
  }
  return out;
}

export function isHosted(): boolean {
  return process.env.CONSOLE_HOSTED === "1";
}

export function sessionSecret(): string {
  const s = process.env.CONSOLE_SESSION_SECRET ?? "";
  if (s.length < 32) throw new Error("CONSOLE_SESSION_SECRET must be at least 32 characters");
  return s;
}
