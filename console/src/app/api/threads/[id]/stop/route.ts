import { failure, guard } from "@/lib/agent/guard";
import { stopThread } from "@/lib/agent/runner";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = guard(req);
  if (no) return no;
  try {
    await stopThread((await params).id);
    return Response.json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
