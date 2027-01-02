import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { diffClone } from "./diff";
import { withScratch } from "./git";
import { copyClone, dropTemplate, gitIn, makeTemplate, onMac, type Template } from "./git-fixture";

vi.setConfig({ testTimeout: 60_000, maxConcurrency: 8 }); // many git processes

let t: Template;
beforeAll(async () => void (t = await makeTemplate()));
afterAll(() => dropTemplate(t));

const byPath = async (c: { clone: string; base: string }) => Object.fromEntries((await diffClone(c.clone, c.base)).map((f) => [f.path, f]));

describe.skipIf(!onMac)("a hostile clone", () => {
  it.concurrent("never runs programs named in the clone's config, attributes or hooks", async () => {
    const c = copyClone(t);
    const mark = path.join(c.root, "pwned");
    const evil = path.join(c.root, "evil.sh");
    writeFileSync(evil, `#!/bin/sh\necho "$0 $@" >> '${mark}'\ncat\n`);
    chmodSync(evil, 0o755);
    for (const hook of ["pre-commit", "post-index-change", "reference-transaction", "pre-push"]) {
      writeFileSync(path.join(c.clone, ".git/hooks", hook), readFileSync(evil), { mode: 0o755 });
    }
    // A nested repo with its own hostile config, committed as a submodule.
    const nested = path.join(c.clone, "nested");
    mkdirSync(nested);
    const inNested = (...a: string[]) => gitIn(nested, ...a);
    await inNested("init", "-q");
    writeFileSync(path.join(nested, "n.txt"), "n\n");
    await inNested("add", "-A");
    await inNested("commit", "-qm", "n");
    await c.sh("-c", "core.hooksPath=/dev/null", "add", "nested");
    await c.sh("-c", "core.hooksPath=/dev/null", "commit", "-qm", "nested");
    await inNested("config", "core.fsmonitor", evil);
    writeFileSync(path.join(nested, "n.txt"), "changed\n");

    c.put(".gitattributes", "*.txt filter=evil diff=evil\n");
    c.put("a.txt", "changed\n");
    for (const [k, v] of [
      ["core.fsmonitor", evil], ["core.hooksPath", path.join(c.clone, ".git/hooks")], ["core.pager", evil], ["core.sshCommand", evil],
      ["diff.external", evil], ["diff.evil.command", evil], ["diff.evil.textconv", evil], ["filter.evil.clean", evil],
      ["filter.evil.smudge", evil], ["filter.evil.process", evil], ["credential.helper", evil], ["core.alternateRefsCommand", evil],
      ["core.worktree", "/nowhere"], ["gpg.program", evil],
    ]) await c.sh("config", k, v);
    rmSync(mark, { force: true });

    const files = await byPath(c);
    expect(files["a.txt"].patch).toContain("+changed");
    expect(files["nested"].status).toBe("added");
    expect(existsSync(mark)).toBe(false);
    // The trap itself works: plain git falls into it.
    await c.sh("--work-tree=.", "status");
    expect(existsSync(mark)).toBe(true);
  });

  it.concurrent("refuses a .git that is a link or a file", async () => {
    const c = copyClone(t);
    renameSync(path.join(c.clone, ".git"), path.join(c.root, "moved"));
    symlinkSync(path.join(c.root, "moved"), path.join(c.clone, ".git"));
    await expect(diffClone(c.clone, c.base)).rejects.toThrow(/no usable clone/);
    unlinkSync(path.join(c.clone, ".git"));
    writeFileSync(path.join(c.clone, ".git"), `gitdir: ${path.join(c.root, "moved")}\n`);
    await expect(diffClone(c.clone, c.base)).rejects.toThrow(/no usable clone/);
  });

  it.concurrent("finds HEAD in loose refs, packed refs and a detached checkout", async () => {
    const c = copyClone(t);
    const head = () => withScratch(c.clone, c.base, (s) => s.head());
    expect(await head()).toBe(c.base);
    await c.sh("pack-refs", "--all");
    expect(await head()).toBe(c.base);
    await c.sh("checkout", "-q", "--detach");
    expect(await head()).toBe(c.base);
    writeFileSync(path.join(c.clone, ".git/HEAD"), "ref: refs/heads/../../../x\n");
    await expect(head()).rejects.toThrow(/no commit checked out/);
  });
});
