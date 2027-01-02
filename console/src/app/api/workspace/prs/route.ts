import { failure, guard } from "@/lib/agent/guard";
import { listOpenPrs } from "@/lib/agent/pr";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const refused = guard(req);
  if (refused) return refused;
  try {
    return Response.json({ prs: await listOpenPrs() });
  } catch (e) {
    return failure(e);
  }
}
