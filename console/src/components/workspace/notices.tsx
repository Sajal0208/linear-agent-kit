"use client";

import { CircleAlert, Info } from "lucide-react";
import type { WorkspaceStatus } from "@/lib/agent/types";
import { cn } from "@/lib/utils";
import type { ApiError } from "./lib/api";
import { leaseCommand, usd } from "./lib/format";
import { Command } from "./primitives";
import { useWorkspace } from "./provider";

export function Notice({ tone = "info", children, className }: { tone?: "info" | "bad"; children: React.ReactNode; className?: string }) {
  const Icon = tone === "bad" ? CircleAlert : Info;
  return (
    <div
      role={tone === "bad" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 rounded-lg border px-3 py-2 text-[13px]",
        tone === "bad" ? "border-destructive/30 bg-destructive/8" : "bg-muted/60",
        className,
      )}
    >
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone === "bad" ? "text-destructive" : "text-muted-foreground")} />
      <div className="min-w-0 flex-1 leading-relaxed">{children}</div>
    </div>
  );
}

const Code = ({ children }: { children: string }) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{children}</code>;

/** True when a new message can work at all. */
export function canRun(status: WorkspaceStatus | null, down: ApiError | null): boolean {
  return !down && !!status?.available && (status.engine === "demo" || status.hasKey) && status.spentUsd < status.budgetUsd;
}

/** What is missing and the one thing to do about it, most basic problem first. */
export function SetupNotice({ dbTarget }: { dbTarget: string | null }) {
  const { status, down } = useWorkspace();
  if (down?.status) return <Notice tone="bad">{down.message}</Notice>;
  if (down) return <Notice tone="bad">The server is not answering. Start it with <Command>pnpm workspace</Command> in the console folder.</Notice>;
  if (!status) return null;
  if (!status.available) return <Notice>The workspace runs only on your own machine. Open the console there.</Notice>;
  if (status.engine === "claude" && !status.hasKey) {
    return <Notice>No API key yet. Add <Code>ANTHROPIC_API_KEY</Code> to <Code>console/.env.local</Code> and restart the server.</Notice>;
  }
  if (status.repos.length === 0) return <Notice>No repos yet. List them in <Code>console/config/workspace.local.json</Code>.</Notice>;
  if (status.spentUsd >= status.budgetUsd) {
    return <Notice>The {usd(status.budgetUsd)} spend cap is used up. Raise <Code>AGENT_BUDGET_USD</Code> and restart the server.</Notice>;
  }
  if (dbTarget && !status.db.installed) return <Notice>Daypass is not installed, so the agent can&apos;t read a database.</Notice>;
  if (dbTarget && !status.db.targets.find((t) => t.name === dbTarget)?.open) {
    return <Notice>No open lease for {dbTarget}. Run <Command>{leaseCommand(dbTarget)}</Command></Notice>;
  }
  return null;
}
