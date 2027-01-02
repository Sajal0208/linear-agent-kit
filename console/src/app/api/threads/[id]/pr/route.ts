import { z } from "zod";
import { failure, guard, readBody } from "@/lib/agent/guard";
import { openPullRequest, PrClosed, PushRefused } from "@/lib/agent/pr";
import { PrFields } from "@/lib/agent/tools";

export const dynamic = "force-dynamic";

// The two overrides exist only here, where a person asks.
const Body = z.object({
  ...PrFields,
  expectedPr: z.number().int().positive().optional(),
  allowSecrets: z.boolean().default(false),
  allowWorkflows: z.boolean().default(false),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = guard(req);
  if (refused) return refused;
  try {
    const { allowSecrets, allowWorkflows, ...input } = await readBody(req, Body);
    const { number, url, draft } = await openPullRequest({ ...input, threadId: (await params).id }, { allowSecrets, allowWorkflows });
    return Response.json({ pr: { number, url, draft } });
  } catch (e) {
    if (e instanceof PushRefused) return Response.json({ error: e.message, code: e.code, matches: e.matches }, { status: e.status });
    if (e instanceof PrClosed) return Response.json({ error: e.message, code: e.code }, { status: e.status });
    return failure(e);
  }
}
