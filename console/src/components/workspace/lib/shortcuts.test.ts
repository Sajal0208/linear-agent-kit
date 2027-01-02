import { expect, it } from "vitest";
import { matchShortcut } from "./shortcuts";

const press = (code: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}, key = "") => ({
  code, key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods,
});

it("uses Cmd on a Mac and Ctrl elsewhere", () => {
  expect(matchShortcut(press("KeyK", { metaKey: true }), true, true)).toBe("palette");
  expect(matchShortcut(press("KeyK", { ctrlKey: true }), false, true)).toBe("palette");
  // Ctrl+K and Ctrl+B edit text on a Mac.
  expect(matchShortcut(press("KeyK", { ctrlKey: true }), true, true)).toBeNull();
});

it("tells modifiers apart", () => {
  expect(matchShortcut(press("KeyB", { metaKey: true }), true, false)).toBe("sidebar");
  expect(matchShortcut(press("KeyB", { metaKey: true, altKey: true }, "∫"), true, false)).toBe("panel");
  expect(matchShortcut(press("KeyO", { metaKey: true }), true, false)).toBeNull();
});

it("never takes plain keys while typing", () => {
  expect(matchShortcut(press("Slash", { shiftKey: true }, "?"), true, true)).toBeNull();
  expect(matchShortcut(press("Slash", { shiftKey: true }, "?"), true, false)).toBe("help");
  expect(matchShortcut(press("KeyK"), true, false)).toBeNull();
});
