import { mkdirSync, renameSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { keyCookie } from "./access";
import { POST as prRoute } from "@/app/api/threads/[id]/pr/route";
import { BRANCH, copyThread, dropTemplate, makeTemplate, onMac, type Template } from "./git-fixture";
import { assertPostAllowed, findRepo, isSecretFile, realDeps, secretIn, type PushRefused } from "./pr";
import { githubToolList } from "./tools";

vi.setConfig({ testTimeout: 60_000, maxConcurrency: 8 }); // many git processes

// Built from parts, so this file does not look like it holds keys.
const KEY = "gh" + "p_" + "a".repeat(36);
const AWS = "AKIA" + "ABCDEFGHIJKLMNOP";
const NO = { allowSecrets: false, allowWorkflows: false };

let t: Template;
beforeAll(async () => void (t = await makeTemplate()));
afterAll(() => dropTemplate(t));

/** The tool and the route use the real settings, so point those at this test's remote. */
function useFakes(c: Case) {
  vi.spyOn(realDeps, "remoteUrl").mockImplementation(c.deps.remoteUrl);
  vi.spyOn(realDeps, "gh").mockImplementation(c.deps.gh);
}

type Case = Awaited<ReturnType<typeof copyThread>>;
const refusal = async (c: Case, person: typeof NO | null = null) => {
  const e = await c.open({}, person).then(() => null, (err: PushRefused) => err);
  expect(await c.remote("branch", "--list", "agent/*")).toBe("");
  expect(c.calls).toEqual([]);
  return e!;
};

describe.skipIf(!onMac)("secrets", () => {
  it.concurrent.each<[string, (c: Case) => unknown, object]>([
    ["an added key", (c) => c.put("a.txt", `one\ntwo\n${AWS}\nthree\n`), { path: "a.txt", line: 3, kind: "an AWS key" }],
    ["an .env file", (c) => c.put("app/.env.production", "A=1\n"), { path: "app/.env.production", line: null, kind: "a secrets file" }],
    ["a private key", (c) => c.put("x.txt", "-----BEGIN RSA " + "PRIVATE KEY-----\n"), { path: "x.txt", line: 1, kind: "a private key" }],
    ["a key in a binary file", (c) => c.put("x.bin", `\0\0${KEY}\n`), { path: "x.bin", line: 1, kind: "a token or key" }],
    ["a key behind a line that looks like a header", (c) => c.put("x.txt", `++ b/fake\n@@ -1 +9 @@\n${KEY}\n`), { path: "x.txt", line: 3, kind: "a token or key" }],
    ["a key that a later commit removed", async (c) => {
      c.put("k.txt", `${KEY}\n`);
      await c.sh("add", "-A");
      await c.sh("commit", "-qm", "oops");
      c.put("k.txt", "clean\n");
      await c.sh("commit", "-qam", "remove");
    }, { path: "k.txt", line: 1, kind: "a token or key" }],
    ["a key in a commit message", async (c) => {
      c.put("k.txt", "k\n");
      await c.sh("add", "-A");
      await c.sh("commit", "-qm", KEY);
    }, { path: "a commit message", line: null, kind: "a token or key" }],
  ])("refuses %s", async (_, make, match) => {
    const c = await copyThread(t);
    await make(c);
    const e = await refusal(c);
    expect(e).toMatchObject({ status: 422, code: "secrets", matches: [match] });
    expect(JSON.stringify([e.message, e.matches])).not.toMatch(/a{36}|AKIA/);
  });

  it.concurrent("refuses a secret in the body", async () => {
    const c = await copyThread(t);
    c.put("b.txt", "1\n");
    await expect(c.open({ body: KEY })).rejects.toMatchObject({ code: "secrets", matches: [{ path: "the title or body", line: null }] });
    expect(await c.remote("branch", "--list", "agent/*")).toBe("");
  });

  it.concurrent("lets a person allow them, without allowing workflows", async () => {
    const c = await copyThread(t);
    c.put("k.txt", `${KEY}\n`);
    c.put(".github/workflows/new.yml", "on: push\n");
    expect((await refusal(c, NO)).code).toBe("secrets");
    expect((await refusal(c, { ...NO, allowSecrets: true })).code).toBe("workflows");
    await c.open({}, { allowSecrets: true, allowWorkflows: true });
    expect(await c.remote("show", `${BRANCH}:k.txt`)).toBe(KEY);
  });
});

describe.skipIf(!onMac)("workflow files", () => {
  it.concurrent.each<[string, (c: Case) => unknown]>([
    ["edited", (c) => c.put(".github/workflows/ci.yml", "on: pull_request\n")],
    ["added as an action", (c) => c.put(".github/actions/x/action.yml", "name: x\n")],
    ["moved away", (c) => {
      mkdirSync(path.join(c.clone, "docs"));
      renameSync(path.join(c.clone, ".github/workflows/ci.yml"), path.join(c.clone, "docs/ci.yml"));
    }],
    ["added, then removed by a later commit", async (c) => {
      c.put(".github/workflows/tmp.yml", "on: push\n");
      await c.sh("add", "-A");
      await c.sh("commit", "-qm", "one");
      await c.sh("rm", "-q", ".github/workflows/tmp.yml");
      c.put("b.txt", "1\n");
    }],
  ])("refuses when one is %s", async (_, make) => {
    const c = await copyThread(t);
    await make(c);
    expect(await refusal(c)).toMatchObject({ status: 422, code: "workflows", message: expect.stringContaining(".github/") });
  });

  it.concurrent("lets a person allow them, without allowing secrets", async () => {
    const c = await copyThread(t);
    c.put(".github/workflows/ci.yml", "on: pull_request\n");
    c.put("README.github/workflows/x.md", "fine\n");
    await c.open({}, { ...NO, allowWorkflows: true });
    expect(await c.remote("show", `${BRANCH}:.github/workflows/ci.yml`)).toBe("on: pull_request");
    c.put("k.txt", `${KEY}\n`);
    await expect(c.open({}, { ...NO, allowWorkflows: true })).rejects.toMatchObject({ code: "secrets" });
  });

  it("the tool cannot allow them and points to the panel", async () => {
    const c = await copyThread(t);
    useFakes(c);
    c.put(".github/workflows/ci.yml", "on: pull_request\n");
    const args = { repoId: "web", title: "T", body: "", draft: false, allowWorkflows: true, allowSecrets: true };
    const res = await githubToolList(c.id)[0].handler(args as never, {});
    expect(res.isError).toBe(true);
    expect(JSON.stringify(res.content)).toMatch(/Ask the person to open the pull request from the panel/);
    expect(await c.remote("branch", "--list", "agent/*")).toBe("");
  });
});

describe.skipIf(!onMac)("the PR route", () => {
  const post = (id: string, over = {}) =>
    prRoute(
      new Request("http://localhost:3000/x", {
        method: "POST",
        headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", cookie: keyCookie().split(";")[0] },
        body: JSON.stringify({ repoId: "web", title: "T", body: "", draft: false, ...over }),
      }),
      { params: Promise.resolve({ id }) },
    );

  it("answers 422 with a code, and 409 while busy", async () => {
    const c = await copyThread(t);
    useFakes(c);
    c.put(".github/workflows/ci.yml", "on: pull_request\n");
    let res = await post(c.id);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: expect.any(String), code: "workflows" });
    c.put("k.txt", `ok\n${KEY}\n`);
    res = await post(c.id, { allowWorkflows: true });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: expect.any(String), code: "secrets", matches: [{ path: "k.txt", line: 2, kind: "a token or key" }] });
    await c.save({ status: "running" });
    expect((await post(c.id, { allowWorkflows: true, allowSecrets: true })).status).toBe(409);
    await c.save({ status: "idle" });
    res = await post(c.id, { allowWorkflows: true, allowSecrets: true });
    expect(await res.json()).toEqual({ pr: { number: 7, url: "https://github.com/acme/web/pull/7", draft: false } });
    c.prs.length = 0;
    res = await post(c.id, { allowWorkflows: true, allowSecrets: true, expectedPr: 7 });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: expect.any(String), code: "pr_closed" });
  });
});

it.concurrent("refuses other branches and review threads", async () => {
  const c = await copyThread(t);
  c.put("b.txt", "1\n");
  for (const branch of ["main", "feature/x"]) {
    await c.save({ repos: [{ repoId: "web", branch, base: "main", baseSha: c.base, pr: null }] });
    await expect(c.open()).rejects.toThrow(/Refusing to push/);
  }
  await c.save({ kind: "review" });
  await expect(c.open()).rejects.toThrow(/review thread/);
  expect(await c.remote("for-each-ref", "--format=%(refname)")).toBe("refs/heads/main");
});

// These change the environment, so they do not run beside the others.
describe("one at a time", () => {
  it("refuses repos outside AGENT_PR_REPOS, and ignores case and spaces", async () => {
    const c = await copyThread(t);
    c.put("b.txt", "1\n");
    vi.stubEnv("AGENT_PR_REPOS", "globex/api");
    await expect(c.open()).rejects.toThrow(/AGENT_PR_REPOS/);
    expect(await c.remote("branch", "--list", "agent/*")).toBe("");
    vi.stubEnv("AGENT_PR_REPOS", " Acme/Web , x/y");
    expect(() => assertPostAllowed(findRepo("web"))).not.toThrow();
    expect(() => assertPostAllowed(findRepo("api"))).toThrow();
    vi.stubEnv("AGENT_PR_REPOS", "");
  });

  it("leaves normal code alone", () => {
    for (const line of [
      "const token=readTokenFromTheRequestHeaders(req)", "headers: { Authorization: `Bearer ${session.accessTokenValue}` }",
      "postgres://user:password123@localhost:5432/app", "postgres://app:${DB_PASSWORD}@db/app", "integrity sha512-" + "a".repeat(80),
      "https://example.com/a/very/long/path/that-goes-on-and-on",
    ]) expect(secretIn(line), line).toBe(null);
  });

  it("finds a database password and the server's own secrets", () => {
    vi.stubEnv("SOME_API_KEY", "plain-looking-value-123456");
    expect(secretIn("postgres://app:hunter2hunter2@db.globex.io/app")).toBe("a database password");
    expect(secretIn('x = "plain-looking-value-123456"')).toBe("a token or key");
    vi.stubEnv("SOME_API_KEY", "");
  });

  it("stays fast on very long lines", () => {
    for (const piece of ["postgres://" + "a".repeat(50), "postgres", "x://a:b", "aws_secret_access_key  ", "-----BEGIN A ", "a.b-", "eyJaaaaaaaaa-"]) {
      const start = Date.now();
      secretIn(piece.repeat(Math.ceil(300_000 / piece.length)));
      expect(Date.now() - start, piece).toBeLessThan(2_000);
    }
    for (const before of [0, 12_270, 16_370, 100_000]) expect(secretIn("-".repeat(before) + KEY), `${before}`).toBe("a token or key");
  });

  it("knows secret files", () => {
    expect([".env", "a/.env.local", "id_rsa", "x/store.p12"].every(isSecretFile)).toBe(true);
    expect([".env.example", "env.ts", "a/.environment", "id_rsa.pub"].some(isSecretFile)).toBe(false);
  });
});
