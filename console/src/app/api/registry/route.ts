import { NextResponse } from "next/server";
import { isHosted } from "@/lib/auth";
import { ORGS, reposFor } from "@/lib/registry";
import { requestScope, unauthorized } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const scope = await requestScope(req);
  if (!scope) return unauthorized();
  return NextResponse.json({
    orgs: ORGS.filter((o) => scope.org === null || o.id === scope.org).map(({ id, label }) => ({ id, label })),
    repos: reposFor(scope.org).map(({ id, org, owner, name, base, service }) => ({ id, org, owner, name, base, service })),
    me: scope.org,
    canMerge: !isHosted(),
  });
}
