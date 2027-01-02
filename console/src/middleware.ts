import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";

// Hosted mode: anyone without a valid session goes to /login (pages) or gets 401 (APIs).
// Each API route still checks the session itself and scopes data to that company.
export async function middleware(req: NextRequest) {
  if (process.env.CONSOLE_HOSTED !== "1") {
    // The private link of the workspace. The key is checked in the route, which can read files.
    const unlock = req.nextUrl.pathname === "/" && req.nextUrl.searchParams.has("key");
    return unlock ? NextResponse.rewrite(new URL(`/api/workspace/unlock${req.nextUrl.search}`, req.url)) : NextResponse.next();
  }
  const { pathname } = req.nextUrl;
  if (pathname === "/login" || pathname === "/api/login") return NextResponse.next();
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const secret = process.env.CONSOLE_SESSION_SECRET ?? "";
  const org = token && secret.length >= 32 ? await verifySession(token, secret) : null;
  if (org) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  // Behind Caddy, req.nextUrl carries the bind address (localhost:3458), so use the forwarded host.
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? req.nextUrl.host;
  const proto = req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "");
  return NextResponse.redirect(`${proto}://${host}/login`);
}

export const config = { matcher: ["/((?!_next/|favicon.ico).*)"] };
