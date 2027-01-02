import { engineName, workspaceRepos } from "@/lib/agent/config";
import { daypassStatus } from "@/lib/agent/daypass";
import { failure, guard } from "@/lib/agent/guard";
import { budgetUsd, spentUsd } from "@/lib/agent/spend";
import type { WorkspaceStatus } from "@/lib/agent/types";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const no = guard(req);
  if (no) return no;
  try {
    const status: WorkspaceStatus = {
      available: true,
      engine: engineName(),
      hasKey: Boolean(process.env.ANTHROPIC_API_KEY),
      spentUsd: spentUsd(),
      budgetUsd: budgetUsd(),
      repos: workspaceRepos().map(({ id, label, owner, name, base }) => ({ id, label, owner, name, base })),
      db: await daypassStatus(),
    };
    return Response.json(status);
  } catch (e) {
    return failure(e);
  }
}
