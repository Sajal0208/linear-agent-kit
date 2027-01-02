import { expect, it } from "vitest";
import { openFiles, parsePatch } from "./diff";

it("numbers lines on both sides", () => {
  const rows = parsePatch("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -3,3 +3,4 @@ function go() {\n a\n-b\n+B\n+C\n d\n");
  expect(rows).toEqual([
    { type: "hunk", text: "function go() {" },
    { type: "context", oldLine: 3, newLine: 3, text: "a" },
    { type: "del", oldLine: 4, newLine: null, text: "b" },
    { type: "add", oldLine: null, newLine: 4, text: "B" },
    { type: "add", oldLine: null, newLine: 5, text: "C" },
    { type: "context", oldLine: 5, newLine: 6, text: "d" },
  ]);
});

it("reads a removed line that looks like a header, and hunks without counts", () => {
  const rows = parsePatch("@@ -1 +1 @@\n--- title\n+++ title\n\\ No newline at end of file\n@@ -9 +9 @@\n-x\n+y");
  expect(rows.map((r) => r.type)).toEqual(["hunk", "del", "add", "note", "hunk", "del", "add"]);
  expect(rows[1]).toMatchObject({ text: "-- title", oldLine: 1 });
});

it("gives no rows for an empty patch", () => {
  expect(parsePatch("")).toEqual([]);
});

it("keeps a hunk whose header holds other line breaks", () => {
  expect(parsePatch("@@ -1 +1 @@ a\rb\u2028c\r\n-x\n+y").map((r) => r.type)).toEqual(["hunk", "del", "add"]);
});

it("starts few enough files open", () => {
  const files = Array.from({ length: 150 }, (_, i) => ({ key: `${i}`, lines: 300 }));
  expect(openFiles(files).size).toBe(5);
  expect([...openFiles([{ key: "big", lines: 5000 }, { key: "small", lines: 3 }])]).toEqual(["small"]);
});
