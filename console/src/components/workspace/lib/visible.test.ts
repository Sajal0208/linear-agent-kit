import { expect, it } from "vitest";
import { visible } from "./visible";

it("shows characters that hide or reorder text", () => {
  expect(visible("rm \u202Egpj.x\u2066\u200B\uFEFF\u00AD")).toBe("rm \\u{202E}gpj.x\\u{2066}\\u{200B}\\u{FEFF}\\u{00AD}");
  expect(visible("a\rb\x1b[31m\0\x07\u2028")).toBe("a\\rb\\e[31m\\0\\u{0007}\\u{2028}");
  expect(visible("\u{E0041}\u3164")).toBe("\\u{E0041}\\u{3164}");
});

it("leaves normal text alone", () => {
  const text = "if (a) {\n\tfünf ₹5 \u0939\u093f\u0928\u094d\u0926\u0940 \u26A0\uFE0F 日本\n}";
  expect(visible(text)).toBe(text);
});
