import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mergeAccountFor, reposFor, type Repo } from "./registry";
import type { RunPr } from "./runs";

const run = promisify(execFile);

export const CYRUS_MARKER = "<!-- generated-by-cyrus -->";
// The account the Mac must always be left on (root CLAUDE.md).
export const HOME_ACCOUNT = "acme-org";

export type BotPr = {
  repoId: string;
  number: number;
  title: string;
  url: string;
  baseRefName: string;
  headRefName: string;
  createdAt: string;
  reviewDecision: string | null;
  mergeable: string | null;
};

export function hasCyrusMarker(body: string | null | undefined): boolean {
  return !!body && body.includes(CYRUS_MARKER);
}

export function planMergeCommands(repo: Repo, number: number): string[][] {
  if (!Number.isInteger(number) || number <= 0) throw new Error(`bad PR number: ${number}`);
  return [
    ["gh", "auth", "switch", "--user", mergeAccountFor(repo)],
    ["gh", "pr", "merge", String(number), "-R", `${repo.owner}/${repo.name}`, "--merge", "--delete-branch"],
    ["gh", "auth", "switch", "--user", HOME_ACCOUNT],
  ];
}

// On the VM there is no gh login: each company's read-only token comes from GITHUB_TOKEN_<ORG>.
// On the Mac the variable is unset and gh uses its own login.
function ghEnv(org?: string): NodeJS.ProcessEnv | undefined {
  const token = org ? process.env[`GITHUB_TOKEN_${org.toUpperCase().replace(/-/g, "_")}`] : undefined;
  return token ? { ...process.env, GH_TOKEN: token } : undefined;
}

async function gh(args: string[], org?: string): Promise<string> {
  const { stdout, stderr } = await run(args[0], args.slice(1), { timeout: 60_000, env: ghEnv(org) });
  return `${stdout}${stderr}`.trim();
}

function errText(e: unknown): string {
  const err = e as { stdout?: string; stderr?: string; message?: string };
  return `${err.stdout ?? ""}${err.stderr ?? ""}`.trim() || err.message || String(e);
}

const PR_FIELDS = "number,title,url,baseRefName,headRefName,createdAt,body,reviewDecision,mergeable";
const cache = new Map<string, { at: number; prs: BotPr[] }>();

/** Open Cyrus PRs for one company, or for all when org is null (Mac mode). */
export async function listBotPrs(org: string | null = null): Promise<BotPr[]> {
  const hit = cache.get(org ?? "*");
  if (hit && Date.now() - hit.at < 30_000) return hit.prs;
  const perRepo = await Promise.all(
    reposFor(org).map(async (repo) => {
      const out = await gh([
        "gh", "pr", "list", "-R", `${repo.owner}/${repo.name}`,
        "--author", repo.botLogin, "--state", "open", "--json", PR_FIELDS,
      ], repo.org).catch((e) => {
        console.error(`gh pr list ${repo.owner}/${repo.name} failed: ${errText(e)}`);
        return "[]";
      });
      const rows = JSON.parse(out || "[]") as (Omit<BotPr, "repoId"> & { body: string })[];
      return rows
        .filter((r) => hasCyrusMarker(r.body))
        .map((r) => ({
          repoId: repo.id, number: r.number, title: r.title, url: r.url,
          baseRefName: r.baseRefName, headRefName: r.headRefName, createdAt: r.createdAt,
          reviewDecision: r.reviewDecision, mergeable: r.mergeable,
        }));
    }),
  );
  const prs = perRepo.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  cache.set(org ?? "*", { at: Date.now(), prs });
  return prs;
}

// gh auth switch is global to the Mac, so merges run one at a time.
let lock: Promise<unknown> = Promise.resolve();

export function mergePr(repo: Repo, number: number): Promise<{ ok: boolean; output: string }> {
  const [switchTo, merge, switchBack] = planMergeCommands(repo, number);
  const job = lock.then(async () => {
    const out: string[] = [];
    let ok = false;
    try {
      out.push(await gh(switchTo));
      out.push(await gh(merge));
      ok = true;
    } catch (e) {
      out.push(errText(e));
    } finally {
      try {
        out.push(await gh(switchBack));
      } catch (e) {
        ok = false;
        out.push(`FAILED to switch back to ${HOME_ACCOUNT}: ${errText(e)}`);
      }
    }
    cache.clear();
    runCache.clear();
    return { ok, output: out.filter(Boolean).join("\n") };
  });
  lock = job.catch(() => {});
  return job;
}

// Recent bot PRs in any state, for working out run status.
const runCache = new Map<string, { at: number; prs: RunPr[] }>();

export async function listRunPrs(org: string | null = null): Promise<RunPr[]> {
  const hit = runCache.get(org ?? "*");
  if (hit && Date.now() - hit.at < 30_000) return hit.prs;
  const perRepo = await Promise.all(
    reposFor(org).map(async (repo) => {
      const out = await gh([
        "gh", "pr", "list", "-R", `${repo.owner}/${repo.name}`, "--author", repo.botLogin,
        "--state", "all", "--limit", "30", "--json", "number,url,state,headRefName,body",
      ], repo.org).catch((e) => {
        console.error(`gh pr list ${repo.owner}/${repo.name} failed: ${errText(e)}`);
        return "[]";
      });
      const rows = JSON.parse(out || "[]") as (Omit<RunPr, "repoId"> & { body: string })[];
      return rows
        .filter((r) => hasCyrusMarker(r.body))
        .map((r) => ({ repoId: repo.id, number: r.number, url: r.url, state: r.state, headRefName: r.headRefName }));
    }),
  );
  const prs = perRepo.flat();
  runCache.set(org ?? "*", { at: Date.now(), prs });
  return prs;
}
