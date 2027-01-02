"use client";

import { useState } from "react";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command } from "./primitives";
import { useWorkspace } from "./provider";

/** The server answers nothing until this browser has opened the private link once. */
export function LockedPage() {
  const { refresh } = useWorkspace();
  const [state, setState] = useState<"idle" | "checking" | "still">("idle");

  async function retry() {
    setState("checking");
    await refresh();
    // Once it is unlocked this page is gone.
    setState("still");
  }

  return (
    <main className="workspace grid h-dvh place-items-center overflow-y-auto bg-background p-6 text-sm">
      <div className="grid w-full max-w-sm justify-items-start gap-4">
        <Lock aria-hidden className="size-5 text-muted-foreground" />
        <div className="grid gap-1.5">
          <h1 className="text-lg font-semibold">This browser is locked</h1>
          <p className="leading-relaxed text-muted-foreground">
            The workspace can change code and read databases, so it opens only through its private link. Run this in the console folder. It starts the app and opens the link in your default browser.
          </p>
        </div>
        <Command>pnpm workspace</Command>
        <Button onClick={retry} disabled={state === "checking"} className="px-4 pointer-coarse:h-10">{state === "checking" ? "Checking" : "Try again"}</Button>
        <p role="status" className="min-h-5 text-[13px] text-muted-foreground">{state === "still" && "Still locked. Open the link in this same browser."}</p>
      </div>
    </main>
  );
}
