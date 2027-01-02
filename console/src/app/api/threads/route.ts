import { z } from "zod";
import { failure, guard, readBody } from "@/lib/agent/guard";
import { createThread } from "@/lib/agent/runner";
import { listThreads } from "@/lib/agent/store";
import { EFFORTS, MODELS, MODES } from "@/lib/agent/types";

export const dynamic = "force-dynamic";

const Body = z.object({
  repoIds: z.array(z.string()).min(1).max(10),
  prompt: z.string().trim().min(1).max(100_000),
  model: z.enum(MODELS.map((m) => m.id)),
  effort: z.enum(EFFORTS),
  mode: z.enum(MODES),
  dbTarget: z.string().nullable(),
});

export async function GET(req: Request) {
  const no = guard(req);
  if (no) return no;
  try {
    return Response.json({ threads: await listThreads() });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  const no = guard(req);
  if (no) return no;
  try {
    return Response.json({ thread: await createThread(await readBody(req, Body)) }, { status: 201 });
  } catch (e) {
    return failure(e);
  }
}
