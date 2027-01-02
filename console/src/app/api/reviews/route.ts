import { z } from "zod";
import { failure, guard, readBody } from "@/lib/agent/guard";
import { startReview } from "@/lib/agent/review";
import { EFFORTS, MODELS, type ModelId } from "@/lib/agent/types";

export const dynamic = "force-dynamic";

const Body = z.object({
  repoId: z.string().min(1).max(64),
  number: z.number().int().positive(),
  model: z.enum(MODELS.map((m) => m.id) as [ModelId, ...ModelId[]]),
  effort: z.enum(EFFORTS),
});

export async function POST(req: Request) {
  const refused = guard(req);
  if (refused) return refused;
  try {
    const body = await readBody(req, Body);
    return Response.json({ thread: await startReview(body) });
  } catch (e) {
    return failure(e);
  }
}
