import { expect, it } from "vitest";
import { safeUrl } from "./url";

it("keeps only ordinary links", () => {
  for (const url of ["https://a.test/x", "http://a.test", "mailto:a@a.test"]) expect(safeUrl(url)).toBe(url);
  for (const url of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,x", "file:///etc", "/runs", "src/a.ts", "//a.test", ""]) expect(safeUrl(url)).toBe("");
});
