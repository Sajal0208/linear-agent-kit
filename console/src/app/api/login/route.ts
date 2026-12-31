import { NextResponse } from "next/server";
import { z } from "zod";
import { SESSION_COOKIE, SESSION_TTL_MS, isHosted, loginOrgs, sessionSecret, signSession } from "@/lib/auth";
import { verifyPassword } from "@/lib/password";
import { makeLimiter } from "@/lib/rate-limit";
import { orgById } from "@/lib/registry";

const Body = z.object({ username: z.string().trim().toLowerCase().max(64), password: z.string().max(256) });
const limiter = makeLimiter(5, 10 * 60_000);
// A real hash, so unknown usernames take as long as wrong passwords.
const DUMMY = "00000000000000000000000000000000.0000000000000000000000000000000000000000000000000000000000000000";

export async function POST(req: Request) {
  if (!isHosted()) return NextResponse.json({ error: "login is only used when hosted" }, { status: 404 });
  // Caddy sets X-Forwarded-For; the app only listens on 127.0.0.1.
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  if (limiter.blocked(ip)) return NextResponse.json({ error: "Too many tries. Wait 10 minutes." }, { status: 429 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  const stored = parsed.success ? loginOrgs(process.env).get(parsed.data.username) : undefined;
  const ok = await verifyPassword(parsed.success ? parsed.data.password : "", stored ?? DUMMY);
  if (!parsed.success || !stored || !ok || !orgById(parsed.data.username)) {
    limiter.fail(ip);
    return NextResponse.json({ error: "Wrong username or password" }, { status: 401 });
  }
  limiter.reset(ip);
  const res = NextResponse.json({ ok: true, org: parsed.data.username });
  res.cookies.set(SESSION_COOKIE, await signSession(parsed.data.username, sessionSecret()), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
  return res;
}
