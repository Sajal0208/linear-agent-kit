import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { repoDir } from "./home";
import { githubUrl, missingRepos, prepareRepos, slug } from "./repos";
import type { Thread } from "./types";

vi.setConfig({ testTimeout: 60_000 }); // git can be slow to start

let base: string;
let source: string;
let remote: string;
const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const commit = (dir: string, file: string, text: string) => {
  writeFileSync(path.join(dir, file), text);
  git(dir, "add", ".");
  git(dir, "commit", "-qm", file);
  return git(dir, "rev-parse", "HEAD");
};
const thread = (over: Partial<Thread> = {}): Thread => ({
  id: "t1", kind: "chat", title: "x", status: "preparing", error: null, model: "claude-opus-5-6", effort: "low", mode: "ask",
  repos: [{ repoId: "web", branch: "agent/t1-x", base: "main", baseSha: null, pr: null }],
  dbTarget: null, review: null, archived: false, costUsd: 0, createdAt: "", updatedAt: "", ...over,
});

beforeEach(() => {
  base = realpathSync(mkdtempSync(path.join(tmpdir(), "agent-repos-")));
  remote = path.join(base, "github", "acme", "web.git");
  source = path.join(base, "checkout");
  mkdirSync(remote, { recursive: true });
  git(remote, "init", "-q", "--bare", "--initial-branch=main");
  mkdirSync(source);
  git(source, "init", "-q", "--initial-branch=main");
  commit(source, "a.txt", "one");
  git(source, "remote", "add", "origin", remote);
  git(source, "push", "-q", "origin", "main");
  git(source, "fetch", "-q", "origin");
  const config = path.join(base, "workspace.json");
  writeFileSync(config, JSON.stringify({ repos: [{ id: "web", label: "Web", owner: "acme", name: "web", base: "main", path: source }] }));
  vi.stubEnv("AGENT_HOME", path.join(base, "home"));
  vi.stubEnv("AGENT_WORKSPACE_CONFIG", config);
  vi.stubEnv("AGENT_GIT_ROOT", path.join(base, "github"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(base, { recursive: true, force: true });
});

describe("prepareRepos", () => {
  it("branches from the newest base on GitHub and leaves the checkout alone", async () => {
    // GitHub is ahead of the checkout, and the checkout has private work in progress.
    const other = path.join(base, "other");
    git(base, "clone", "-q", remote, other);
    const newest = commit(other, "b.txt", "two");
    git(other, "push", "-q", "origin", "main");
    git(source, "checkout", "-q", "-b", "private-work");
    const secret = commit(source, "wip.txt", "wip");
    writeFileSync(path.join(source, "a.txt"), "dirty");
    writeFileSync(path.join(source, ".git", "hooks", "post-checkout"), `#!/bin/sh\ntouch ${base}/hook-ran\n`, { mode: 0o755 });
    const before = [git(source, "status", "--porcelain"), git(source, "for-each-ref"), readFileSync(path.join(source, ".git", "config"), "utf8")];

    const { change } = await prepareRepos(thread(), ["web"]);
    const dir = repoDir("t1", "web");
    expect(change.repos?.[0].baseSha).toBe(newest);
    expect(git(dir, "rev-parse", "HEAD")).toBe(newest);
    expect(git(dir, "branch", "--show-current")).toBe("agent/t1-x");
    expect(git(dir, "remote", "get-url", "origin")).toBe(remote);
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(git(dir, "config", "core.hooksPath")).toBe("/dev/null");
    expect(() => git(dir, "cat-file", "-e", secret)).toThrow();
    expect(existsSync(path.join(base, "hook-ran"))).toBe(false);
    expect([git(source, "status", "--porcelain"), git(source, "for-each-ref"), readFileSync(path.join(source, ".git", "config"), "utf8")]).toEqual(before);
  });

  it("checks out a pull request and compares from where it started", async () => {
    const start = git(source, "rev-parse", "main");
    git(source, "checkout", "-q", "-b", "feature");
    const head = commit(source, "feature.txt", "f");
    git(source, "push", "-q", "origin", "HEAD:refs/pull/7/head");
    git(source, "checkout", "-q", "main");
    commit(source, "later.txt", "l");
    git(source, "push", "-q", "origin", "main");

    const review = { repoId: "web", number: 7, title: "F", url: "https://github.com/acme/web/pull/7", headSha: "old" };
    const { change } = await prepareRepos(thread({ kind: "review", review }), ["web"]);
    expect(change.review?.headSha).toBe(head);
    expect(change.repos?.[0].baseSha).toBe(start);
    expect(existsSync(path.join(repoDir("t1", "web"), "feature.txt"))).toBe(true);
  });

  it("explains a failed fetch, and works on the next try", async () => {
    vi.stubEnv("AGENT_GIT_ROOT", path.join(base, "nowhere"));
    await expect(prepareRepos(thread(), ["web"])).rejects.toThrow(/Could not fetch acme\/web \(main\): .*nowhere/);
    vi.stubEnv("AGENT_GIT_ROOT", path.join(base, "github"));
    await expect(prepareRepos(thread(), ["web"])).resolves.toBeTruthy();
  });

  it("waits for every clone before it reports a failure, and lists samples", async () => {
    commit(source, ".env.example", "A=1");
    git(source, "push", "-q", "origin", "main");
    const two = thread({ repos: [...thread().repos, { repoId: "gone", branch: "b", base: "main", baseSha: null, pr: null }] });
    await expect(prepareRepos(two, ["web", "gone"])).rejects.toThrow(/no longer/);
    expect(existsSync(path.join(repoDir("t1", "web"), ".env.example"))).toBe(true); // finished, not still being written
    expect(missingRepos(two)).toEqual(["gone"]);
    writeFileSync(path.join(repoDir("t1", "web"), "left-over.txt"), "x");
    const { samples } = await prepareRepos(two, ["web"]);
    expect(samples).toEqual(["web/.env.example"]);
    expect(existsSync(path.join(repoDir("t1", "web"), "left-over.txt"))).toBe(false);
  });

  it("explains a repo that left the config", async () => {
    await expect(prepareRepos(thread({ repos: [{ repoId: "gone", branch: "b", base: "main", baseSha: null, pr: null }] }), ["gone"])).rejects.toThrow("no longer");
  });
});

describe("names", () => {
  it("makes branch-safe slugs", () => {
    expect(slug("Fix: the LOGIN page (again)!")).toBe("fix-the-login-page-again");
    expect(slug("???")).toBe("work");
    expect(slug("a".repeat(31) + " b")).toBe("a".repeat(31));
  });

  it("keeps ssh or https and drops a token", () => {
    expect(githubUrl("git@github.com:acme/web.git", "acme", "web")).toBe("git@github.com:acme/web.git");
    expect(githubUrl("https://x:ghp_1@github.com/acme/web", "acme", "web")).toBe("https://github.com/acme/web.git");
    expect(githubUrl("", "acme", "web")).toBe("https://github.com/acme/web.git");
  });
});
