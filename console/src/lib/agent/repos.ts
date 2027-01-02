import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { workspaceRepos } from "./config";
import { gitEnv } from "./env";
import { AgentError } from "./guard";
import { ensureDir, repoDir, workDir } from "./home";
import { ENV_SAMPLES } from "./policy";
import type { Thread, ThreadRepo } from "./types";

const exec = promisify(execFile);

/** Git run by this server, with hooks off and the machine's own login. Never used inside the agent. */
export async function hostGit(dir: string, args: string[], signal?: AbortSignal): Promise<string> {
  const { stdout } = await exec("git", ["-C", dir, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], {
    env: gitEnv() as NodeJS.ProcessEnv,
    timeout: 300_000,
    maxBuffer: 20_000_000,
    signal,
  });
  return stdout.trim();
}

/** The line of git's output that says what went wrong. */
function reason(e: unknown): string {
  const lines = String((e as { stderr?: string }).stderr || (e as Error).message).trim().split("\n");
  return (lines.find((l) => /^(fatal|error|ERROR|remote): *\S/.test(l)) ?? lines.at(-1) ?? "").slice(0, 400);
}

export function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/, "") || "work";
}

/**
 * The GitHub address in the form the owner's checkout uses (ssh or https), since that is the one their login works with.
 * A token inside the address is dropped.
 */
export function githubUrl(from: string, owner: string, name: string): string {
  const ssh = /^(?:ssh:\/\/)?git@github\.com[:/]/i.test(from);
  return ssh ? `git@github.com:${owner}/${name}.git` : `https://github.com/${owner}/${name}.git`;
}

type Repo = ReturnType<typeof workspaceRepos>[number];

async function address(repo: Repo): Promise<string> {
  // For tests: a folder that stands in for github.com.
  if (process.env.AGENT_GIT_ROOT) return `${process.env.AGENT_GIT_ROOT}/${repo.owner}/${repo.name}.git`;
  return githubUrl(await hostGit(repo.path, ["remote", "get-url", "origin"]).catch(() => ""), repo.owner, repo.name);
}

/**
 * Makes one clone. The owner's checkout only gives its copy of the base branch, to save a download.
 * A plain `git clone --local` would share object files with it and bring along unpushed branches and stashes.
 */
async function prepareRepo(thread: Thread, entry: ThreadRepo, signal?: AbortSignal): Promise<{ repo: ThreadRepo; headSha: string; samples: string[] }> {
  const repo = workspaceRepos().find((r) => r.id === entry.repoId);
  if (!repo) throw new AgentError(`Repo "${entry.repoId}" is no longer in config/workspace.local.json.`);
  const dir = repoDir(thread.id, entry.repoId);
  await rm(dir, { recursive: true, force: true });
  await ensureDir(dir);
  const run = (...args: string[]) => hostGit(dir, args, signal);

  const baseRef = `refs/remotes/origin/${entry.base}`;
  await run("init", "--quiet", "--template=", `--initial-branch=${entry.branch}`);
  for (const key of ["user.name", "user.email"]) {
    const value = await hostGit(repo.path, ["config", "--get", key]).catch(() => "");
    await run("config", key, value || (key === "user.name" ? "Agent" : "agent@localhost"));
  }
  await run("config", "core.hooksPath", "/dev/null");
  await run("config", "gc.auto", "0");
  await run("fetch", "--quiet", "--no-tags", repo.path, `+${baseRef}:${baseRef}`).catch(() => {});
  await run("remote", "add", "origin", await address(repo));

  const pr = thread.review?.number;
  try {
    await run("fetch", "--quiet", "--no-tags", "origin", `+refs/heads/${entry.base}:${baseRef}`, ...(pr ? [`+refs/pull/${pr}/head:refs/remotes/origin/pr/${pr}`] : []));
  } catch (e) {
    signal?.throwIfAborted();
    throw new AgentError(`Could not fetch ${pr ? `pull request #${pr} of ` : ""}${repo.owner}/${repo.name} (${entry.base}): ${reason(e)}`, 502);
  }
  await run("checkout", "--quiet", "--no-track", "-B", entry.branch, pr ? `refs/remotes/origin/pr/${pr}` : baseRef);
  const headSha = await run("rev-parse", "HEAD");
  // A pull request is compared with the commit it grew from, not with newer work on its base.
  const baseSha = pr ? await run("merge-base", "HEAD", baseRef).catch(() => run("rev-parse", baseRef)) : headSha;
  // Listed now, before the agent can touch the clone. Plain files only: a link could lead to a real .env.
  const files = (await run("ls-tree", "-r", "-z", "HEAD")).split("\0").flatMap((l) => /^100\d+ blob \S+\t(.+)$/.exec(l)?.[1] ?? []);
  const samples = files.filter((f) => ENV_SAMPLES.some((w) => path.posix.basename(f) === `.env.${w}`)).map((f) => path.join(entry.repoId, f));
  return { repo: { ...entry, baseSha }, headSha, samples };
}

/** Repos of the thread whose clone is gone, for example because someone deleted it. */
export function missingRepos(thread: Thread): string[] {
  return thread.repos.map((r) => r.repoId).filter((id) => !existsSync(`${repoDir(thread.id, id)}/.git/HEAD`));
}

/** Clones the given repos of the thread, and leaves its others alone. Each starts from nothing, so a retry is clean. */
export async function prepareRepos(thread: Thread, ids: string[], signal?: AbortSignal): Promise<{ change: Partial<Thread>; samples: string[] }> {
  await ensureDir(workDir(thread.id));
  // All of them end before this does: a clone still running would write into the next try.
  const all = await Promise.allSettled(thread.repos.filter((r) => ids.includes(r.repoId)).map((r) => prepareRepo(thread, r, signal)));
  const failed = all.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
  const done = all.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const head = done.find((d) => d.repo.repoId === thread.review?.repoId)?.headSha;
  return {
    change: {
      repos: thread.repos.map((r) => done.find((d) => d.repo.repoId === r.repoId)?.repo ?? r),
      // The review talks about the commit that was checked out, also when the pull request moved since.
      ...(thread.review && head ? { review: { ...thread.review, headSha: head } } : {}),
    },
    samples: done.flatMap((d) => d.samples),
  };
}

/**
 * Parts of a clone that commands may not write: they can make git run a program,
 * and this server runs git in the clone outside the sandbox.
 */
export function gitControlPaths(dir: string): string[] {
  return ["config", "config.worktree", "commondir", "hooks", "info", "modules", "worktrees", "objects/info"].map((p) => `${dir}/.git/${p}`);
}
