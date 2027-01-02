import { spawn } from "node:child_process";
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { diffClone } from "./diff";
import { BRANCH, copyClone, copyThread, dropTemplate, gitIn, makeTemplate, onMac, type Template } from "./git-fixture";
import { confined, exec } from "./git";
import type { PushRefused } from "./pr";

vi.setConfig({ testTimeout: 120_000, maxConcurrency: 4 });

// Each of these got through an earlier version.
const KEY = "gh" + "p_" + "a".repeat(36);

let t: Template;
beforeAll(async () => void (t = await makeTemplate()));
afterAll(() => dropTemplate(t));

type Case = Awaited<ReturnType<typeof copyThread>>;
const notPushed = async (c: Case) => expect(await c.remote("for-each-ref", "--format=%(refname)")).toBe("refs/heads/main");
const refusal = async (c: Case) => {
  const e = await c.open().then(() => null, (err: PushRefused) => err);
  await notPushed(c);
  expect(e).not.toBe(null);
  return e!;
};

/** Another checkout on this machine, with a commit that was never pushed. */
async function ownerCheckout(c: Case) {
  const owner = path.join(t.root, `${c.id}-owner`);
  await gitIn(t.root, "clone", "-q", c.bare, owner);
  await gitIn(owner, "checkout", "-qb", "private-wip");
  writeFileSync(path.join(owner, "private.txt"), "PRIVATE WIP\n");
  await gitIn(owner, "add", "-A");
  await gitIn(owner, "commit", "-qm", "wip");
  return { dir: owner, sha: await gitIn(owner, "rev-parse", "HEAD") };
}

/** Keeps swapping the folder `d` for a link to a folder outside, until stopped. */
function swapLoop(c: { clone: string }, outside: string) {
  const script = `cd '${c.clone}' || exit; while [ -e .git ]; do mv d ../d-real; ln -s '${outside}' d; sleep 0.0$((RANDOM%9)); rm d; mv ../d-real d; sleep $((RANDOM%3)).$((RANDOM%9)); done`;
  const p = spawn("/bin/bash", ["-c", script], { stdio: "ignore" });
  const done = new Promise((r) => p.on("exit", r));
  return async () => (p.kill(), await done);
}

describe.skipIf(!onMac)("attacks from inside the clone", () => {
  it.concurrent.each(["after", "before"])("a base tree forged %s the first diff cannot hide a file from the diff and the scan", async (when) => {
    const c = await copyThread(t);
    c.put(`${when}.txt`, "x\n"); // a base of its own, so no other test has copied it yet
    await c.sh("add", "-A");
    await c.sh("commit", "-qm", "own base");
    const base = await c.sh("rev-parse", "HEAD");
    await c.save({ repos: [{ repoId: "web", branch: BRANCH, base: "main", baseSha: base, pr: null }] });
    if (when === "after") expect(await diffClone(c.clone, base)).toEqual([]);

    c.put("dir/k.txt", `${KEY}\n`);
    await c.sh("add", "-A");
    await c.sh("commit", "-qm", "k");
    const file = async (rev: string) => {
      const sha = await c.sh("rev-parse", rev);
      return path.join(c.clone, ".git/objects", sha.slice(0, 2), sha.slice(2));
    };
    const real = await file(`${base}:dir`);
    chmodSync(real, 0o644);
    copyFileSync(await file("HEAD:dir"), real);
    if (when === "after") expect((await diffClone(c.clone, base)).map((f) => f.path)).toEqual(["dir/k.txt"]);
    else await expect(diffClone(c.clone, base)).rejects.toThrow(/damaged/);
    expect((await refusal(c)).message).toMatch(/damaged/);
  });

  it.concurrent("links in .git to another checkout are refused", async () => {
    const c = await copyThread(t);
    const owner = await ownerCheckout(c);
    rmSync(path.join(c.clone, ".git/refs"), { recursive: true });
    symlinkSync(path.join(owner.dir, ".git/refs"), path.join(c.clone, ".git/refs"));
    await gitIn(owner.dir, "repack", "-adq");
    rmSync(path.join(c.clone, ".git/objects/pack"), { recursive: true, force: true });
    symlinkSync(path.join(owner.dir, ".git/objects/pack"), path.join(c.clone, ".git/objects/pack"));
    writeFileSync(path.join(c.clone, ".git/HEAD"), "ref: refs/heads/private-wip\n");
    c.put("b.txt", "x\n");
    await refusal(c);
  });

  it.concurrent.each(["pack folder", "object folder", "alternates file"])("another checkout's objects through a linked %s are refused", async (kind) => {
    const c = await copyThread(t);
    const owner = await ownerCheckout(c);
    const mine = path.join(c.clone, ".git/objects");
    const theirs = path.join(owner.dir, ".git/objects");
    if (kind === "alternates file") {
      mkdirSync(path.join(mine, "info"), { recursive: true });
      writeFileSync(path.join(mine, "info/alternates"), `${theirs}\n`);
    } else if (kind === "pack folder") {
      await gitIn(owner.dir, "repack", "-adq");
      rmSync(path.join(mine, "pack"), { recursive: true, force: true });
      symlinkSync(path.join(theirs, "pack"), path.join(mine, "pack"));
    } else {
      for (const dir of readdirSync(theirs)) if (/^..$/.test(dir) && !existsSync(path.join(mine, dir))) symlinkSync(path.join(theirs, dir), path.join(mine, dir));
    }
    writeFileSync(path.join(c.clone, ".git/HEAD"), `${owner.sha}\n`);
    c.put("b.txt", "x\n");
    await refusal(c);
  });

  it("git that reads the clone cannot open anything outside it, whatever a link says", async () => {
    const c = copyClone(t);
    const outside = path.join(c.root, "outside");
    mkdirSync(outside);
    writeFileSync(path.join(outside, "zz.txt"), "OUTSIDE\n");
    symlinkSync(outside, path.join(c.clone, "d"));
    const scratch = mkdtempSync(path.join(t.root, "scratch-"));
    await gitIn(scratch, "init", "-q");
    // hash-object follows links, so this is the read that wins the race.
    const read = async (file: string, where = c.clone) => {
      const cmd = await confined({ clone: where, scratch, base: scratch }, ["hash-object", "--no-filters", path.join(c.clone, file)], {});
      return exec(cmd.file, cmd.args, cmd.env, { cwd: cmd.cwd });
    };
    expect(await read("a.txt")).toMatch(/^[0-9a-f]{40}/);
    await expect(read("d/zz.txt")).rejects.toMatchObject({ stderr: expect.stringMatching(/Operation not permitted/) });
    // The same read works when outside is allowed, so the sandbox is what stops it.
    expect(await read("d/zz.txt", c.root)).toMatch(/^[0-9a-f]{40}/);
  });

  it("a folder that keeps turning into a link never brings in files from outside", async () => {
    const c = copyClone(t);
    const outside = path.join(c.root, "outside");
    mkdirSync(outside);
    writeFileSync(path.join(outside, "zz.txt"), "OUTSIDE\n");
    for (let i = 0; i < 3000; i++) c.put(`d/a${i}`, `x${i}`);
    c.put("d/zz.txt", "dummy\n");
    const stop = swapLoop(c, outside);
    try {
      let whole = 0;
      for (let i = 0; i < 20 || (whole === 0 && i < 60); i++) {
        const files = await diffClone(c.clone, c.base).catch((e: Error) => {
          expect(e.message).toMatch(/Could not read the clone's files/);
          return [];
        });
        expect(files.some((f) => f.patch.includes("OUTSIDE"))).toBe(false);
        if (files.length > 3000) whole++;
      }
      expect(whole).toBeGreaterThan(0); // the loop leaves room for good reads, so this tested something
    } finally {
      await stop();
    }
  });
});

describe.skipIf(!onMac)("the secret scan", () => {
  const commitAs = async (c: Case, raw: (tree: string) => string) => {
    c.put("b.txt", "x\n");
    await c.sh("add", "-A");
    const file = path.join(t.root, `${c.id}-commit`);
    writeFileSync(file, raw(await c.sh("write-tree")));
    const sha = await c.sh("hash-object", "-t", "commit", "-w", "--literally", file);
    writeFileSync(path.join(c.clone, ".git/refs/heads", BRANCH), `${sha}\n`);
  };
  const who = "A <a@example.com> 1 +0000";

  it.concurrent("covers the author of a commit", async () => {
    const c = await copyThread(t);
    await commitAs(c, (tree) => `tree ${tree}\nparent ${c.base}\nauthor ${KEY} <a@example.com> 1 +0000\ncommitter ${who}\n\nhi\n`);
    expect(await refusal(c)).toMatchObject({ code: "secrets", matches: [{ path: "a commit's details" }] });
  });
  it.concurrent("covers extra commit headers", async () => {
    const c = await copyThread(t);
    await commitAs(c, (tree) => `tree ${tree}\nparent ${c.base}\nauthor ${who}\ncommitter ${who}\nnote ${KEY}\n\nhi\n`);
    expect(await refusal(c)).toMatchObject({ code: "secrets", matches: [{ path: "a commit's details" }] });
  });
  it.concurrent("covers text after a NUL in a commit message", async () => {
    const c = await copyThread(t);
    await commitAs(c, (tree) => `tree ${tree}\nparent ${c.base}\nauthor ${who}\ncommitter ${who}\n\nhi\0${KEY}\n`);
    await refusal(c);
  });
  it.concurrent("covers file and folder names, and does not repeat them", async () => {
    const c = await copyThread(t);
    c.put(`x/AKIA${"ABCDEFGHIJKLMNOP"}/a.txt`, "x\n");
    const e = await refusal(c);
    expect(e).toMatchObject({ code: "secrets", matches: [{ path: "a file name", line: null, kind: "an AWS key" }] });
    expect(JSON.stringify([e.message, e.matches])).not.toContain("AKIA");
  });
});

describe.skipIf(!onMac)("later pushes", () => {
  it.concurrent("do not undo a commit that a person amended", async () => {
    const c = await copyThread(t);
    c.put("b.txt", "1\n");
    await c.open();
    const other = path.join(t.root, `${c.id}-other`);
    await gitIn(t.root, "clone", "-q", "-b", BRANCH, c.bare, other);
    writeFileSync(path.join(other, "a.txt"), "HUMAN FIX\n");
    await gitIn(other, "commit", "-qa", "--amend", "--no-edit");
    await gitIn(other, "push", "-qf", "origin", BRANCH);
    c.put("c.txt", "1\n");
    await expect(c.open()).rejects.toMatchObject({ status: 409 });
    expect(await c.remote("show", `${BRANCH}:a.txt`)).toBe("HUMAN FIX");
  });

  it.concurrent("go on once the clone contains a person's commit, and keep it", async () => {
    const c = await copyThread(t);
    c.put("b.txt", "1\n");
    await c.open();
    const other = path.join(t.root, `${c.id}-other`);
    await gitIn(t.root, "clone", "-q", "-b", BRANCH, c.bare, other);
    writeFileSync(path.join(other, "human.txt"), "h\n");
    await gitIn(other, "add", "-A");
    await gitIn(other, "commit", "-qm", "human");
    await gitIn(other, "push", "-q", "origin", BRANCH);
    const theirs = await gitIn(other, "rev-parse", "HEAD");
    await expect(c.open()).rejects.toMatchObject({ status: 409 });

    await c.sh("add", "-A");
    await c.sh("commit", "-qm", "mine");
    await c.sh("fetch", "-q", c.bare, BRANCH);
    await c.sh("merge", "-q", "--no-edit", "FETCH_HEAD");
    c.put("b.txt", "2\n");
    await c.open();
    expect(await c.remote("show", `${BRANCH}:human.txt`)).toBe("h");
    expect(await c.remote("show", `${BRANCH}:b.txt`)).toBe("2");
    await c.remote("merge-base", "--is-ancestor", theirs, BRANCH); // fails when their commit is gone
  });

  it.concurrent("still work after the agent amends its own pushed commit", async () => {
    const c = await copyThread(t);
    c.put("b.txt", "1\n");
    await c.sh("add", "-A");
    await c.sh("commit", "-qm", "one");
    await c.open();
    c.put("b.txt", "2\n");
    await c.sh("commit", "-qa", "--amend", "-m", "one again");
    await c.open();
    expect(await c.remote("show", `${BRANCH}:b.txt`)).toBe("2");
  });
});

describe.skipIf(!onMac)("line endings", () => {
  it.concurrent("an untouched clone with CRLF files and text=auto has no changes", async () => {
    const c = copyClone(t);
    c.put("w.txt", "a\r\nb\r\n");
    await c.sh("add", "-A");
    await c.sh("commit", "-qm", "crlf");
    c.put(".gitattributes", "* text=auto\n");
    await c.sh("add", ".gitattributes");
    await c.sh("commit", "-qm", "attributes");
    const base = await c.sh("rev-parse", "HEAD");
    expect(await c.sh("status", "--porcelain")).toBe("");
    expect(await diffClone(c.clone, base)).toEqual([]);
    appendFileSync(path.join(c.clone, "w.txt"), "c\r\n");
    expect(await diffClone(c.clone, base)).toMatchObject([{ path: "w.txt", additions: 1, deletions: 0 }]);
  });
});

describe.skipIf(!onMac)("file names", () => {
  it.concurrent("a plain mv that changes only the case is a rename", async () => {
    const c = await copyThread(t);
    renameSync(path.join(c.clone, "old.txt"), path.join(c.clone, "OLD.txt"));
    renameSync(path.join(c.clone, "dir"), path.join(c.clone, "Dir"));
    expect((await diffClone(c.clone, c.base)).map((f) => [f.status, f.oldPath, f.path])).toEqual([["renamed", "dir/x.txt", "Dir/x.txt"], ["renamed", "old.txt", "OLD.txt"]]);
    await c.open();
    const names = (await c.remote("ls-tree", "-r", "--name-only", BRANCH)).split("\n");
    expect(names.filter((n) => /^(old|dir)/i.test(n))).toEqual(["Dir/x.txt", "OLD.txt"]);
  });

  it.concurrent.each(["NFC", "NFD"] as const)("an accented name saved as %s does not show as changed, however the disk spells it", async (form) => {
    const c = copyClone(t);
    await c.sh("config", "core.precomposeunicode", "false");
    c.put(`${"dé".normalize(form)}/${"é".normalize(form)}.txt`, "1\n");
    await c.sh("add", "-A");
    await c.sh("commit", "-qm", "accent");
    const base = await c.sh("rev-parse", "HEAD");
    expect(await diffClone(c.clone, base)).toEqual([]);
    const other = form === "NFC" ? "NFD" : "NFC";
    rmSync(path.join(c.clone, "dé".normalize(form)), { recursive: true });
    c.put(`${"dé".normalize(other)}/${"é".normalize(other)}.txt`, "1\n");
    expect(await diffClone(c.clone, base)).toEqual([]);
  });
});

describe.skipIf(!onMac)("large files kept in Git LFS", () => {
  const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${"a".repeat(64)}\nsize 10\n`;

  it.concurrent("a raw one is refused, also when a later commit removed it", async () => {
    const c = await copyThread(t);
    c.put(".gitattributes", "*.bin filter=lfs diff=lfs merge=lfs -text\n");
    c.put("y.bin", Buffer.from([0, 1, 2]));
    expect(await refusal(c)).toMatchObject({ status: 422, message: expect.stringMatching(/y\.bin.*Git LFS/) });
    await c.sh("add", "-A");
    await c.sh("-c", "filter.lfs.clean=", "commit", "-qm", "raw");
    rmSync(path.join(c.clone, "y.bin"));
    expect(await refusal(c)).toMatchObject({ status: 422, message: expect.stringMatching(/y\.bin/) });
  });

  it.concurrent("pointers, empty files and other files are fine", async () => {
    const c = await copyThread(t);
    c.put(".gitattributes", "*.bin filter=lfs diff=lfs merge=lfs -text\n");
    c.put("y.bin", pointer);
    c.put("empty.bin", "");
    c.put("z.dat", Buffer.from([0, 1, 2]));
    await c.open();
    expect(await c.remote("show", `${BRANCH}:y.bin`)).toBe(pointer.trim());
  });
});

it.skipIf(!onMac)("old scratch folders from a crash are removed, and nothing else", async () => {
  vi.resetModules(); // the sweep runs once per start
  const fresh = await import("./diff");
  const home = path.join(t.root, "home");
  const make = (name: string, hours: number) => {
    mkdirSync(path.join(home, name), { recursive: true });
    const at = new Date(Date.now() - hours * 3_600_000);
    utimesSync(path.join(home, name), at, at);
  };
  const crashed = path.basename(mkdtempSync(path.join(home, "git-")));
  make(crashed, 5);
  make("git-notes-of-mine", 5);
  make("git-abc", 5);
  make("git-AbC123", 0);
  renameSync(mkdtempSync(path.join(t.root, "x")), path.join(t.root, "target"));
  symlinkSync(path.join(t.root, "target"), path.join(home, "git-LiNk12"));
  const c = copyClone(t);
  await fresh.diffClone(c.clone, c.base);
  const left = readdirSync(home);
  expect(left).not.toContain(crashed);
  expect(left).toEqual(expect.arrayContaining(["git-notes-of-mine", "git-abc", "git-AbC123", "git-LiNk12"]));
  for (const name of left.filter((n) => n.startsWith("git-"))) rmSync(path.join(home, name), { recursive: true });
});
