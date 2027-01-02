import { isKey, keyCookie } from "@/lib/agent/access";
import { failure, wrongPlace } from "@/lib/agent/guard";

export const dynamic = "force-dynamic";

/** Opened as /?key=... (see middleware.ts). Lets this browser in, then goes to the same page without the key. */
export async function GET(req: Request) {
  const no = wrongPlace(req);
  if (no) return no;
  try {
    const headers = new Headers({ location: "/", "cache-control": "no-store", "referrer-policy": "no-referrer" });
    if (isKey(new URL(req.url).searchParams.get("key"))) headers.set("set-cookie", keyCookie());
    return new Response(null, { status: 303, headers });
  } catch (e) {
    return failure(e);
  }
}
