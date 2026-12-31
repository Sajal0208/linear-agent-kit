import { NextResponse } from "next/server";
import { listBotPrs } from "@/lib/gh";
import { requestScope, unauthorized } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const scope = await requestScope(req);
  if (!scope) return unauthorized();
  return NextResponse.json(await listBotPrs(scope.org));
}
