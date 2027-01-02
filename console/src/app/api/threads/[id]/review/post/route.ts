import { z } from "zod";
import { failure, guard, readBody } from "@/lib/agent/guard";
import { postReview } from "@/lib/agent/review";

export const dynamic = "force-dynamic";

const Body = z.object({ findings: z.array(z.number().int().nonnegative()).max(50), seq: z.number().int().positive() });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = guard(req);
  if (refused) return refused;
  try {
    const body = await readBody(req, Body);
    return Response.json(await postReview((await params).id, body));
  } catch (e) {
    return failure(e);
  }
}
