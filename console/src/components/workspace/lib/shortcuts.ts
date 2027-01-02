export type ShortcutId = "palette" | "newThread" | "sidebar" | "panel" | "stop" | "help";

type KeyEventLike = { code: string; key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean };

/** `mod` is Cmd on a Mac and Ctrl elsewhere. Codes, not keys, because Option changes the letter on a Mac. */
export const SHORTCUTS: { id: ShortcutId; label: string; code: string; shift?: boolean; alt?: boolean; keys: string[] }[] = [
  { id: "palette", label: "Search and commands", code: "KeyK", keys: ["mod", "K"] },
  { id: "newThread", label: "New thread", code: "KeyO", shift: true, keys: ["mod", "shift", "O"] },
  { id: "sidebar", label: "Show or hide threads", code: "KeyB", keys: ["mod", "B"] },
  { id: "panel", label: "Show or hide changes", code: "KeyB", alt: true, keys: ["mod", "alt", "B"] },
  { id: "stop", label: "Stop the agent", code: "Period", keys: ["mod", "."] },
  { id: "help", label: "Keyboard shortcuts", code: "Slash", keys: ["mod", "/"] },
];

/** Every shortcut needs Cmd or Ctrl, so none fires from plain typing. The one exception is "?" outside a text field. */
export function matchShortcut(e: KeyEventLike, mac: boolean, typing: boolean): ShortcutId | null {
  if (!e.metaKey && !e.ctrlKey && !e.altKey) return e.key === "?" && !typing ? "help" : null;
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod) return null;
  return SHORTCUTS.find((s) => s.code === e.code && !!s.shift === e.shiftKey && !!s.alt === e.altKey)?.id ?? null;
}

export function keyLabel(key: string, mac: boolean): string {
  if (key === "mod") return mac ? "⌘" : "Ctrl";
  if (key === "shift") return mac ? "⇧" : "Shift";
  if (key === "alt") return mac ? "⌥" : "Alt";
  return key;
}

export const keysFor = (id: ShortcutId) => SHORTCUTS.find((s) => s.id === id)!.keys;
