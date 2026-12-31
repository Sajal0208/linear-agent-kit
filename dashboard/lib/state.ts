import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cached } from "./cache";

export const CYRUS_HOME = process.env.CYRUS_HOME ?? "/home/cyrus/.cyrus";

// Subset of Cyrus 0.2.73 CyrusAgentSession (packages/core/src/CyrusAgentSession.ts)
export interface CyrusSession {
  id: string;
  status: string;
  createdAt: number;
  updatedAt: number;
  issue?: { identifier?: string; title?: string; branchName?: string; url?: string };
  issueContext?: { issueIdentifier?: string };
  repositories?: { repositoryId: string; branchName?: string; baseBranchName?: string }[];
  workspace?: { path?: string };
  metadata?: { totalCostUsd?: number };
}

export interface RepoInfo {
  name: string;
  baseBranch: string;
}

// Persistence v4 stores agentSessions flat by id; v3 nested them by repository id.
function flatten(sessions: Record<string, unknown> | undefined): CyrusSession[] {
  const out: CyrusSession[] = [];
  for (const v of Object.values(sessions ?? {})) {
    if (v && typeof v === "object" && "id" in v) out.push(v as CyrusSession);
    else if (v && typeof v === "object") out.push(...flatten(v as Record<string, unknown>));
  }
  return out;
}

export function readSessions(): Promise<CyrusSession[]> {
  return cached("state", 2000, async () => {
    try {
      const text = await readFile(join(CYRUS_HOME, "state", "edge-worker-state.json"), "utf8");
      // PersistenceManager.deleteStateFile() truncates the file to "" instead of removing it
      if (!text.trim()) return [];
      return flatten(JSON.parse(text)?.state?.agentSessions);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
  });
}

// Repo id → name/base, from CYRUS_REPOS ("<id>:<name>:<baseBranch>,…"). Cyrus's config.json is
// private to the cyrus user and holds tokens, so the dashboard never reads it.
export function readRepos(): Promise<Map<string, RepoInfo>> {
  const map = new Map<string, RepoInfo>();
  for (const entry of (process.env.CYRUS_REPOS ?? "").split(",")) {
    const [id, name, baseBranch] = entry.trim().split(":");
    if (id && name) map.set(id, { name, baseBranch: baseBranch ?? "" });
  }
  return Promise.resolve(map);
}
