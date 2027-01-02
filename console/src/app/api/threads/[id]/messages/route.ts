import { z } from "zod";
import { failure, guard, readBody } from "@/lib/agent/guard";
import { sendMessage } from "@/lib/agent/runner";

const Body = z.object({ text: z.string().trim().min(1).max(100_000) });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = guard(req);
  if (no) return no;
  try {
    await sendMessage((await params).id, (await readBody(req, Body)).text);
    return Response.json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
