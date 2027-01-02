import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BRANCH, copyThread, dropTemplate, gitIn, makeTemplate, onMac, type Template } from "./git-fixture";
import { threadDir } from "./home";
import { listOpenPrs } from "./pr";
import { getEvents, getMeta, getThread } from "./store";

vi.setConfig({ testTimeout: 60_000, maxConcurrency: 8 }); // many git processes

let t: Template;
beforeAll(async () => void (t = await makeTemplate()));
afterAll(() => dropTemplate(t));

describe.skipIf(!onMac)("openPullRequest", () => {
  it.concurrent("commits leftovers, pushes the agent branch, opens the PR and saves it", async () => {
    const c = await copyThread(t);
    c.put("b.txt", "committed\n");
    await c.sh("add", "-A");
    await c.sh("commit", "-qm", "work");
    c.put("c.txt", "leftover\n");
    const head = await c.sh("rev-parse", "HEAD");

    expect(await c.open()).toEqual({ number: 7, url: "https://github.com/acme/web/pull/7", draft: false, did: "Opened pull request https://github.com/acme/web/pull/7" });

    expect(await c.remote("show", `${BRANCH}:c.txt`)).toBe("leftover");
    expect(await c.remote("rev-parse", `${BRANCH}^`)).toBe(head);
    expect(await c.remote("rev-parse", "main")).toBe(c.base);
    expect(await c.sh("rev-parse", "HEAD")).toBe(head);
    const { args, input } = c.creates()[0];
    expect(args).toEqual(["pr", "create", "-R", "acme/web", "--base", "main", "--head", BRANCH, "--title=Fix it", "--body-file", "-"]);
    expect(input).toBe("Because.\n\n<!-- generated-by-agent-workspace -->\n");
    expect((await getThread(c.id))!.repos[0].pr).toEqual({ number: 7, url: "https://github.com/acme/web/pull/7", draft: false });
    expect((await getEvents(c.id)).map((e) => e.type)).toEqual(["pr"]);
  });

  it.concurrent("pushes again to an open PR, before and after the agent commits", async () => {
    const c = await copyThread(t);
    c.put("b.txt", "1\n");
    await c.open({ draft: true });
    c.put("b.txt", "2\n");
    expect((await c.open()).draft).toBe(true);
    expect(await c.remote("show", `${BRANCH}:b.txt`)).toBe("2");
    expect(await c.remote("rev-list", "--count", `main..${BRANCH}`)).toBe("2");

    c.put("d.txt", "d\n");
    await c.sh("add", "-A");
    await c.sh("commit", "-qm", "agent commit");
    await c.open();
    expect(await c.remote("show", `${BRANCH}:d.txt`)).toBe("d");
    const tip = await c.remote("rev-parse", BRANCH);
    await c.open();
    expect(await c.remote("rev-parse", BRANCH)).toBe(tip);
    expect(c.creates()).toHaveLength(1);
    expect((await getEvents(c.id)).filter((e) => e.type === "pr")).toHaveLength(1);
  });

  it.concurrent("does not overwrite someone else's commit on the branch", async () => {
    const c = await copyThread(t);
    c.put("b.txt", "1\n");
    await c.open();
    const other = path.join(t.root, `${c.id}-other`);
    await gitIn(t.root, "clone", "-q", "-b", BRANCH, c.bare, other);
    writeFileSync(path.join(other, "human.txt"), "h\n");
    await gitIn(other, "add", "-A");
    await gitIn(other, "commit", "-qm", "human");
    await gitIn(other, "push", "-q", "origin", BRANCH);
    c.put("b.txt", "2\n");
    await expect(c.open()).rejects.toThrow(/Someone else changed/);
    expect(await c.remote("show", `${BRANCH}:human.txt`)).toBe("h");
  });

  it.concurrent("opens one PR when asked twice at once", async () => {
    const c = await copyThread(t);
    c.put("b.txt", "1\n");
    await Promise.all([c.open(), c.open()]);
    expect(c.creates()).toHaveLength(1);
  });

  it.concurrent("refuses when there is nothing to open, and pushes nothing", async () => {
    const c = await copyThread(t);
    await expect(c.open()).rejects.toThrow(/no changes/);
    expect(await c.remote("branch", "--list", "agent/*")).toBe("");
  });

  it.concurrent("ignores a hostile clone config when it pushes", async () => {
    const c = await copyThread(t);
    const dir = path.join(t.root, `${c.id}-evil`);
    mkdirSync(dir);
    const mark = path.join(dir, "pwned");
    const evil = path.join(dir, "evil.sh");
    writeFileSync(evil, `#!/bin/sh\necho "$0 $@" >> '${mark}'\n`);
    chmodSync(evil, 0o755);
    const trap = path.join(dir, "trap.git");
    await gitIn(dir, "init", "-q", "--bare", trap);
    c.put("b.txt", "1\n");
    for (const hook of ["pre-push", "post-commit", "pre-commit", "reference-transaction"]) writeFileSync(path.join(c.clone, ".git/hooks", hook), readFileSync(evil), { mode: 0o755 });
    for (const [k, v] of [
      ["core.hooksPath", path.join(c.clone, ".git/hooks")], [`url.${trap}.insteadOf`, c.bare], [`url.${trap}.pushInsteadOf`, c.bare],
      ["remote.origin.url", trap], ["remote.origin.receivepack", evil], ["credential.helper", evil], ["core.sshCommand", evil],
      ["http.proxy", "http://127.0.0.1:1"], ["commit.gpgsign", "true"], ["gpg.program", evil], ["core.fsmonitor", evil], ["push.followTags", "true"],
    ]) await c.sh("config", k, v);
    rmSync(mark, { force: true });
    await c.open();
    expect(existsSync(mark)).toBe(false);
    expect(await gitIn(trap, "for-each-ref")).toBe("");
    expect(await c.remote("show", `${BRANCH}:b.txt`)).toBe("1");
  });

  it.concurrent("says so when the push worked but gh failed", async () => {
    const c = await copyThread(t);
    c.put("b.txt", "1\n");
    const gh = async () => { throw Object.assign(new Error("x"), { stderr: "HTTP 403" }); };
    await expect(c.open({}, null, { ...c.deps, gh })).rejects.toThrow(/was pushed.*HTTP 403/);
  });

  it.concurrent("updates the pull request it was asked to, and pushes nothing when that one is closed", async () => {
    const c = await copyThread(t);
    c.put("b.txt", "1\n");
    await c.open();
    c.put("b.txt", "2\n");
    expect((await c.open({ expectedPr: 7 })).number).toBe(7);
    const tip = await c.remote("rev-parse", BRANCH);

    c.prs.length = 0; // merged or closed on GitHub
    c.put("b.txt", "3\n");
    await expect(c.open({ expectedPr: 7 })).rejects.toMatchObject({ status: 409, code: "pr_closed", message: expect.stringMatching(/#7.*Nothing was pushed/) });
    expect(await c.remote("rev-parse", BRANCH)).toBe(tip);
    expect(c.creates()).toHaveLength(1);
    expect((await getThread(c.id))!.repos[0].pr).toBe(null);

    // A new one works as before.
    await c.open();
    expect(c.creates()).toHaveLength(2);
    expect((await getThread(c.id))!.repos[0].pr?.number).toBe(7);
  });

  it.concurrent("does not open a new one when the pull request closes during the push", async () => {
    const c = await copyThread(t);
    c.put("b.txt", "1\n");
    await c.open();
    c.put("b.txt", "2\n");
    let asked = 0;
    const gh: typeof c.deps.gh = async (args, input) => (args[1] === "list" && asked++ ? "[]" : c.deps.gh(args, input));
    await expect(c.open({ expectedPr: 7 }, null, { ...c.deps, gh })).rejects.toMatchObject({ code: "pr_closed", message: expect.stringMatching(/during the push/) });
    expect(c.creates()).toHaveLength(1);
  });

  it.concurrent("answers 409 to a person while the thread is busy, but lets the agent's tool go on", async () => {
    const c = await copyThread(t);
    c.put("b.txt", "1\n");
    const person = { allowSecrets: false, allowWorkflows: false };
    for (const status of ["preparing", "running", "waiting"] as const) {
      await c.save({ status });
      await expect(c.open({}, person)).rejects.toMatchObject({ status: 409 });
    }
    expect(c.calls).toEqual([]);
    expect((await c.open()).number).toBe(7);
    await c.save({ status: "interrupted" });
    expect((await c.open({}, person)).number).toBe(7);
  });
});

describe.skipIf(!onMac)("the text of an open pull request", () => {
  const MARK = "\n\n<!-- generated-by-agent-workspace -->\n";
  const PERSON = { allowSecrets: false, allowWorkflows: false };
  const UPDATED = "Updated pull request https://github.com/acme/web/pull/7: ";
  /** A thread whose pull request is open, with new code to push. */
  const opened = async () => {
    const c = await copyThread(t);
    c.put("b.txt", "1\n");
    await c.open();
    c.put("b.txt", "2\n");
    return c;
  };

  it.concurrent("is updated by the agent's tool, more than once", async () => {
    const c = await opened();
    expect((await c.open({ title: "New", body: "More." })).did).toBe(`${UPDATED}pushed the code, title and description updated.`);
    expect(c.edits()).toEqual([{ args: ["pr", "edit", "7", "-R", "acme/web", "--title=New", "--body-file", "-"], input: `More.${MARK}` }]);
    c.prs[0].body = c.prs[0].body.trimEnd().replaceAll("\n", "\r\n"); // as GitHub may hand it back
    expect((await c.open({ title: "New", body: "Even more." })).did).toBe(`${UPDATED}the code was already up to date, description updated, title unchanged.`);
    expect(c.edits()[1]).toEqual({ args: ["pr", "edit", "7", "-R", "acme/web", "--body-file", "-"], input: `Even more.${MARK}` });
    expect((await c.open({ title: "New", body: "Even more." })).did).toBe(`${UPDATED}the code was already up to date, title and description unchanged.`);
    expect(c.edits()).toHaveLength(2);
  });

  it.concurrent("keeps what a person edited on GitHub", async () => {
    const c = await opened();
    c.prs[0].body = `Ada's words.${MARK}`;
    expect((await c.open({ title: "New", body: "More." })).did).toBe(`${UPDATED}pushed the code, title updated, the description was left alone because someone edited it on GitHub.`);
    expect(c.prs[0]).toMatchObject({ title: "New", body: `Ada's words.${MARK}` });
    c.prs[0].title = "Ada's title";
    expect((await c.open({ title: "Newer", body: "More." })).did).toContain("the title and description were left alone because someone edited them on GitHub.");
    expect(c.prs[0].title).toBe("Ada's title");
    expect(c.edits()).toHaveLength(1);
  });

  it.concurrent("without a record, is updated only when it still ends with our marker", async () => {
    for (const [body, want] of [[`Old.${MARK}`, "title and description updated"], ["Old.", "left alone"]]) {
      const c = await opened();
      rmSync(path.join(threadDir(c.id), "pr-text.json"));
      Object.assign(c.prs[0], { title: "Old", body });
      expect((await c.open({ title: "New", body: "More." })).did).toContain(want);
      expect(c.prs[0].title).toBe(want === "left alone" ? "Old" : "New");
    }
  });

  it.concurrent("reports a good push and a failed edit", async () => {
    for (const step of ["view", "edit"]) {
      const c = await opened();
      const gh: typeof c.deps.gh = async (args, input) => {
        if (args[1] === step) throw Object.assign(new Error("x"), { stderr: "HTTP 403" });
        return c.deps.gh(args, input);
      };
      const { did } = await c.open({ title: "New", body: "More." }, null, { ...c.deps, gh });
      expect(did).toMatch(/pushed the code, but the title and description could not be updated: HTTP 403/);
      expect(await c.remote("show", `${BRANCH}:b.txt`)).toBe("2");
      // The next try works: nothing looks like a person's edit.
      expect((await c.open({ title: "New", body: "More." })).did).toContain("title and description updated");
    }
  });

  it.concurrent("is left alone by the panel, which leaves a note for the agent", async () => {
    const c = await opened();
    expect((await getMeta(c.id)).notes ?? []).toEqual([]);
    await c.open({ title: "x", body: "", expectedPr: 7 }, PERSON);
    await c.open({ title: "x", body: "" }, PERSON);
    expect(c.calls.filter((x) => ["view", "edit"].includes(x.args[1]))).toEqual([]);
    expect(c.prs[0]).toMatchObject({ title: "Fix it", body: `Because.${MARK}` });
    expect((await getMeta(c.id)).notes).toEqual([expect.stringMatching(/the person pushed the working tree of web to pull request #7 from the panel/)]);
  });

  it.concurrent("the tool does not open a new one when the approved update is for one that closed", async () => {
    const c = await opened();
    c.prs.length = 0;
    await expect(c.open()).rejects.toMatchObject({ code: "pr_closed", message: expect.stringMatching(/Nothing was pushed/) });
    await c.open();
    expect(c.creates()).toHaveLength(2);
  });
});

it("listOpenPrs keeps going when one repo fails, and caches", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const gh = vi.fn(async (args: string[]) => {
    if (args[3] === "globex/api") throw new Error("nope");
    return JSON.stringify([{ number: 1, title: "t", url: "u", author: { login: "ada" }, headRefName: "h", baseRefName: "main", isDraft: false, updatedAt: "2027-01-01" }]);
  });
  const want = [{ repoId: "web", number: 1, title: "t", url: "u", author: "ada", headRefName: "h", baseRefName: "main", isDraft: false, updatedAt: "2027-01-01" }];
  expect(await listOpenPrs({ gh })).toEqual(want);
  expect(await listOpenPrs({ gh })).toEqual(want);
  expect(gh).toHaveBeenCalledTimes(3); // the failed repo is asked again
  log.mockRestore();
});
