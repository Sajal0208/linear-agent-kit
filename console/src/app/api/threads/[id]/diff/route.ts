import { threadDiff } from "@/lib/agent/diff";
import { failure, guard } from "@/lib/agent/guard";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = guard(req);
  if (refused) return refused;
  try {
    return Response.json({ repos: await threadDiff((await params).id) });
  } catch (e) {
    return failure(e);
  }
}
