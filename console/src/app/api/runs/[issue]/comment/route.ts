import { NextResponse } from "next/server";
import { z } from "zod";
import { comment } from "@/lib/linear";
import { issueOrg } from "@/lib/issue-access";
import { requestScope, unauthorized } from "@/lib/session";

const Body = z.object({ body: z.string().trim().min(1).max(10_000) });

export async function POST(req: Request, { params }: { params: Promise<{ issue: string }> }) {
  const scope = await requestScope(req);
  if (!scope) return unauthorized();
  const { issue } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!/^[A-Z][A-Z0-9]+-\d+$/.test(issue) || !parsed.success) {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  const org = await issueOrg(scope.org, issue);
  if (!org) return NextResponse.json({ error: `issue ${issue} not found` }, { status: 404 });
  try {
    await comment(org, issue, parsed.data.body);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
