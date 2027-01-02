import { readFileSync, readdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { diffClone, newSideLines } from "./diff";
import { copyClone, dropTemplate, makeTemplate, onMac, type Template } from "./git-fixture";

vi.setConfig({ testTimeout: 60_000, maxConcurrency: 8 }); // many git processes

let t: Template;
beforeAll(async () => void (t = await makeTemplate()));
afterAll(() => dropTemplate(t));

const byPath = async (c: { clone: string; base: string }) => Object.fromEntries((await diffClone(c.clone, c.base)).map((f) => [f.path, f]));

describe.skipIf(!onMac)("diffClone", () => {
  it.concurrent("is empty for an untouched clone", async () => {
    const c = copyClone(t);
    expect(await diffClone(c.clone, c.base)).toEqual([]);
  });

  it.concurrent("shows committed, staged, unstaged and untracked work and leaves the index alone", async () => {
    const c = copyClone(t);
    c.put("committed.txt", "c\n");
    await c.sh("add", "-A");
    await c.sh("commit", "-qm", "one");
    c.put("staged.txt", "s\n");
    await c.sh("add", "staged.txt");
    c.put("a.txt", "one\n2\nthree\n");
    c.put("untracked.txt", "u\nu\n");
    c.put("ignored.txt", "no\n");
    rmSync(path.join(c.clone, "gone.txt"));
    const index = readFileSync(path.join(c.clone, ".git/index"));
    const status = await c.sh("status", "--porcelain");
    const index2 = readFileSync(path.join(c.clone, ".git/index"));

    const files = await byPath(c);
    expect(Object.keys(files).sort()).toEqual(["a.txt", "committed.txt", "gone.txt", "staged.txt", "untracked.txt"]);
    expect(files["a.txt"]).toMatchObject({ status: "modified", additions: 1, deletions: 1, patch: "@@ -1,3 +1,3 @@\n one\n-two\n+2\n three\n" });
    expect(files["untracked.txt"]).toMatchObject({ status: "added", additions: 2 });
    expect(files["gone.txt"].status).toBe("deleted");
    expect(index.length).toBeGreaterThan(0);
    expect(readFileSync(path.join(c.clone, ".git/index")).equals(index2)).toBe(true);
    expect(await c.sh("status", "--porcelain")).toBe(status);
  });

  it.concurrent("handles renames, binary files and odd names", async () => {
    const c = copyClone(t);
    renameSync(path.join(c.clone, "old.txt"), path.join(c.clone, "new name.txt"));
    c.put("logo.bin", Buffer.from([0, 1, 2, 0]));
    c.put('we"ird\tnä\nme.txt', "hi\n");
    c.put("-dash.txt", "+++ b/fake\ndiff --git a/x b/x\n");
    c.put("cr.txt", "a\rdiff --git a/x b/x\r@@ -1 +1 @@\n");
    const files = await byPath(c);
    expect(files["new name.txt"]).toMatchObject({ status: "renamed", oldPath: "old.txt", patch: "" });
    expect(files["logo.bin"]).toMatchObject({ binary: true, patch: "", tooLarge: false });
    expect(files['we"ird\tnä\nme.txt'].patch).toContain("+hi");
    expect(files["-dash.txt"].patch).toContain("+diff --git a/x b/x");
    expect(files["cr.txt"].patch).toContain("+a\rdiff");
  });

  it.concurrent("handles a file that became a link or a folder, and a folder that became a link", async () => {
    const c = copyClone(t);
    rmSync(path.join(c.clone, "a.txt"));
    symlinkSync("old.txt", path.join(c.clone, "a.txt"));
    rmSync(path.join(c.clone, "gone.txt"));
    c.put("gone.txt/inner.txt", "in\n");
    rmSync(path.join(c.clone, "dir"), { recursive: true });
    symlinkSync("/etc", path.join(c.clone, "dir"));
    c.put("z.txt", "last\n");
    const files = await byPath(c);
    expect(files["a.txt"].patch).toContain("+old.txt");
    expect(files["gone.txt"].status).toBe("deleted");
    expect(files["gone.txt/inner.txt"].patch).toContain("+in");
    expect(files["dir/x.txt"].status).toBe("deleted");
    expect(files["dir"].patch).toContain("+/etc");
    expect(files["z.txt"].patch).toContain("+last");
  });

  it.concurrent("caps large files and the total", async () => {
    const c = copyClone(t);
    c.put("blob.txt", "x".repeat(99) + "\n" + "y\n".repeat(1_000_000));
    c.put("big.txt", "z\n".repeat(150_000));
    for (let i = 0; i < 15; i++) c.put(`part${i}.txt`, `${i}${"w".repeat(98)}\n`.repeat(1_800));
    const files = await diffClone(c.clone, c.base);
    const big = files.filter((f) => f.tooLarge);
    expect(big.map((f) => f.path)).toEqual(expect.arrayContaining(["blob.txt", "big.txt"]));
    expect(big.every((f) => f.patch === "" && !f.binary)).toBe(true);
    expect(files.reduce((n, f) => n + f.patch.length, 0)).toBeLessThanOrEqual(2_000_000);
    expect(big.length).toBeGreaterThan(2);
  });

  it.concurrent("includes force-added ignored files, and files hidden with skip-worktree", async () => {
    const c = copyClone(t);
    c.put("ignored.txt", "x\n");
    await c.sh("add", "-f", "ignored.txt");
    await c.sh("update-index", "--skip-worktree", "a.txt");
    c.put("a.txt", "hidden change\n");
    const files = await byPath(c);
    expect(Object.keys(files).sort()).toEqual(["a.txt", "ignored.txt"]);
  });
});

// Not concurrent: it runs once the tests above have finished.
it.skipIf(!onMac)("leaves no scratch folders behind", async () => {
  const c = copyClone(t);
  await diffClone(c.clone, c.base);
  expect(readdirSync(path.join(t.root, "home")).filter((n) => !n.startsWith("base-"))).toEqual([]);
});

it("newSideLines lists the added and unchanged lines", () => {
  expect([...newSideLines("@@ -1,3 +1,3 @@\n one\n-two\n+2\n three\n@@ -10 +10,2 @@ fn\n ten\n+eleven\n\\ No newline at end of file")]).toEqual([1, 2, 3, 10, 11]);
});

it.skipIf(onMac)("refuses on a system without the macOS sandbox", async () => {
  const c = copyClone(t);
  await expect(diffClone(c.clone, c.base)).rejects.toMatchObject({ status: 501 });
});
