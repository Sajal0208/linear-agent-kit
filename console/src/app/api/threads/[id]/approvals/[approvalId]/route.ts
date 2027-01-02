import { z } from "zod";
import { failure, guard, readBody } from "@/lib/agent/guard";
import { answerApproval } from "@/lib/agent/runner";

const Body = z.object({ decision: z.enum(["allow", "allow_always", "deny"]), note: z.string().trim().max(5000).nullish() });

export async function POST(req: Request, { params }: { params: Promise<{ id: string; approvalId: string }> }) {
  const no = guard(req);
  if (no) return no;
  try {
    const { id, approvalId } = await params;
    const { decision, note } = await readBody(req, Body);
    await answerApproval(id, approvalId, decision, note || null);
    return Response.json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
