import { NextResponse } from "next/server";
import { z } from "zod";
import { listRunPrs } from "@/lib/gh";
import { lastLogs } from "@/lib/lastlog";
import { agentsTeam, assigneeIdByName, createIssue, labelId, listAgentIssues } from "@/lib/linear";
import { planRun } from "@/lib/plan-run";
import { ORGS, cyrusAssigneeFor, repoById, reposFor, type Repo } from "@/lib/registry";
import { prIssueId, repoIdForLabels, toRun, type AgentIssue } from "@/lib/runs";
import { requestScope, unauthorized } from "@/lib/session";

export const dynamic = "force-dynamic";

const Body = z.object({
  /** Several repos = one parent issue plus a sub-issue per repo. `repoId` is the old single-repo form. */
  repoIds: z.array(z.string()).min(1).max(10).optional(),
  repoId: z.string().optional(),
  title: z.string().trim().min(3).max(200),
  details: z.string().max(10_000).optional().default(""),
});

export async function POST(req: Request) {
  const scope = await requestScope(req);
  if (!scope) return unauthorized();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "bad request" }, { status: 400 });
  const ids = parsed.data.repoIds ?? (parsed.data.repoId ? [parsed.data.repoId] : []);
  const repos = ids.map((id) => repoById(id));
  // A company may only start runs on its own repos.
  const bad = ids.find((id, i) => !repos[i] || (scope.org !== null && repos[i]!.org !== scope.org));
  if (bad !== undefined || !ids.length) {
    return NextResponse.json({ error: bad ? `unknown repo ${bad}` : "pick at least one repo" }, { status: 400 });
  }
  let plan;
  try {
    plan = planRun(parsed.data.title, parsed.data.details, repos as Repo[]);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
  const org = plan.children[0].repo.org;
  try {
    // Look everything up first, so a missing label fails before any issue exists.
    const team = await agentsTeam(org);
    const lookups = await Promise.all(
      plan.children.map((t) => Promise.all([labelId(org, t.repo.label), assigneeIdByName(org, cyrusAssigneeFor(t.repo))])),
    );
    const parent = plan.parent
      ? await createIssue(org, { teamId: team.id, title: plan.parent.title, description: plan.parent.description })
      : null;
    const created = [];
    for (const [i, task] of plan.children.entries()) {
      const [label, assigneeId] = lookups[i];
      const issue = await createIssue(org, {
        teamId: team.id,
        title: task.title,
        description: task.description || undefined,
        labelIds: [label],
        assigneeId,
        parentId: parent?.id,
      });
      created.push({ issue: issue.identifier, url: issue.url, service: task.repo.service });
    }
    return NextResponse.json({ ...created[0], issues: created, parent: parent?.identifier ?? null });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}

export async function GET(req: Request) {
  const scope = await requestScope(req);
  if (!scope) return unauthorized();
  const orgs = scope.org ? [scope.org] : ORGS.map((o) => o.id);
  const services = [...new Set(reposFor(scope.org).map((r) => r.service))];
  try {
    const errors: string[] = [];
    const [issueLists, prs, ...logs] = await Promise.all([
      // In Mac mode an org without a Linear key is skipped, not fatal.
      Promise.all(orgs.map((o) => listAgentIssues(o).catch((e: Error) => (errors.push(e.message), [] as AgentIssue[])))),
      listRunPrs(scope.org),
      ...services.map(lastLogs),
    ]);
    const reachable = logs.every((l) => l.reachable);
    const runs = issueLists.flat().map((issue) => {
      const repoId = repoIdForLabels(issue.labels, issue.org);
      const service = repoId ? repoById(repoId)!.service : null;
      const log = service ? logs[services.indexOf(service)].byIssue.get(issue.identifier) ?? null : null;
      const mine = prs.filter((p) => prIssueId(p.headRefName) === issue.identifier);
      return { ...toRun(issue, mine, log), service };
    });
    runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (errors.length && !runs.length) throw new Error(errors.join("; "));
    return NextResponse.json({ runs, vmReachable: reachable, warnings: errors });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
