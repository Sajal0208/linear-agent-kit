import { NextResponse } from "next/server";
import { SESSION_COOKIE, isHosted, sessionSecret, verifySession } from "./auth";
import { orgById } from "./registry";

export function cookieValue(req: Request, name: string): string | undefined {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

/**
 * Which company this request may see.
 * - Mac mode (CONSOLE_HOSTED unset): { org: null } = everything.
 * - Hosted: { org } from a valid session cookie, or null = not logged in.
 */
export async function requestScope(req: Request): Promise<{ org: string | null } | null> {
  if (!isHosted()) return { org: null };
  const token = cookieValue(req, SESSION_COOKIE);
  const org = token ? await verifySession(token, sessionSecret()) : null;
  return org && orgById(org) ? { org } : null;
}

export function unauthorized(): NextResponse {
  return NextResponse.json({ error: "not logged in" }, { status: 401 });
}
