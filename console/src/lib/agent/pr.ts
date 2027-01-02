import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { withScratch, exec, git, plainEnv, type ExecError, type Scratch } from "./git";
import { workspaceRepos } from "./config";
import { AgentError } from "./guard";
import { repoDir, threadDir, writeJson } from "./home";
import { appendEvent, getMeta, getThread, redactText, updateMeta, updateThread } from "./store";
import type { OpenPr, Thread, ThreadRepo } from "./types";

export const WORKSPACE_MARKER = "<!-- generated-by-agent-workspace -->";

type Repo = ReturnType<typeof workspaceRepos>[number];
export type Deps = {
  /** Runs `gh` with these arguments and returns stdout. */
  gh(args: string[], input?: string): Promise<string>;
  remoteUrl(repo: Repo): string;
};

export const realDeps: Deps = {
  // Never run in the clone: gh reads the git config of the folder it is in.
  gh: (args, input) => exec("gh", args, plainEnv({ GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" }), { input }),
  remoteUrl: (repo) => `https://github.com/${repo.owner}/${repo.name}.git`,
};

export const slug = (repo: { owner: string; name: string }) => `${repo.owner}/${repo.name}`;

/** Turns a failed `gh` or `git` run into an error a person can read. */
export function ghError(what: string, e: unknown): AgentError {
  const err = e as ExecError;
  return new AgentError(`${what}: ${redactText((err.stderr || err.message || String(e)).trim()).slice(0, 600)}`, 502);
}

export function findRepo(repoId: string): Repo {
  const repo = workspaceRepos().find((r) => r.id === repoId);
  if (!repo) throw new AgentError(`unknown repo: ${repoId}`, 404);
  return repo;
}

/** AGENT_PR_REPOS, when set, limits where anything may be posted. */
export function assertPostAllowed(repo: Repo): void {
  const raw = process.env.AGENT_PR_REPOS;
  if (!raw) return;
  const allowed = raw.split(",").map((s) => s.trim().toLowerCase());
  if (!allowed.includes(slug(repo).toLowerCase())) throw new AgentError(`AGENT_PR_REPOS does not allow posting to ${slug(repo)}`, 403);
}

// One job at a time per key, so a double click cannot post twice.
const locks = new Map<string, Promise<unknown>>();
export function oneAtATime<T>(key: string, job: () => Promise<T>): Promise<T> {
  const next = (locks.get(key) ?? Promise.resolve()).then(job);
  const tail = next.catch(() => {}).then(() => void (locks.get(key) === tail && locks.delete(key)));
  locks.set(key, tail);
  return next;
}

// ---- secrets

const SECRETS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY/, "a private key"],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/, "an AWS key"],
  [/aws_?(?:secret_?access_?key|session_?token)["']?\s*[=:]\s*["']?[A-Za-z0-9/+]{40}/i, "an AWS secret"],
  [/\bAIza[A-Za-z0-9_-]{35}/, "a Google API key"],
  [/\b[rs]k_live_[A-Za-z0-9]{16,}/, "a Stripe key"],
  [/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s:/@]*:[^\s/@$<{]{8,}@(?!localhost\b|127\.|[\w.-]*example\.)/i, "a database password"],
];

const PIECE = 16_384;
function pieces(word: string): string[] {
  const out = [word.slice(0, PIECE)];
  for (let at = PIECE - 4_096; at + 4_096 < word.length; at += PIECE - 4_096) out.push(word.slice(at, at + PIECE));
  return out;
}

/** What kind of secret this text holds, or null. */
export function secretIn(text: string): string | null {
  // A NUL can end one word, or sit between all letters, as in UTF-16.
  if (text.includes("\0")) return secretIn(text.replaceAll("\0", " ")) ?? secretIn(text.replaceAll("\0", ""));
  const kind = SECRETS.find(([re]) => re.test(text))?.[1];
  if (kind) return kind;
  // The log patterns also hide any "token=" or "Bearer x", which is normal in code. Long words alone avoid that.
  // Very long ones go in overlapping pieces, because some of those patterns get slow on them.
  const words = (text.match(/[A-Za-z0-9_.-]{20,}/g) ?? []).flatMap(pieces).join("\n");
  return words && redactText(words) !== words ? "a token or key" : null;
}

/** Files that hold secrets by their nature. */
export function isSecretFile(file: string): boolean {
  const name = file.split("/").at(-1)!.toLowerCase();
  if (/^\.env(\..+)?$/.test(name)) return !/\.(example|sample|template|dist)$/.test(name);
  return /^id_(rsa|ed25519|ecdsa|dsa)$/.test(name) || /\.(p12|pfx|jks|keystore)$/.test(name) || name === ".netrc";
}

export type SecretMatch = { path: string; line: number | null; kind: string };

/** A push that only a person may allow. The secret itself is never in here. */
export class PushRefused extends AgentError {
  constructor(
    message: string,
    readonly code: "secrets" | "workflows",
    readonly matches?: SecretMatch[],
  ) {
    super(message, 422);
  }
}

/** What a person may allow from the panel. The agent's tool never passes this. */
export type Overrides = { allowSecrets: boolean; allowWorkflows: boolean };

const MAX_MATCHES = 50;

/** A path that is safe to show. */
const shown = (file: string) => (secretIn(file) ? "a file name" : redactText(file));

function refuseSecrets(found: SecretMatch[]): never {
  const matches = found.slice(0, MAX_MATCHES).map((m) => ({ ...m, path: shown(m.path) }));
  const names = [...new Set(matches.map((m) => `${m.path} (${m.kind})`))].slice(0, 10).join(", ");
  throw new PushRefused(`Not pushed: this looks like a secret in ${names}. Remove it, also from earlier commits on this branch, and try again.`, "secrets", matches);
}

/** Secrets in the added lines of a patch, with their place in the new file. */
function secretsInPatch(patch: string): SecretMatch[] {
  const found: SecretMatch[] = [];
  let file = "";
  let line = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const text of patch.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      if (text[0] === "\\") continue;
      if (text[0] !== "+") oldLeft--;
      if (text[0] === "-") continue;
      newLeft--;
      const kind = text[0] === "+" ? secretIn(text) : null;
      if (kind) found.push({ path: file, line, kind });
      line++;
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (hunk) {
      oldLeft = Number(hunk[1] ?? 1);
      line = Number(hunk[2]);
      newLeft = Number(hunk[3] ?? 1);
    } else if (text.startsWith("+++ ")) file = text.slice(4).trim().replace(/^("?)b\//, "$1");
  }
  return found;
}

/** Checks every commit that would leave the machine, so a secret that was added and then removed is found too. */
async function checkOutgoing(s: Scratch, baseSha: string, tip: string, allow: Overrides): Promise<void> {
  const range = [`${baseSha}..${tip}`, "--"];
  const log = ["log", "-m", "--no-color", "--no-ext-diff", "--no-textconv"];
  const names = async (...more: string[]) =>
    (await s.git([...log, "--format=", "--name-only", "-z", ...more, ...range])).split("\0").map((n) => n.trim()).filter(Boolean);

  if (!allow.allowSecrets) {
    let patch: string;
    try {
      patch = await s.git([...log, "-M", "--format=", "-p", "--text", ...range]);
    } catch (e) {
      if ((e as ExecError).code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") throw e;
      throw new AgentError("Not pushed: the change is too large to check for secrets.", 422);
    }
    const found: SecretMatch[] = [];
    for (const file of new Set(await names("-M", "--diff-filter=d"))) {
      const kind = secretIn(file);
      if (kind) found.push({ path: "a file name", line: null, kind });
      if (isSecretFile(file)) found.push({ path: file, line: null, kind: "a secrets file" });
    }
    // The raw commits, because git's own views leave out extra headers and text after a NUL.
    const commits = await s.git(["rev-list", ...range]);
    const inCommit = secretIn(await s.git(["cat-file", "--batch"], { input: commits }));
    if (inCommit) {
      const inMessage = secretIn(await s.git(["log", "--format=%B", ...range]));
      found.push({ path: inMessage ? "a commit message" : "a commit's details", line: null, kind: inMessage ?? inCommit });
    }
    found.push(...secretsInPatch(patch));
    if (found.length) refuseSecrets(found);
  }

  if (!allow.allowWorkflows) {
    // Without renames, so a file moved out of the folder counts too.
    const files = [...new Set(await names("--no-renames"))].filter((f) => /^\.github\/(workflows|actions)(\/|$)/i.test(f));
    if (files.length) {
      const list = files.slice(0, 10).map(shown).join(", ");
      throw new PushRefused(`Not pushed: this changes GitHub Actions files (${list}). They can run with the repo's secrets as soon as they are pushed.`, "workflows");
    }
  }
}

/** Our git runs no filters, so a file that belongs in Git LFS would land in the repo itself. Call after a snapshot. */
async function refuseRawLfs(s: Scratch, baseSha: string, tip: string): Promise<void> {
  const raw = await s.git(["log", "-m", "--format=", "--raw", "--no-abbrev", "--no-renames", "--diff-filter=AMT", "-z", `${baseSha}..${tip}`, "--"]);
  const parts = raw.split("\0").filter((p) => p.trim());
  const blobs: { file: string; oid: string }[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, mode, , oid] = parts[i].trim().split(" ");
    if (mode.startsWith("100")) blobs.push({ file: parts[i + 1], oid }); // filters skip links and submodules
  }
  if (!blobs.length) return;
  // Answers are "path, attribute, value". The index holds the snapshot, with its .gitattributes.
  const answers = (await s.git(["check-attr", "--cached", "-z", "--stdin", "filter"], { input: blobs.map((b) => b.file).join("\0") + "\0" })).split("\0");
  const lfs = blobs.filter((_, i) => answers[i * 3 + 2] === "lfs");
  const bad = new Set<string>();
  const sizes = lfs.length ? (await s.git(["cat-file", "--batch-check=%(objectsize)"], { input: lfs.map((b) => b.oid).join("\n") + "\n" })).split("\n") : [];
  for (const [i, { file, oid }] of lfs.entries()) {
    const size = Number(sizes[i]);
    if (size === 0) continue;
    // A pointer is a small text file.
    if (size >= 1024 || !(await s.git(["cat-file", "blob", oid])).startsWith("version https://git-lfs.github.com/spec/")) bad.add(file);
  }
  if (!bad.size) return;
  throw new AgentError(`Not pushed: ${[...bad].slice(0, 10).map(shown).join(", ")} should be in Git LFS, but this workspace cannot upload there. Leave such files out, also of earlier commits on this branch, or push them yourself.`, 422);
}

// ---- push

async function ownerIdentity(): Promise<Record<string, string>> {
  const read = (key: string) => exec("git", ["config", "--global", key], plainEnv()).then((v) => v.trim(), () => "");
  const name = (await read("user.name")) || "Agent workspace";
  const email = (await read("user.email")) || "agent@localhost";
  return { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
}

/** Commits this server pushed, by repo. Saved outside the agent's reach. */
const pushedFile = (threadId: string) => path.join(threadDir(threadId), "pushed.json");
async function readPushed(threadId: string): Promise<Record<string, string[]>> {
  const text = await readFile(pushedFile(threadId), "utf8").catch(() => "{}");
  return JSON.parse(text) as Record<string, string[]>;
}
const savePushed = (threadId: string, repoId: string, shas: string[]) =>
  oneAtATime(`pushed:${threadId}`, async () => writeJson(pushedFile(threadId), { ...(await readPushed(threadId)), [repoId]: shas }));

type Push = { threadId: string; repoId: string; url: string; branch: string; baseSha: string; message: string; allow: Overrides };

/**
 * Pushes the clone's work to its agent branch on GitHub. The clone is only read: leftover changes become a commit
 * in the scratch repo. A later push builds on that commit, as long as the branch is still where we left it.
 * False when GitHub already had everything.
 */
async function pushWork(s: Scratch, o: Push): Promise<boolean> {
  const ref = `refs/heads/${o.branch}`;
  const net = {
    timeout: 180_000,
    env: { GIT_ALLOW_PROTOCOL: o.url.startsWith("https://") ? "https" : "file" },
  };
  const login = ["-c", "credential.helper=!gh auth git-credential"];
  const head = await s.head();
  const isAncestor = (a: string, b: string) =>
    s.git(["merge-base", "--is-ancestor", a, b]).then(() => true, (e: ExecError) => {
      if (e.code === 1) return false;
      throw e;
    });
  const treeOf = async (sha: string) => (await s.git(["rev-parse", "--verify", `${sha}^{tree}`])).trim();

  if (!(await isAncestor(o.baseSha, head))) throw new AgentError("The checked out commit does not build on this thread's starting point.", 409);

  const remote = (await s.git([...login, "ls-remote", o.url, ref], net).catch((e) => { throw ghError("Could not reach GitHub", e); })).split("\t")[0] || null;
  let parents = [head];
  if (remote) {
    await s.git(["update-ref", "refs/heads/have", head]); // so the fetch brings only what is new
    await s.git([...login, "fetch", "-q", "--no-tags", "--no-write-fetch-head", o.url, `+${ref}:refs/heads/remote`], net).catch((e) => { throw ghError("Could not read the branch from GitHub", e); });
    if (!(await isAncestor(remote, head))) {
      if (!(await readPushed(o.threadId))[o.repoId]?.includes(remote)) {
        throw new AgentError(`Someone else changed ${o.branch} on GitHub, and this thread does not have their commits. Nothing was pushed, so their work is safe.`, 409);
      }
      parents = (await isAncestor(head, remote)) ? [remote] : [remote, head];
    }
  }

  const tree = await s.snapshot(head);
  if (tree === (await treeOf(o.baseSha))) throw new AgentError("There are no changes to open a pull request for.", 409);
  let tip = parents[0];
  if (parents.length > 1 || tree !== (await treeOf(tip))) {
    tip = (await s.git(["commit-tree", tree, ...parents.flatMap((p) => ["-p", p]), "-F", "-"], {
      input: `${o.message}\n`,
      env: await ownerIdentity(),
    })).trim();
  }
  await refuseRawLfs(s, o.baseSha, tip);
  await checkOutgoing(s, o.baseSha, tip, o.allow);
  if (tip === remote) return false;
  // Saved before the push too, so a crash in between does not make our own commit look like someone else's.
  await savePushed(o.threadId, o.repoId, remote ? [tip, remote] : [tip]);
  await s.git([...login, "push", "-q", "--no-verify", "--no-follow-tags", "--recurse-submodules=no", o.url, `${tip}:${ref}`], net).catch((e) => { throw ghError("The push failed", e); });
  await savePushed(o.threadId, o.repoId, [tip]);
  return true;
}

// ---- the text of an open pull request

const FIELDS = ["title", "body"] as const;
type Field = (typeof FIELDS)[number];
/** Hashes of the text we last wrote, per repo, so that a person's edits on GitHub are never overwritten. */
type PrText = { number: number } & Partial<Record<Field, string[]>>;

const textFile = (threadId: string) => path.join(threadDir(threadId), "pr-text.json");
const readTexts = async (threadId: string) =>
  JSON.parse(await readFile(textFile(threadId), "utf8").catch(() => "{}")) as Record<string, PrText>;
const saveText = (threadId: string, repoId: string, text: PrText) =>
  oneAtATime(`text:${threadId}`, async () => writeJson(textFile(threadId), { ...(await readTexts(threadId)), [repoId]: text }));

/** GitHub may change line endings and the space around the text. */
const plain = (s: string) => s.replace(/\r\n/g, "\n").trim();
const hash = (s: string) => createHash("sha256").update(plain(s)).digest("hex");
const withMarker = (body: string) => `${body.trim()}\n\n${WORKSPACE_MARKER}\n`;

/** Gives an open pull request its new title and description, except what a person edited. Says what it did. */
async function updateText(gh: Deps["gh"], repo: Repo, number: number, input: PrInput): Promise<string> {
  const now = JSON.parse(await gh(["pr", "view", String(number), "-R", slug(repo), "--json", "title,body"])) as Record<Field, string>;
  const want: Record<Field, string> = { title: input.title, body: withMarker(input.body) };
  const last = (await readTexts(input.threadId))[input.repoId];
  const saved: PrText = last?.number === number ? last : { number };
  // Pull requests from before we kept hashes: ours while the description still ends with the marker.
  const marked = plain(now.body).endsWith(WORKSPACE_MARKER);
  const same = FIELDS.filter((f) => plain(now[f]) === plain(want[f]));
  const change = FIELDS.filter((f) => !same.includes(f) && (saved[f]?.includes(hash(now[f])) ?? marked));
  const kept = FIELDS.filter((f) => !same.includes(f) && !change.includes(f));

  if (change.length) {
    const hashes = (old: boolean) => Object.fromEntries(change.map((f) => [f, old ? [hash(want[f]), hash(now[f])] : [hash(want[f])]]));
    // Saved before the edit too, so a crash in between does not make our own text look like a person's.
    await saveText(input.threadId, input.repoId, { ...saved, ...hashes(true) });
    await gh(
      ["pr", "edit", String(number), "-R", slug(repo), ...(change.includes("title") ? [`--title=${want.title}`] : []), ...(change.includes("body") ? ["--body-file", "-"] : [])],
      change.includes("body") ? want.body : undefined,
    );
    await saveText(input.threadId, input.repoId, { ...saved, ...hashes(false) });
  }
  const names = (fields: Field[]) => fields.map((f) => (f === "body" ? "description" : f)).join(" and ");
  return [
    change.length && `${names(change)} updated`,
    same.length && `${names(same)} unchanged`,
    kept.length && `the ${names(kept)} ${kept.length > 1 ? "were" : "was"} left alone because someone edited ${kept.length > 1 ? "them" : "it"} on GitHub`,
  ].filter(Boolean).join(", ");
}

// ---- pull requests

type Pr = NonNullable<ThreadRepo["pr"]>;
export type PrInput = {
  threadId: string;
  repoId: string;
  title: string;
  body: string;
  draft: boolean;
  /** The pull request the person means to update. When it is no longer open, nothing is pushed. */
  expectedPr?: number;
};

export class PrClosed extends AgentError {
  readonly code = "pr_closed";
  constructor(number: number, pushed: string) {
    super(`Pull request #${number} is no longer open. ${pushed}`, 409);
  }
}

const BUSY = ["preparing", "running", "waiting"];

/** People act between turns, so half-finished work is not posted. */
export function assertNotBusy(thread: Thread): void {
  if (BUSY.includes(thread.status)) throw new AgentError("This thread is still working. Wait or stop it first.", 409);
}

async function branchPr(gh: Deps["gh"], repo: Repo, branch: string): Promise<Pr | null> {
  const out = await gh(["pr", "list", "-R", slug(repo), "--head", branch, "--state", "open", "--json", "number,url,isDraft,isCrossRepository"]);
  const pr = (JSON.parse(out || "[]") as { number: number; url: string; isDraft: boolean; isCrossRepository: boolean }[]).find((p) => !p.isCrossRepository);
  return pr ? { number: pr.number, url: pr.url, draft: pr.isDraft } : null;
}

/**
 * Pushes the thread's work and opens a pull request, or updates the one that is already open.
 * `person` is set when a person asked from the panel, and null when the agent's tool did. The panel sends no new
 * text for an open pull request, so only the tool changes the text. `did` says what happened.
 */
export function openPullRequest(input: PrInput, person: Overrides | null, deps: Deps = realDeps): Promise<Pr & { did: string }> {
  return oneAtATime(`pr:${input.threadId}:${input.repoId}`, async () => {
    const { threadId, repoId, title, body, draft } = input;
    const thread = await getThread(threadId);
    if (!thread) throw new AgentError("no such thread", 404);
    if (person) assertNotBusy(thread);
    if (thread.kind === "review") throw new AgentError("A review thread cannot open pull requests.", 409);
    const mine = thread.repos.find((r) => r.repoId === repoId);
    if (!mine) throw new AgentError(`This thread has no repo "${repoId}". It has: ${thread.repos.map((r) => r.repoId).join(", ")}`, 404);
    if (!mine.baseSha) throw new AgentError("The clone is not ready yet.", 409);
    const repo = findRepo(repoId);
    assertPostAllowed(repo);
    const { branch, baseSha } = mine;
    if (branch === repo.base || !branch.startsWith("agent/")) throw new AgentError(`Refusing to push to ${branch}: only agent/ branches are allowed.`, 403);
    await git(["check-ref-format", `refs/heads/${branch}`]).catch(() => { throw new AgentError(`bad branch name: ${branch}`); });
    const allow = person ?? { allowSecrets: false, allowWorkflows: false };
    const secret = allow.allowSecrets ? null : secretIn(`${title}\n${body}`);
    if (secret) refuseSecrets([{ path: "the title or body", line: null, kind: secret }]);

    const save = async (pr: Pr | null) => {
      // Read again: the thread may have changed meanwhile.
      const repos = (await getThread(threadId))?.repos ?? thread.repos;
      await updateThread(threadId, { repos: repos.map((r) => (r.repoId === repoId ? { ...r, pr } : r)) });
    };
    // The tool's approval named the saved pull request, so the tool may not open another one instead.
    const expectedPr = input.expectedPr ?? (person ? undefined : mine.pr?.number);
    const needOpen = async (open: Pr | null, pushed: string) => {
      if (expectedPr === undefined || open?.number === expectedPr) return;
      cache.delete(repoId);
      await save(open);
      throw new PrClosed(expectedPr, pushed);
    };
    if (expectedPr !== undefined) {
      await needOpen(await branchPr(deps.gh, repo, branch).catch((e) => { throw ghError("Could not check the pull request. Nothing was pushed", e); }), "Nothing was pushed.");
    }

    const pushed = await withScratch(repoDir(threadId, repoId), baseSha, (s) =>
      pushWork(s, { threadId, repoId, url: deps.remoteUrl(repo), branch, baseSha, message: title, allow }),
    );

    let pr: Pr;
    let made = false;
    try {
      const open = await branchPr(deps.gh, repo, branch);
      await needOpen(open, "It closed during the push, so the branch has the new work.");
      if (open) pr = open;
      else {
        const args = ["pr", "create", "-R", slug(repo), "--base", repo.base, "--head", branch, `--title=${title}`, "--body-file", "-"];
        const out = await deps.gh(draft ? [...args, "--draft"] : args, withMarker(body));
        const link = /https:\/\/\S+\/pull\/(\d+)/.exec(out);
        if (!link) throw new Error(`gh gave no pull request link: ${out}`);
        pr = { number: Number(link[1]), url: link[0], draft };
        made = true;
      }
    } catch (e) {
      if (e instanceof PrClosed) throw e;
      throw ghError("The branch was pushed, but the pull request was not opened", e);
    }
    cache.delete(repoId);

    await save(pr);
    if (mine.pr?.number !== pr.number) await appendEvent(threadId, { type: "pr", repoId, ...pr });
    if (made) await saveText(threadId, repoId, { number: pr.number, title: [hash(title)], body: [hash(withMarker(body))] });
    if (person) {
      const note = `Since your last finished turn the person pushed the working tree of ${repoId} to pull request #${pr.number} from the panel. That commit is only on GitHub, so git in the clone may still show those changes as uncommitted.`;
      await updateMeta(threadId, { notes: [...new Set([...(await getMeta(threadId)).notes, note])] });
    }
    if (made) return { ...pr, did: `Opened pull request ${pr.url}` };
    const code = pushed ? "pushed the code" : "the code was already up to date";
    const text = person ? "" : await updateText(deps.gh, repo, pr.number, input).then(
      (did) => `, ${did}`,
      (e) => `, but ${ghError("the title and description could not be updated", e).message}`,
    );
    return { ...pr, did: `Updated pull request ${pr.url}: ${code}${text}.` };
  });
}

const cache = new Map<string, { at: number; prs: OpenPr[] }>();

/** Open pull requests in every workspace repo, newest first. A repo that fails is left out. */
export async function listOpenPrs(deps: Pick<Deps, "gh"> = realDeps): Promise<OpenPr[]> {
  const perRepo = await Promise.all(
    workspaceRepos().map(async (repo) => {
      const hit = cache.get(repo.id);
      if (hit && Date.now() - hit.at < 30_000) return hit.prs;
      try {
        const out = await deps.gh([
          "pr", "list", "-R", slug(repo), "--state", "open", "--limit", "50",
          "--json", "number,title,url,author,headRefName,baseRefName,isDraft,updatedAt",
        ]);
        const rows = JSON.parse(out || "[]") as (Omit<OpenPr, "repoId" | "author"> & { author: { login: string } | null })[];
        const prs = rows.map((r) => ({ ...r, repoId: repo.id, author: r.author?.login ?? "unknown" }));
        cache.set(repo.id, { at: Date.now(), prs });
        return prs;
      } catch (e) {
        console.error(ghError(`gh pr list ${slug(repo)} failed`, e).message);
        return [];
      }
    }),
  );
  return perRepo.flat().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
