"use client";

import { useRouter } from "next/navigation";
import { PanelLeft, SquarePen } from "lucide-react";
import { useMedia, useStored } from "./lib/browser";
import { IconButton } from "./primitives";

/** Docked and sheet sidebars open and close apart, so a phone never starts with the sheet over the page. */
export function useSidebar() {
  const wide = useMedia("(min-width: 768px)");
  const [docked, setDocked] = useStored("agent-console:sidebar-open", true);
  const [sheet, setSheet] = useStored("agent-console:sidebar-sheet", false);
  return wide ? { wide, open: docked, setOpen: setDocked } : { wide, open: sheet, setOpen: setSheet };
}

/** Shown at the start of a page header while the sidebar is closed. */
export function SidebarOpener() {
  const router = useRouter();
  const { wide, open, setOpen } = useSidebar();
  if (wide && open) return null;
  return (
    <span className="flex shrink-0 items-center">
      <IconButton label="Show threads" shortcut="sidebar" onClick={() => setOpen(true)}><PanelLeft /></IconButton>
      <IconButton label="New thread" shortcut="newThread" onClick={() => router.push("/")}><SquarePen /></IconButton>
    </span>
  );
}
