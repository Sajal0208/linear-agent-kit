// Shared by the git and pull request tests. Nothing else imports this.
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { vi } from "vitest";
import { program } from "./git";
import { repoDir } from "./home";
import { openPullRequest, type Deps, type Overrides, type PrInput } from "./pr";
import { addThread } from "./store";
import type { Thread } from "./types";

const run = promisify(execFile);
/** The server reads clones only under the macOS sandbox. Elsewhere it refuses, so there is nothing to test. */
export const onMac = process.platform === "darwin";
export const BRANCH = "agent/t1-fix";

/** Git as the agent would run it. Async, so tests can run side by side. */
export async function gitIn(cwd: string, ...args: string[]): Promise<string> {
  const job = run(program("git"), ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], {
    cwd,
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" },
  });
  job.child.stdin?.end();
  return (await job).stdout.trim();
}

const putIn = (dir: string) => (name: string, text: string | Buffer) => {
  mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  writeFileSync(path.join(dir, name), text);
};

export type Template = { root: string; base: string; clone: string; bare: string };

/** One clone and one remote that every test copies. Also points AGENT_HOME and the config at a temp folder. */
export async function makeTemplate(): Promise<Template> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "agent-git-")));
  vi.stubEnv("AGENT_HOME", path.join(root, "home"));
  vi.stubEnv("AGENT_WORKSPACE_CONFIG", path.join(root, "config.json"));
  vi.stubEnv("AGENT_PR_REPOS", "");
  writeFileSync(path.join(root, "config.json"), JSON.stringify({
    repos: [
      { id: "web", label: "Web", owner: "acme", name: "web", base: "main", path: root },
      { id: "api", label: "Api", owner: "globex", name: "api", base: "main", path: root },
    ],
  }));
  const clone = path.join(root, "template");
  const bare = path.join(root, "template.git");
  mkdirSync(clone);
  await gitIn(clone, "init", "-q", "-b", "main");
  const put = putIn(clone);
  put("a.txt", "one\ntwo\nthree\n");
  put("old.txt", Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n") + "\n");
  put("gone.txt", "bye\n");
  put("dir/x.txt", "x\n");
  put(".gitignore", "ignored.txt\n");
  put(".github/workflows/ci.yml", "on: push\n");
  await gitIn(clone, "add", "-A");
  await gitIn(clone, "commit", "-qm", "base");
  const base = await gitIn(clone, "rev-parse", "HEAD");
  await gitIn(root, "clone", "-q", "--bare", clone, bare);
  await gitIn(clone, "checkout", "-qb", BRANCH);
  return { root, base, clone, bare };
}

export function dropTemplate(t: Template): void {
  vi.unstubAllEnvs();
  rmSync(t.root, { recursive: true, force: true });
}

let count = 0;

/** A private copy of the clone for one test. */
export function copyClone(t: Template) {
  const root = path.join(t.root, `case${++count}`);
  const clone = path.join(root, "clone");
  cpSync(t.clone, clone, { recursive: true });
  return { root, clone, base: t.base, put: putIn(clone), sh: (...args: string[]) => gitIn(clone, ...args) };
}

/** A saved thread with its own clone, remote and fake `gh`. */
export async function copyThread(t: Template, over: Partial<Thread> = {}) {
  const id = `t${++count}`;
  const clone = repoDir(id, "web");
  const bare = path.join(t.root, `${id}.git`);
  cpSync(t.clone, clone, { recursive: true });
  cpSync(t.bare, bare, { recursive: true });
  const prs: { number: number; url: string; isDraft: boolean; isCrossRepository: boolean; title: string; body: string }[] = [];
  const calls: { args: string[]; input?: string }[] = [];
  const deps: Deps = {
    async gh(args, input) {
      calls.push({ args, input });
      if (args[1] === "list") return JSON.stringify(prs);
      const title = args.find((a) => a.startsWith("--title="))?.slice(8);
      if (args[1] === "view") return JSON.stringify(prs.find((p) => String(p.number) === args[2]));
      if (args[1] === "edit") {
        Object.assign(prs.find((p) => String(p.number) === args[2])!, title === undefined ? {} : { title }, input === undefined ? {} : { body: input });
        return "";
      }
      const pr = { title: title!, body: input!, number: 7, url: "https://github.com/acme/web/pull/7", isDraft: args.includes("--draft"), isCrossRepository: false };
      prs.push(pr);
      return `${pr.url}\n`;
    },
    remoteUrl: () => bare,
  };
  const save = (change: Partial<Thread> = {}) =>
    addThread({
      id, kind: "chat", title: "x", status: "idle", error: null, model: "claude-opus-5-6", effort: "low", mode: "ask",
      repos: [{ repoId: "web", branch: BRANCH, base: "main", baseSha: t.base, pr: null }],
      dbTarget: null, review: null, archived: false, costUsd: 0, createdAt: "", updatedAt: "", ...over, ...change,
    });
  await save();
  return {
    id, clone, bare, base: t.base, deps, calls, prs, save,
    root: path.join(t.root, id),
    put: putIn(clone),
    sh: (...args: string[]) => gitIn(clone, ...args),
    remote: (...args: string[]) => gitIn(bare, ...args),
    creates: () => calls.filter((c) => c.args[1] === "create"),
    edits: () => calls.filter((c) => c.args[1] === "edit"),
    /** As the agent's tool by default; pass `person` for a click in the panel. */
    open: (input: Partial<PrInput> = {}, person: Overrides | null = null, d: Deps = deps) =>
      openPullRequest({ threadId: id, repoId: "web", title: "Fix it", body: "Because.", draft: false, ...input }, person, d),
  };
}
