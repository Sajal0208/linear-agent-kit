"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Ban, Check, ChevronDown, Clock, ShieldQuestion } from "lucide-react";
import { toast } from "sonner";
import type { Decision } from "@/lib/agent/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api, errorText } from "./lib/api";
import { isComposing } from "./lib/browser";
import { alwaysLabel } from "./lib/format";
import type { Item } from "./lib/timeline";
import { visible } from "./lib/visible";

const ANSWER = {
  allow: { text: "Allowed once", icon: Check },
  allow_always: { text: "Allowed from now on", icon: Check },
  deny: { text: "Denied", icon: Ban },
  expired: { text: "Not answered in time", icon: Clock },
};

export function ApprovalCard({ threadId, item, open }: {
  threadId: string;
  item: Extract<Item, { kind: "approval" }>;
  /** False once nobody is waiting for the answer any more. */
  open: boolean;
}) {
  const { approval, answer } = item;
  const [sent, setSent] = useState<Decision | null>(null);
  const [denying, setDenying] = useState(false);
  const [seen, setSeen] = useState(false);
  const locked = sent !== null || !seen;
  const note = useRef<HTMLInputElement>(null);

  async function decide(decision: Decision) {
    setSent(decision);
    try {
      const text = decision === "deny" ? note.current?.value.trim() : "";
      await api(`/api/threads/${threadId}/approvals/${approval.id}`, { decision, ...(text ? { note: text } : {}) });
    } catch (e) {
      toast.error(errorText(e));
      setSent(null);
    }
  }

  if (answer || !open) {
    const { text, icon: Icon } = ANSWER[answer?.decision ?? "expired"];
    return (
      <details className="quiet text-[13px] text-muted-foreground">
        <summary className="-mx-1.5 flex min-h-7 cursor-pointer list-none items-center gap-2 rounded-md px-1.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <Icon aria-hidden className={cn("size-3.5 shrink-0", answer?.decision === "deny" && "text-destructive")} />
          <span className="min-w-0 truncate">{text}: {visible(approval.title)}</span>
        </summary>
        <pre className="mt-1 max-h-60 overflow-auto rounded-lg border bg-card p-3 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{visible(approval.detail)}</pre>
        {answer?.note && <p className="mt-1">You said: {answer.note}</p>}
      </details>
    );
  }

  return (
    <section aria-label={`Approval needed: ${approval.title}`} className="overflow-hidden rounded-xl border border-warning/50 bg-card">
      <div className="flex items-start gap-2.5 px-4 pt-3 pb-2">
        <ShieldQuestion aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        <h3 className="min-w-0 flex-1 text-sm font-medium">{visible(approval.title)}</h3>
      </div>
      <Detail text={visible(approval.detail)} onSeen={setSeen} />
      {denying ? (
        <form
          className="flex flex-wrap gap-2 p-4 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            decide("deny");
          }}
        >
          <input
            ref={note}
            autoFocus
            maxLength={1000}
            aria-label="What should the agent do instead? Optional"
            placeholder="What should it do instead? (optional)"
            onKeyDown={(e) => e.key === "Escape" && !isComposing(e) && setDenying(false)}
            className="h-8 min-w-40 flex-1 rounded-lg border border-input bg-background px-2.5 text-[13px] outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10 pointer-coarse:text-base"
          />
          <Button type="submit" variant="destructive" disabled={sent !== null} className="pointer-coarse:h-10">Deny</Button>
          <Button type="button" variant="ghost" onClick={() => setDenying(false)} className="pointer-coarse:h-10">Back</Button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2 p-4 pt-3 *:pointer-coarse:h-10">
          <Button disabled={locked} onClick={() => decide("allow")}>{sent === "allow" ? "Allowing" : "Allow once"}</Button>
          {approval.canRemember && <Button variant="outline" disabled={locked} onClick={() => decide("allow_always")}>{alwaysLabel(approval.tool)}</Button>}
          <Button variant="ghost" disabled={sent !== null} onClick={() => setDenying(true)}>Deny</Button>
          {!seen && <p className="self-center text-xs text-muted-foreground">Show all of it to allow it.</p>}
        </div>
      )}
    </section>
  );
}

const LINE = 20;
const CLOSED = 14 * LINE;

/** All of what will run. When it does not fit, it says how much is hidden, and `onSeen` stays false until it is shown. */
function Detail({ text, onSeen }: { text: string; onSeen: (seen: boolean) => void }) {
  const ref = useRef<HTMLPreElement>(null);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(0);

  // Measured and not counted from newlines: one long line wraps into many.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const lines = open ? 0 : Math.ceil((el.scrollHeight - el.clientHeight) / LINE);
      setHidden(lines);
      onSeen(lines <= 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, text, onSeen]);

  return (
    <div className="mx-4 overflow-hidden rounded-lg bg-muted">
      <pre ref={ref} dir="ltr" style={open ? undefined : { maxHeight: CLOSED }} className="overflow-hidden px-3 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere] before:block before:h-2.5 after:block after:h-2.5">{text}</pre>
      {hidden > 0 && (
        <button type="button" onClick={() => setOpen(true)} className="flex w-full items-center gap-1.5 border-t border-warning/40 px-3 py-2 text-left text-xs font-medium text-warning outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-10">
          <ChevronDown aria-hidden className="size-3.5" /> Show {hidden} more line{hidden === 1 ? "" : "s"}
        </button>
      )}
    </div>
  );
}
