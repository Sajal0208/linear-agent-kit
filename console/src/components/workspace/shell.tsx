"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { Tooltip } from "@base-ui/react/tooltip";
import { isLocked } from "./lib/api";
import { useIsMac, useStored } from "./lib/browser";
import { matchShortcut } from "./lib/shortcuts";
import { CommandPalette } from "./command-palette";
import { LockedPage } from "./locked-page";
import { ResizeHandle, Sheet } from "./primitives";
import { useWorkspace, WorkspaceProvider } from "./provider";
import { ReviewDialog } from "./review-dialog";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { Sidebar } from "./sidebar";
import { useSidebar } from "./sidebar-opener";

export function WorkspaceShell({ children }: { children: React.ReactNode }) {
  return (
    <Tooltip.Provider delay={400}>
      <WorkspaceProvider>
        <Gate>{children}</Gate>
      </WorkspaceProvider>
    </Tooltip.Provider>
  );
}

/** Takes the whole workspace down while the browser is locked, so nothing keeps calling. It loads afresh after. */
function Gate({ children }: { children: React.ReactNode }) {
  const { down } = useWorkspace();
  return isLocked(down) ? <LockedPage /> : <Shell>{children}</Shell>;
}

const SIDEBAR = { min: 200, max: 420, initial: 264 };

function Shell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { id } = useParams<{ id?: string }>();
  const mac = useIsMac();
  const sidebar = useSidebar();
  const [width, setWidth] = useStored("agent-console:sidebar-width", SIDEBAR.initial);
  const { dialog, setDialog, panelOpen, setPanelOpen, stop } = useWorkspace();

  // A phone starts on the thread, and choosing one closes the sheet.
  const { wide, setOpen } = sidebar;
  useEffect(() => {
    if (!wide) setOpen(false);
  }, [id, wide, setOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el?.closest?.("input, textarea, select, [contenteditable=true]");
      const hit = matchShortcut(e, mac, typing);
      if (!hit || e.defaultPrevented || e.isComposing) return;
      if (hit === "stop" && !id) return;
      e.preventDefault();
      if (hit === "palette") setDialog(dialog === "palette" ? null : "palette");
      else if (hit === "help") setDialog("help");
      else if (hit === "newThread") router.push("/");
      else if (hit === "sidebar") sidebar.setOpen(!sidebar.open);
      else if (hit === "panel") setPanelOpen(!panelOpen);
      else if (id) stop(id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mac, id, dialog, setDialog, router, sidebar, panelOpen, setPanelOpen, stop]);

  return (
    <div className="workspace flex h-dvh overflow-hidden bg-background text-sm">
      <a href="#main" className="sr-only z-50 rounded-md bg-popover px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        Skip to the conversation
      </a>
      {wide
        ? sidebar.open && (
            <aside aria-label="Threads" className="relative shrink-0 border-r bg-sidebar" style={{ width }}>
              <Sidebar current={id ?? null} onCollapse={() => sidebar.setOpen(false)} />
              <ResizeHandle label="Resize the thread list" edge="right" width={width} {...SIDEBAR} onResize={setWidth} />
            </aside>
          )
        : (
            <Sheet open={sidebar.open} onOpenChange={sidebar.setOpen} side="left" title="Threads">
              {/* Going somewhere closes the sheet, even when that is the page already open. */}
              <div className="h-full" onClick={(e) => (e.target as HTMLElement).closest("a, nav button") && sidebar.setOpen(false)}>
                <Sidebar current={id ?? null} onCollapse={() => sidebar.setOpen(false)} />
              </div>
            </Sheet>
          )}
      <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 outline-none">{children}</main>
      <CommandPalette />
      <ReviewDialog />
      <ShortcutsDialog />
    </div>
  );
}
