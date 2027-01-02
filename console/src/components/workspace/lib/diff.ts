export type DiffRow =
  | { type: "hunk"; text: string }
  | { type: "context" | "add" | "del"; oldLine: number | null; newLine: number | null; text: string }
  | { type: "note"; text: string };

/** A file with more changed lines than this starts closed, and so do all files once the open ones add up to OPEN_TOTAL. */
const OPEN_FILE = 400;
const OPEN_TOTAL = 1500;

/** Which files start open, from the top of the list, so a huge change stays quick to show. */
export function openFiles(files: { key: string; lines: number }[]): Set<string> {
  const open = new Set<string>();
  let left = OPEN_TOTAL;
  for (const { key, lines } of files) {
    if (lines > OPEN_FILE) continue;
    if (lines > left) break;
    left -= lines;
    open.add(key);
  }
  return open;
}

/** Turns unified diff hunks into rows with line numbers. File headers before the first hunk are skipped. */
export function parsePatch(patch: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldLine = 0;
  let newLine = 0;
  // Lines left in this hunk, so "--- x" inside a hunk is a removed line and not a header.
  let oldLeft = 0;
  let newLeft = 0;

  for (const line of patch.replace(/\n$/, "").split("\n")) {
    if (oldLeft <= 0 && newLeft <= 0) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?([^\n]*)$/.exec(line);
      if (m) {
        oldLine = Number(m[1]);
        oldLeft = m[2] === undefined ? 1 : Number(m[2]);
        newLine = Number(m[3]);
        newLeft = m[4] === undefined ? 1 : Number(m[4]);
        rows.push({ type: "hunk", text: m[5] });
        continue;
      }
      if (line.startsWith("\\") && rows.length) rows.push({ type: "note", text: line.slice(2) });
      continue;
    }
    const text = line.slice(1);
    if (line.startsWith("+")) {
      rows.push({ type: "add", oldLine: null, newLine: newLine++, text });
      newLeft--;
    } else if (line.startsWith("-")) {
      rows.push({ type: "del", oldLine: oldLine++, newLine: null, text });
      oldLeft--;
    } else if (line.startsWith("\\")) {
      rows.push({ type: "note", text: line.slice(2) });
    } else {
      rows.push({ type: "context", oldLine: oldLine++, newLine: newLine++, text });
      oldLeft--;
      newLeft--;
    }
  }
  return rows;
}
