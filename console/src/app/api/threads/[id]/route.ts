import { z } from "zod";
import { TARGET } from "@/lib/agent/daypass";
import { AgentError, failure, guard, readBody } from "@/lib/agent/guard";
import { getEvents, getThread, updateThread } from "@/lib/agent/store";
import { EFFORTS, MODELS, MODES } from "@/lib/agent/types";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// Model, effort, mode and database count from the next message on.
const Body = z
  .strictObject({
    title: z.string().trim().min(1).max(200),
    model: z.enum(MODELS.map((m) => m.id)),
    effort: z.enum(EFFORTS),
    mode: z.enum(MODES),
    dbTarget: z.string().regex(TARGET).nullable(),
    archived: z.boolean(),
  })
  .partial();

export async function GET(req: Request, { params }: Params) {
  const no = guard(req);
  if (no) return no;
  try {
    const { id } = await params;
    const thread = await getThread(id);
    if (!thread) throw new AgentError("no such thread", 404);
    return Response.json({ thread, events: await getEvents(id) });
  } catch (e) {
    return failure(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const no = guard(req);
  if (no) return no;
  try {
    return Response.json({ thread: await updateThread((await params).id, await readBody(req, Body)) });
  } catch (e) {
    return failure(e);
  }
}
