import { createInterface } from "node:readline";
import { parseJournalLine, redact } from "@/lib/log";
import { sshToVm, VM_FIX_COMMAND } from "@/lib/ssh";
import { issueOrg } from "@/lib/issue-access";
import { requestScope } from "@/lib/session";
import { issueFilter, isService, journalCommand } from "@/lib/stream";

export const dynamic = "force-dynamic";

const ISSUE_RE = /^[A-Z][A-Z0-9]+-\d+$/;

export async function GET(req: Request, { params }: { params: Promise<{ issue: string }> }) {
  const scope = await requestScope(req);
  if (!scope) return new Response("not logged in", { status: 401 });
  const { issue } = await params;
  const service = new URL(req.url).searchParams.get("service") ?? "";
  if (!ISSUE_RE.test(issue) || !isService(service)) {
    return new Response("bad issue or service", { status: 400 });
  }
  // Logs are only shown for issues in the caller's own Linear workspace.
  if (scope.org !== null && !(await issueOrg(scope.org, issue))) {
    return new Response("issue not found", { status: 404 });
  }

  const enc = new TextEncoder();
  const startedAt = Date.now();
  const keep = issueFilter(issue);

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (chunk: string) => {
        if (!closed) controller.enqueue(enc.encode(chunk));
      };
      const event = (data: unknown) => send(`data: ${JSON.stringify(data)}\n\n`);
      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        child.kill();
        controller.close();
      };

      const child = sshToVm(journalCommand(service));
      const heartbeat = setInterval(() => send(": hb\n\n"), 15_000);
      send(": open\n\n");

      createInterface({ input: child.stdout! }).on("line", (raw) => {
        const line = parseJournalLine(raw);
        if (!line || !keep(line)) return;
        event({ type: "line", ...line, message: redact(line.message) });
      });
      child.on("exit", (code) => {
        if (code === 255 && Date.now() - startedAt < 15_000) {
          event({ type: "vm-unreachable", fix: VM_FIX_COMMAND });
        } else {
          event({ type: "end", code });
        }
        close();
      });
      req.signal.addEventListener("abort", close);
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}
