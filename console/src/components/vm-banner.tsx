"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function VmBanner({ fix }: { fix: string }) {
  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <p className="font-medium">VM unreachable over SSH. The office IP probably changed.</p>
      <p className="mt-1 text-muted-foreground">Run this, then revoke the old rule (runbook “Known caveats”):</p>
      <div className="mt-2 flex items-start gap-2">
        <code className="min-w-0 flex-1 rounded bg-muted p-2 font-mono text-xs break-all">{fix}</code>
        <Button
          size="sm"
          variant="outline"
          onClick={() => navigator.clipboard.writeText(fix).then(() => toast.success("Copied"))}
        >
          Copy
        </Button>
      </div>
    </div>
  );
}
