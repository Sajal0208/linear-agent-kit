import { CircleAlert, CircleCheck, CirclePause, Hand, LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { StatusView } from "./lib/format";

const TONE = {
  busy: { icon: LoaderCircle, className: "text-primary" },
  attention: { icon: Hand, className: "text-warning" },
  good: { icon: CircleCheck, className: "text-success" },
  bad: { icon: CircleAlert, className: "text-destructive" },
  quiet: { icon: CirclePause, className: "text-muted-foreground" },
};

/** Always an icon and a word, so status never depends on colour. */
export function Status({ view, className }: { view: StatusView; className?: string }) {
  const { icon: Icon, className: tone } = TONE[view.tone];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 text-xs font-medium", tone, className)}>
      <Icon aria-hidden className={cn("size-3.5", view.tone === "busy" && "animate-spin [animation-duration:1.4s]")} />
      {view.label}
    </span>
  );
}
