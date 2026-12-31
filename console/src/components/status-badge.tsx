import { cn } from "@/lib/utils";
import type { RunStatus } from "@/lib/runs";

const STYLE: Record<RunStatus, { dot: string; text: string }> = {
  queued: { dot: "bg-muted-foreground/50", text: "text-muted-foreground" },
  working: { dot: "bg-sky-500", text: "text-sky-700 dark:text-sky-300" },
  asked: { dot: "bg-amber-500", text: "text-amber-700 dark:text-amber-300" },
  "pr-open": { dot: "bg-violet-500", text: "text-violet-700 dark:text-violet-300" },
  merged: { dot: "bg-emerald-500", text: "text-emerald-700 dark:text-emerald-300" },
  failed: { dot: "bg-red-500", text: "text-red-700 dark:text-red-300" },
  stopped: { dot: "bg-muted-foreground/30", text: "text-muted-foreground" },
};

export const STATUS_LABEL: Record<RunStatus, string> = {
  queued: "Waiting",
  working: "Working",
  asked: "Needs your answer",
  "pr-open": "PR ready",
  merged: "Merged",
  failed: "Failed",
  stopped: "Closed",
};

export function StatusBadge({ status, className }: { status: RunStatus; className?: string }) {
  const s = STYLE[status];
  const live = status === "working" || status === "asked";
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border bg-card px-2.5 py-0.5 text-xs font-medium whitespace-nowrap", s.text, className)}>
      <span className="relative flex size-2">
        {live && <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-60", s.dot)} />}
        <span className={cn("relative inline-flex size-2 rounded-full", s.dot)} />
      </span>
      {STATUS_LABEL[status]}
    </span>
  );
}
