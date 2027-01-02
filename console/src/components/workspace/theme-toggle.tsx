"use client";

import { useSyncExternalStore } from "react";
import { useTheme } from "next-themes";
import { Monitor, Moon, Sun } from "lucide-react";
import { IconButton } from "./primitives";

const NEXT = { system: "light", light: "dark", dark: "system" } as const;
const ICON = { system: Monitor, light: Sun, dark: Moon };

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  // The saved theme is known only in the browser.
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false);
  const now = mounted && theme && theme in NEXT ? (theme as keyof typeof NEXT) : "system";
  const Icon = ICON[now];
  return (
    <IconButton label={`Theme: ${now}. Switch to ${NEXT[now]}`} tipSide="top" onClick={() => setTheme(NEXT[now])}>
      <Icon />
    </IconButton>
  );
}
