import { withScratch, type Scratch } from "./git";
import { AgentError } from "./guard";
import { repoDir } from "./home";
import { getThread } from "./store";
import type { FileDiff, RepoDiff } from "./types";

const MAX_BLOB = "1m";
const MAX_FILE = 200_000;
const MAX_TOTAL = 2_000_000;

const STATUS: Record<string, FileDiff["status"]> = { A: "added", D: "deleted", R: "renamed" };
type Entry = { file: FileDiff; oids: string[]; sections: number };

/** Reads `git diff --raw --numstat -z`: first all raw entries, then all counts, in the same order. */
function parseFiles(out: string): Entry[] {
  const parts = out.split("\0");
  const entries: Entry[] = [];
  let i = 0;
  while (parts[i]?.startsWith(":")) {
    const [, , oldOid, newOid, code] = parts[i++].split(" ");
    const oldPath = code[0] === "R" ? parts[i++] : null;
    entries.push({
      file: { path: parts[i++], oldPath, status: STATUS[code[0]] ?? "modified", additions: 0, deletions: 0, binary: false, patch: "", tooLarge: false },
      oids: [oldOid, newOid].filter((o) => !/^0+$/.test(o)),
      sections: code[0] === "T" ? 2 : 1, // a file that became a link shows as a delete and an add
    });
  }
  for (const { file } of entries) {
    const [added, deleted, name] = parts[i++].split("\t");
    if (!name) i += 2; // a rename lists both names after the counts
    file.binary = added === "-";
    file.additions = Number(added) || 0;
    file.deletions = Number(deleted) || 0;
  }
  return entries;
}

// Inside a patch every content line starts with " ", "+", "-" or "\", so these only match headers.
// Split on "\n" alone: "^" would also match after a bare "\r" inside a file.
const hunks = (section: string) => {
  const at = section.indexOf("\n@@ ");
  return at < 0 ? "" : section.slice(at + 1);
};

export async function diffTrees(s: Scratch, from: string, to: string): Promise<FileDiff[]> {
  const args = ["-c", `core.bigFileThreshold=${MAX_BLOB}`, "diff", "-M", "--no-color", "--no-ext-diff", "--no-textconv"];
  const entries = parseFiles(await s.git([...args, "--raw", "--numstat", "--no-abbrev", "-z", from, to]));

  // Git calls very large files binary. Tell the two apart by size.
  const unclear = entries.filter((e) => e.file.binary);
  if (unclear.length) {
    const out = await s.git(["cat-file", "--batch-check=%(objectname) %(objectsize)"], { input: unclear.flatMap((e) => e.oids).join("\n") + "\n" });
    const big = new Set(out.split("\n").filter((l) => Number(l.split(" ")[1]) >= 1024 * 1024).map((l) => l.split(" ")[0]));
    for (const e of unclear) {
      e.file.tooLarge = e.oids.some((o) => big.has(o));
      e.file.binary = !e.file.tooLarge;
    }
  }

  const patch = await s.git([...args, "-p", from, to]).catch((e: { code?: unknown }) => {
    if (e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return null;
    throw e;
  });
  const sections = patch?.split(/(?<=\n)(?=diff --git )/).filter(Boolean) ?? [];
  let next = 0;
  let total = 0;
  for (const { file, sections: n } of entries) {
    const mine = sections.slice(next, (next += n)).map(hunks).join("");
    if (file.binary || file.tooLarge) continue;
    if (patch === null || mine.length > MAX_FILE || total + mine.length > MAX_TOTAL) {
      file.tooLarge = true;
      continue;
    }
    total += mine.length;
    file.patch = mine;
  }
  return entries.map((e) => e.file);
}

/** Everything that changed in a clone since `baseSha`: committed, staged, unstaged and untracked. */
export function diffClone(clone: string, baseSha: string): Promise<FileDiff[]> {
  return withScratch(clone, baseSha, async (s) => diffTrees(s, baseSha, await s.snapshot(baseSha)));
}

export async function threadDiff(threadId: string): Promise<RepoDiff[]> {
  const thread = await getThread(threadId);
  if (!thread) throw new AgentError("no such thread", 404);
  return Promise.all(
    thread.repos
      .filter((r) => r.baseSha) // no base yet: the clone is still being made
      .map(async (r) => ({ repoId: r.repoId, files: await diffClone(repoDir(threadId, r.repoId), r.baseSha!) })),
  );
}

/** Line numbers on the new side that a patch shows. GitHub takes inline comments only on these. */
export function newSideLines(patch: string): Set<number> {
  const lines = new Set<number>();
  let n = 0;
  for (const line of patch.split("\n")) {
    const start = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line);
    if (start) n = Number(start[1]);
    else if (line[0] === "+" || line[0] === " ") lines.add(n++);
  }
  return lines;
}
