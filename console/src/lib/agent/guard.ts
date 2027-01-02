import { z } from "zod";
import { isHosted } from "@/lib/auth";
import { cookieValue } from "@/lib/session";
import { ACCESS_COOKIE, isKey } from "./access";

/** An error whose message is safe and useful to show in the browser. */
export class AgentError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

function refuse(status: number, error: string): Response {
  return Response.json({ error }, { status });
}

function originHost(origin: string): string | null {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return null;
  }
}

/** Hosted mode has no workspace, and no address but this machine's own may be used. */
export function wrongPlace(req: Request): Response | null {
  if (isHosted()) return refuse(404, "not found");
  return LOOPBACK.test(req.headers.get("host") ?? "") ? null : refuse(403, "the agent workspace answers only on localhost");
}

/**
 * Returns a Response to send back, or null when the request may go on.
 * These routes can run a shell, so only this app's own pages may call them: the Host check stops
 * DNS rebinding, the Origin and JSON checks stop other websites, and the key stops other programs.
 */
export function guard(req: Request): Response | null {
  const no = wrongPlace(req);
  if (no) return no;
  const host = (req.headers.get("host") ?? "").toLowerCase();

  const origin = req.headers.get("origin");
  if (origin !== null && originHost(origin) !== host) return refuse(403, "wrong origin");
  const site = req.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return refuse(403, "wrong origin");

  let key: string | undefined;
  try {
    key = cookieValue(req, ACCESS_COOKIE);
  } catch {} // not valid text, so not the key
  if (!isKey(key)) {
    return Response.json({ error: "This browser is locked. Run \"pnpm workspace\" in the console folder to open it.", code: "locked" }, { status: 401 });
  }

  if (req.method === "GET" || req.method === "HEAD") return null;
  if (origin === null) return refuse(403, "missing origin");
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return refuse(415, "send JSON");
  return null;
}

/** Turns a thrown error into a JSON answer. Unexpected errors stay vague for the browser. */
export function failure(e: unknown): Response {
  if (e instanceof AgentError) return refuse(e.status, e.message);
  console.error("[agent]", e);
  return refuse(500, "something went wrong, see the server log");
}

/** The checked JSON body of a request. */
export async function readBody<T>(req: Request, shape: z.ZodType<T>): Promise<T> {
  const parsed = shape.safeParse(await req.json().catch(() => null));
  if (parsed.success) return parsed.data;
  const { path, message } = parsed.error.issues[0];
  throw new AgentError(path.length ? `${path.join(".")}: ${message}` : message);
}
