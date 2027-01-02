import { failure, guard } from "@/lib/agent/guard";
import { subscribe } from "@/lib/agent/store";
import type { StreamMessage } from "@/lib/agent/types";

export const dynamic = "force-dynamic";

const HEARTBEAT_MS = 15_000;

/** Saved events after `after` (or Last-Event-ID), then live ones. Text still being written comes again from its start. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = guard(req);
  if (no) return no;
  try {
    const { id } = await params;
    const asked = Number(req.headers.get("last-event-id") ?? new URL(req.url).searchParams.get("after") ?? 0);
    const after = Number.isInteger(asked) && asked > 0 ? asked : 0;

    const enc = new TextEncoder();
    let out: ReadableStreamDefaultController<Uint8Array>;
    let beat: NodeJS.Timeout | undefined;
    let leave = () => {};
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      clearInterval(beat);
      leave();
      try {
        out.close();
      } catch {} // the browser already closed it
    };
    const write = (text: string) => {
      if (ended) return;
      try {
        out.enqueue(enc.encode(text));
      } catch {
        end();
      }
    };
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (out = c), cancel: end });
    req.signal.addEventListener("abort", end, { once: true });

    write(": hello\n\n");
    leave = await subscribe(id, after, (m: StreamMessage) => write(`${m.kind === "event" ? `id: ${m.event.seq}\n` : ""}data: ${JSON.stringify(m)}\n\n`));
    if (ended || req.signal.aborted) {
      leave();
      end();
    } else beat = setInterval(() => write(": ping\n\n"), HEARTBEAT_MS);

    return new Response(body, {
      headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" },
    });
  } catch (e) {
    return failure(e);
  }
}
