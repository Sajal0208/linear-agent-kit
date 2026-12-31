import { NextResponse } from "next/server";
import { z } from "zod";
import { agentChat, comment, promptAgent } from "@/lib/linear";
import { issueOrg } from "@/lib/issue-access";
import { requestScope, unauthorized } from "@/lib/session";

const ISSUE = /^[A-Z][A-Z0-9]+-\d+$/;
const Body = z.object({ body: z.string().trim().min(1).max(10_000) });

type Params = { params: Promise<{ issue: string }> };

async function resolve(req: Request, params: Params["params"]) {
  const scope = await requestScope(req);
  if (!scope) return { error: unauthorized() };
  const { issue } = await params;
  if (!ISSUE.test(issue)) return { error: NextResponse.json({ error: "bad request" }, { status: 400 }) };
  const org = await issueOrg(scope.org, issue);
  if (!org) return { error: NextResponse.json({ error: `issue ${issue} not found` }, { status: 404 }) };
  return { org, issue };
}

export async function GET(req: Request, { params }: Params) {
  const r = await resolve(req, params);
  if ("error" in r) return r.error;
  try {
    const chat = await agentChat(r.org, r.issue);
    return NextResponse.json(chat ?? { sessionId: null, status: null, messages: [], question: null });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}

/** Sends the message into the agent's conversation; with no session yet, it falls back to a ticket comment. */
export async function POST(req: Request, { params }: Params) {
  const r = await resolve(req, params);
  if ("error" in r) return r.error;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "bad request" }, { status: 400 });
  try {
    const chat = await agentChat(r.org, r.issue);
    if (chat) await promptAgent(r.org, chat.sessionId, parsed.data.body);
    else await comment(r.org, r.issue, parsed.data.body);
    return NextResponse.json({ ok: true, via: chat ? "agent" : "comment" });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
