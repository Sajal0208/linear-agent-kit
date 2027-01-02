import { execFile, spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { lstat, mkdtemp, open, readdir, realpath, rename, rm, utimes } from "node:fs/promises";
import path from "node:path";
import { AgentError } from "./guard";
import { agentHome, ensureDir } from "./home";

// This server pushes with the owner's credentials, and an agent can write anything in its clone, also while we
// read it. So nothing in the clone is trusted:
// - Git never uses the clone's own .git folder. Each job gets a fresh scratch repo with our config.
// - Objects are copied in through `index-pack`, which works out every hash again, and nothing is borrowed.
//   What is shown and scanned is therefore exactly what is pushed.
// - The few commands that read the clone run in a macOS sandbox that can open only the clone and our own folders,
//   so a link never leads outside, however late it appears.

const SHA = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/;
const MAX_OUTPUT = 64 * 1024 * 1024;

const SAFE = [
  "core.hooksPath=/dev/null",
  "core.fsmonitor=false",
  "core.quotePath=false",
  // The clone's cached history could lie about which commits exist.
  "core.commitGraph=false",
  "core.multiPackIndex=false",
  // Git would otherwise start another git inside the clone's .git.
  "core.alternateRefsCommand=true",
  "credential.helper=",
  "gc.auto=0",
  "maintenance.auto=false",
  // Saved shortcuts in the clone could leave objects out.
  "pack.useBitmaps=false",
  // Ask GitHub what it has, so a push sends only what is new.
  "push.negotiate=true",
].flatMap((c) => ["-c", c]);

type Options = { input?: string; cwd?: string; env?: Record<string, string>; timeout?: number; maxBuffer?: number };
export type ExecError = Error & { code?: number | string; stdout?: string; stderr?: string };

const programs = new Map<string, string>();

/** Full path of a program, looked up once: a long PATH makes every start slow. */
export function program(name: string): string {
  if (path.isAbsolute(name)) return name;
  let found = programs.get(name);
  if (!found) {
    const places = (process.env.PATH ?? "").split(path.delimiter).filter(path.isAbsolute).map((d) => path.join(d, name));
    found = places.find((p) => {
      try {
        accessSync(p, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
    if (!found) throw new AgentError(`${name} is not installed`, 500);
    programs.set(name, found);
  }
  return found;
}

/** Runs a program with an argument array, never through a shell. */
export function exec(file: string, args: string[], env: Record<string, string>, o: Options = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      program(file),
      args,
      // Only our own variables are typed; the rest come from process.env.
      { cwd: o.cwd ?? "/", env: env as NodeJS.ProcessEnv, timeout: o.timeout ?? 60_000, maxBuffer: o.maxBuffer ?? MAX_OUTPUT },
      (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve(stdout)),
    );
    child.stdin?.on("error", () => {}); // the program may exit before it reads everything
    child.stdin?.end(o.input ?? "");
  });
}

/** This server's environment without anything that steers git, and without the model key. */
export function plainEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !/^(GIT_|SSH_ASKPASS|ANTHROPIC_)/.test(k)) env[k] = v;
  }
  return { ...env, LC_ALL: "C", ...extra };
}

const gitEnv = (extra: Record<string, string> = {}) =>
  plainEnv({
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ATTR_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_NO_LAZY_FETCH: "1",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_ALLOW_PROTOCOL: "",
    ...extra,
  });

/** Git with no system, global or clone config, no hooks and no prompts. */
export function git(args: string[], o: Options = {}): Promise<string> {
  return exec("git", [...SAFE, ...args], gitEnv(o.env), o);
}

// ---- reading the clone

const PROFILE = `(version 1)
(deny default)
(allow process-exec* process-fork signal sysctl-read)
(allow file-read-metadata)
(allow file-read* (literal "/") (literal "/dev/null") (literal "/dev/urandom") (subpath "/usr") (subpath "/System") (subpath "/opt/homebrew"))
(allow file-read* (subpath (param "TOOLS")) (subpath (param "CLONE")) (subpath (param "BASE")))
(allow file-read* file-write* (subpath (param "SCRATCH")))
(allow file-write-data (literal "/dev/null"))`;

// The git in /usr/bin only looks up the real one, which the sandbox would block.
let tools: Promise<{ bin: string; dir: string }> | undefined;
const realGit = () =>
  (tools ??= git(["--exec-path"]).then(async (out) => {
    const core = await realpath(out.trim());
    return { bin: path.join(core, "git"), dir: path.dirname(path.dirname(core)) };
  }));

type Places = { clone: string; scratch: string; base: string };
type Command = { file: string; args: string[]; env: Record<string, string>; cwd: string };

/** A git command that may read the clone: no network, and no files but these three folders. */
export async function confined(p: Places, args: string[], env: Record<string, string>): Promise<Command> {
  const { bin, dir } = await realGit();
  const params = { TOOLS: dir, CLONE: p.clone, SCRATCH: p.scratch, BASE: p.base };
  return {
    file: "/usr/bin/sandbox-exec",
    args: [...Object.entries(params).flatMap(([k, v]) => ["-D", `${k}=${v}`]), "-p", PROFILE, bin, ...SAFE, ...args],
    env: gitEnv({ GIT_DIR: path.join(p.scratch, ".git"), ...env }),
    cwd: p.scratch,
  };
}

/** Runs `from | to`. Fails when either fails. */
function pipe(from: Command & { input: string }, to: Command): Promise<void> {
  const start = (c: Command) => spawn(program(c.file), c.args, { cwd: c.cwd, env: c.env as NodeJS.ProcessEnv, timeout: 300_000, stdio: ["pipe", "pipe", "pipe"] });
  const [a, b] = [start(from), start(to)];
  let stderr = "";
  for (const p of [a, b]) {
    p.stderr.on("data", (d) => (stderr = (stderr + d).slice(-4_000)));
    p.stdin.on("error", () => {});
  }
  b.stdout.resume();
  a.stdout.pipe(b.stdin);
  a.stdin.end(from.input);
  const ended = [a, b].map((p) => new Promise<void>((ok, no) => p.on("error", no).on("close", (code) => (code === 0 ? ok() : no(Object.assign(new Error("git failed"), { stderr }))))));
  return Promise.all(ended).then(() => {});
}

const damaged = (e: unknown): never => {
  console.error("[agent] clone refused:", (e as ExecError).stderr || e);
  throw new AgentError("This thread's clone is damaged: its git data is incomplete or does not match. Nothing was read from it.", 409);
};

/** Copies everything that `revs` names, from the clone into the repo `into`. Every hash is worked out again. */
async function copyObjects(p: Places, revs: string, into: Record<string, string>, strict: boolean): Promise<void> {
  const from = await confined(p, ["pack-objects", "--revs", "--stdout", "-q"], { GIT_OBJECT_DIRECTORY: path.join(p.clone, ".git", "objects") });
  // Strict also refuses odd folders, such as one that lists a name twice to hide a file from a diff.
  const args = [...SAFE, "index-pack", "--stdin", ...(strict ? ["--strict"] : [])];
  await pipe({ ...from, input: revs }, { file: "git", args, env: gitEnv(into), cwd: p.scratch });
}

const isReal = async (p: string, kind: "file" | "dir") => {
  const s = await lstat(p).catch(() => null);
  return !!s && (kind === "file" ? s.isFile() : s.isDirectory());
};

/** A normal clone has no links in .git and borrows nothing. The sandbox is the real barrier; this gives a clear answer. */
async function refuseLinks(clone: string): Promise<void> {
  const no = (why: string): never => { throw new AgentError(`this thread has no usable clone of the repo: ${why}`, 409); };
  const gitDir = path.join(clone, ".git");
  for (const dir of [clone, gitDir, path.join(gitDir, "objects")]) if (!(await isReal(dir, "dir"))) no("a folder is missing or is a link");
  for (const sub of ["", "refs", "refs/heads", "objects", "objects/pack", "objects/info"]) {
    for (const entry of await readdir(path.join(gitDir, sub), { withFileTypes: true }).catch(() => [])) {
      if (entry.isSymbolicLink()) no(`.git/${path.join(sub, entry.name)} is a link`);
      if (sub === "objects/info" && /alternates$/.test(entry.name)) no("it borrows objects from another repo");
    }
  }
}

/** Reads a small file in .git. Used only to find a commit id, so the worst a swapped file can do is name a wrong one. */
async function readSmall(p: string): Promise<string | null> {
  const file = await open(p, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
  if (!file) return null;
  try {
    return (await file.stat()).isFile() ? (await file.readFile("utf8")).trim() : null;
  } finally {
    await file.close();
  }
}

/** The commit the clone says it has checked out. */
async function headOf(gitDir: string): Promise<string | null> {
  const head = await readSmall(path.join(gitDir, "HEAD"));
  if (!head) return null;
  if (SHA.test(head)) return head;
  const ref = /^ref: (refs\/heads\/[A-Za-z0-9._/-]+)$/.exec(head)?.[1];
  if (!ref || ref.includes("..")) return null;
  const loose = await readSmall(path.join(gitDir, ref));
  if (loose) return SHA.test(loose) ? loose : null;
  for (const line of ((await readSmall(path.join(gitDir, "packed-refs"))) ?? "").split("\n")) {
    const [sha, name] = line.split(" ");
    if (name === ref && SHA.test(sha)) return sha;
  }
  return null;
}

// ---- our own folders

const HOUR = 3_600_000;
// Exactly the names made below: mkdtemp adds six characters.
const SCRATCH_NAME = /^git-[A-Za-z0-9]{6}$/;
const BASE_NAME = /^base-[0-9a-f]{40,64}\.git$/;
let swept: Promise<void> | undefined;

/** Removes what a crash left behind, and copies of bases that nobody used for a week. */
async function sweep(home: string): Promise<void> {
  for (const name of await readdir(home)) {
    const maxAge = SCRATCH_NAME.test(name) ? HOUR : BASE_NAME.test(name) ? 7 * 24 * HOUR : null;
    if (maxAge === null) continue;
    const dir = path.join(home, name);
    const s = await lstat(dir).catch(() => null);
    if (s?.isDirectory() && Date.now() - s.mtimeMs > maxAge) await rm(dir, { recursive: true, force: true });
  }
}

const building = new Map<string, Promise<void>>();

/**
 * A checked copy of the commit a thread started from, with its history. Kept, because every diff needs it.
 * The id comes from our own records, so a copy whose hashes add up to it is the real one.
 */
async function baseCopy(home: string, clone: string, baseSha: string): Promise<string> {
  if (!SHA.test(baseSha)) throw new AgentError("bad base commit", 500);
  const dir = path.join(home, `base-${baseSha}.git`);
  const now = new Date();
  if (await utimes(dir, now, now).then(() => true, () => false)) return dir;
  let job = building.get(dir);
  if (!job) {
    job = (async () => {
      const tmp = await mkdtemp(path.join(home, "git-"));
      try {
        await git(["init", "-q", "--template=", tmp]);
        const own = { GIT_DIR: path.join(tmp, ".git") };
        await copyObjects({ clone, scratch: tmp, base: tmp }, `${baseSha}\n`, own, false)
          .then(() => git(["rev-list", "--objects", "--quiet", baseSha], { env: own, timeout: 300_000 }))
          .catch(damaged);
        await rename(path.join(tmp, ".git"), dir);
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    })().finally(() => building.delete(dir));
    building.set(dir, job);
  }
  await job;
  return dir;
}

export type Scratch = {
  /** Git in the scratch repo. It holds only checked objects, and cannot see the clone. */
  git(args: string[], o?: Options): Promise<string>;
  /** Copies the clone's checked out commit in, and returns its id. */
  head(): Promise<string>;
  /** Tree with the clone's files as they are on disk. `like` is the commit whose line endings to keep. */
  snapshot(like: string): Promise<string>;
};

/** Runs `job` with a scratch repo for this clone, then deletes the scratch repo. */
export async function withScratch<T>(cloneDir: string, baseSha: string, job: (s: Scratch) => Promise<T>): Promise<T> {
  if (process.platform !== "darwin") throw new AgentError("Diffs and pull requests need the macOS sandbox, so they work only on a Mac.", 501);
  await refuseLinks(cloneDir);
  // Under agentHome, because an agent may be able to write to the system temp folder.
  await ensureDir(agentHome());
  const home = await realpath(agentHome());
  await (swept ??= sweep(home).catch((e) => console.error("[agent] sweep failed", e)));
  // Only the parent is resolved: if the clone itself became a link, the sandbox must not follow it.
  const clone = path.join(await realpath(path.dirname(cloneDir)), path.basename(cloneDir));
  const base = await baseCopy(home, clone, baseSha);
  const scratch = await mkdtemp(path.join(home, "git-"));
  const places = { clone, scratch, base };
  const own = { GIT_DIR: path.join(scratch, ".git"), GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(path.join(base, "objects")) };
  const run = (args: string[], o: Options = {}) => git(args, { cwd: scratch, ...o, env: { ...own, ...o.env } });

  const head = async () => {
    const sha = await headOf(path.join(clone, ".git"));
    if (!sha) throw new AgentError("The clone has no commit checked out.", 409);
    if (sha !== baseSha) {
      await copyObjects(places, `${sha}\n^${baseSha}\n`, own, true)
        .then(() => run(["rev-list", "--objects", "--quiet", sha, `^${baseSha}`]))
        .catch(damaged);
    }
    return sha;
  };
  const readClone = async (args: string[], env: Record<string, string>, input?: string) => {
    const c = await confined(places, args, { ...own, ...env });
    return exec(c.file, c.args, c.env, { cwd: env.GIT_WORK_TREE ?? c.cwd, input, timeout: 180_000 }).catch((e: ExecError) => {
      console.error("[agent] clone not read:", e.stderr || e.message);
      throw new AgentError("Could not read the clone's files. They may have changed meanwhile. Try again.", 409);
    });
  };
  try {
    await git(["init", "-q", "--template=", scratch]);
    return await job({ git: run, head, snapshot: (like) => snapshot(clone, like, run, readClone) });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

const NUL = "\0";
const list = (out: string) => out.split(NUL).filter(Boolean);
const entries = (out: string) =>
  list(out).map((e) => {
    const tab = e.indexOf("\t");
    const [mode, oid] = e.slice(0, tab).split(" ");
    return { mode, oid, name: e.slice(tab + 1) };
  });

type ReadClone = (args: string[], env: Record<string, string>, input?: string) => Promise<string>;

async function snapshot(clone: string, like: string, run: Scratch["git"], readClone: ReadClone): Promise<string> {
  const index = path.join(clone, ".git", "index");
  const tracked = (await isReal(index, "file")) ? entries(await readClone(["ls-files", "-s", "-z"], { GIT_INDEX_FILE: index })) : [];
  const files = new Set<string>();
  const submodules = new Map<string, string>();

  // Git refuses paths that go through a link, so look at each folder once.
  const folders = new Map<string, Promise<boolean>>([[".", Promise.resolve(true)]]);
  // A Mac finds "Foo.txt" also when the file is now "foo.txt", so look for the exact name in the folder.
  // Accents are the exception: the disk may spell them in another form than git does.
  const listings = new Map<string, Promise<Set<string>>>();
  const spelled = (name: string): Promise<boolean> => {
    const dir = path.posix.dirname(name);
    let names = listings.get(dir);
    if (!names) {
      names = readdir(path.join(clone, dir)).then((all) => new Set(all.map((n) => n.normalize("NFC"))), () => new Set<string>());
      listings.set(dir, names);
    }
    return names.then((all) => all.has(path.posix.basename(name).normalize("NFC")));
  };
  const realFolder = (dir: string): Promise<boolean> => {
    let known = folders.get(dir);
    if (!known) {
      known = realFolder(path.posix.dirname(dir)).then(async (up) => up && (await spelled(dir)) && isReal(path.join(clone, dir), "dir"));
      folders.set(dir, known);
    }
    return known;
  };
  for (const { mode, oid, name } of tracked) {
    if (!(await spelled(name)) || !(await realFolder(path.posix.dirname(name)))) continue;
    const s = await lstat(path.join(clone, name)).catch(() => null);
    if (mode === "160000") {
      if (s?.isDirectory()) submodules.set(name, oid);
    } else if (s?.isFile() || s?.isSymbolicLink()) files.add(name);
  }
  const have = new Set([...files].map((n) => n.normalize("NFC")));
  // With our index still empty, this lists every file that is not ignored.
  // A name ending in "/" is a repo inside the repo. It is not part of this one.
  for (const name of list(await readClone(["ls-files", "-o", "--exclude-standard", "-z"], { GIT_WORK_TREE: clone }))) {
    if (!name.endsWith("/") && !have.has(name.normalize("NFC"))) files.add(name);
  }

  // Start from a known commit: git keeps the line endings of files that the index already has.
  await run(["read-tree", like]);
  const gone = entries(await run(["ls-files", "-s", "-z"])).filter((e) => e.mode === "160000" || !files.has(e.name));
  const send = (names: string[]) => names.join(NUL) + NUL;
  if (gone.length) await run(["update-index", "--force-remove", "-z", "--stdin"], { input: send(gone.map((e) => e.name)) });
  if (submodules.size) await run(["update-index", "-z", "--index-info"], { input: send([...submodules].map(([name, oid]) => `160000 ${oid} 0\t${name}`)) });
  // Not `git add`: that can start git inside a submodule, with the submodule's own config.
  if (files.size) await readClone(["update-index", "--add", "--remove", "-z", "--stdin"], { GIT_WORK_TREE: clone }, send([...files]));
  return (await run(["write-tree"])).trim();
}
