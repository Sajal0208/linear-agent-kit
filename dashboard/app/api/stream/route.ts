import { logStream } from "@/lib/logStream";
import { buildSnapshot } from "@/lib/snapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// One SSE connection per tab: `backlog` once, then `log` per journal line and `snapshot` every 5 s.
export async function GET(req: Request) {
  const enc = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(chunk));
        } catch {
          cleanup();
        }
      };
      const send = (event: string, data: unknown) =>
        write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      const pushSnapshot = () =>
        buildSnapshot()
          .then((s) => send("snapshot", s))
          .catch((e) => console.error("[stream] snapshot failed", e));

      const unsubscribe = logStream.subscribe((line) => send("log", line));
      send("backlog", logStream.lines);
      pushSnapshot();
      const snap = setInterval(pushSnapshot, 5000);
      const ping = setInterval(() => write(": ping\n\n"), 15000);

      cleanup = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        clearInterval(snap);
        clearInterval(ping);
        try {
          controller.close();
        } catch {}
      };
      req.signal.addEventListener("abort", cleanup);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
