"use client";

import { memo, useState } from "react";
import { Brain, ChevronRight, Database, FileText, GitPullRequest, Globe, ListChecks, LoaderCircle, Pencil, Search, Terminal, Wrench } from "lucide-react";
import { cn } from "@/lib/utils";
import { cellText, parseRows, readableInput, type Rows } from "./lib/format";
import { visible } from "./lib/visible";
import { activitySummary, stepLabel, toolKind, type Item, type Step, type ToolKind } from "./lib/timeline";
import { CopyButton } from "./primitives";

const ICON: Record<ToolKind, typeof Brain> = {
  read: FileText, search: Search, edit: Pencil, command: Terminal, database: Database, web: Globe, github: GitPullRequest, plan: ListChecks, other: Wrench,
};

const rowClass =
  "flex min-h-7 w-full items-center gap-2 rounded-md px-1.5 -mx-1.5 text-left text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-9 [&_svg]:size-3.5 [&_svg]:shrink-0";

function Chevron({ open }: { open: boolean }) {
  return <ChevronRight aria-hidden className={cn("transition-transform", open && "rotate-90")} />;
}

/** A run of steps between two messages, folded into one line. */
export const Activity = memo(function Activity({ item, working }: { item: Extract<Item, { kind: "activity" }>; working: boolean }) {
  const { steps } = item;
  const [open, setOpen] = useState(false);
  if (steps.length === 1) return <StepRow step={steps[0]} working={working} />;

  const failed = steps.filter((s) => s.kind === "tool" && s.result?.ok === false).length;
  const last = steps[steps.length - 1];
  return (
    <div className="quiet">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={rowClass}>
        {working ? <LoaderCircle aria-hidden className="animate-spin text-primary" /> : <Chevron open={open} />}
        <span className="min-w-0 truncate">{working ? (last.kind === "tool" ? visible(stepLabel(last)) : "Thinking") : activitySummary(steps)}</span>
        {working && <span className="shrink-0 text-xs">step {steps.length}</span>}
        {failed > 0 && <span className="shrink-0 text-xs text-destructive">{failed} failed</span>}
      </button>
      {open && (
        <div className="mt-0.5 mb-1 ml-2 border-l pl-4">
          {steps.map((s, i) => <StepRow key={s.id + i} step={s} working={working && s === last} />)}
        </div>
      )}
    </div>
  );
});

function StepRow({ step, working }: { step: Step; working: boolean }) {
  const [open, setOpen] = useState(false);
  const Icon = step.kind === "thinking" ? Brain : ICON[toolKind(step.call.name)];
  const running = step.kind === "tool" && !step.result && working;
  return (
    <div className="quiet">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={rowClass}>
        {running ? <LoaderCircle aria-hidden className="animate-spin text-primary" /> : <Icon aria-hidden />}
        <span className="min-w-0 truncate">{step.kind === "thinking" ? "Thought about it" : visible(stepLabel(step))}</span>
        {step.kind === "tool" && step.result?.ok === false && <span className="shrink-0 text-xs text-destructive">Failed</span>}
        <Chevron open={open} />
      </button>
      {open && (step.kind === "thinking" ? <Thought text={step.text} /> : <ToolDetail step={step} />)}
    </div>
  );
}

export function Thought({ text }: { text: string }) {
  return <p className="mt-1 mb-2 max-h-80 overflow-y-auto text-[13px] leading-relaxed whitespace-pre-wrap text-muted-foreground">{text}</p>;
}

function ToolDetail({ step }: { step: Extract<Step, { kind: "tool" }> }) {
  const { call, result } = step;
  const rows = result?.ok ? parseRows(result.output, result.truncated) : null;
  return (
    <div className="mt-1 mb-3 overflow-hidden rounded-lg border bg-card">
      <EditDetail input={call.input} fallback={<TextBlock label="Input" text={readableInput(call.input)} />} />
      {rows ? <RowsTable rows={rows} json={result!.output} /> : result && <TextBlock label={result.ok ? "Output" : "Error"} text={result.output} bad={!result.ok} />}
      {!result && <p className="border-t px-3 py-2 text-xs text-muted-foreground">No output yet.</p>}
      {result?.truncated && <p className="border-t px-3 py-1.5 text-xs text-muted-foreground">Only part of the output was kept.</p>}
    </div>
  );
}

const LONG = 20_000;

function TextBlock({ label, text, bad }: { label: string; text: string; bad?: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? text : text.slice(0, LONG);
  return (
    <div className="not-first:border-t">
      <div className="flex h-7 items-center justify-between pr-1 pl-3 text-xs text-muted-foreground">
        <span className={cn(bad && "text-destructive")}>{label}</span>
        {text && <CopyButton text={text} label={`Copy ${label.toLowerCase()}`} />}
      </div>
      <pre tabIndex={0} className="max-h-80 overflow-auto px-3 pb-2.5 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">
        {visible(shown) || <span className="text-muted-foreground">Nothing</span>}
      </pre>
      {shown.length < text.length && (
        <button type="button" onClick={() => setAll(true)} className="w-full border-t px-3 py-1.5 text-left text-xs text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          Show all {text.length.toLocaleString()} characters
        </button>
      )}
    </div>
  );
}

/** Edits read better as removed and added lines than as JSON. */
function EditDetail({ input, fallback }: { input: string; fallback: React.ReactNode }) {
  let edit: { file_path?: unknown; old_string?: unknown; new_string?: unknown } | null = null;
  try {
    edit = JSON.parse(input);
  } catch {
    // Not JSON, or cut short.
  }
  if (typeof edit?.old_string !== "string" || typeof edit.new_string !== "string") return fallback;
  const lines = (s: string, sign: string, tone: string) =>
    s === "" ? null : s.split("\n").map((l, i) => <div key={sign + i} className={cn("px-3", tone)}><span className="mr-2 opacity-60 select-none">{sign}</span>{visible(l)}</div>);
  return (
    <div>
      <div className="flex h-7 items-center px-3 font-mono text-xs text-muted-foreground"><span className="truncate">{visible(String(edit.file_path ?? ""))}</span></div>
      <pre tabIndex={0} className="max-h-80 overflow-auto pb-2 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">
        {lines(edit.old_string, "−", "bg-diff-del")}
        {lines(edit.new_string, "+", "bg-diff-add")}
      </pre>
    </div>
  );
}

const MAX_ROWS = 100;

function RowsTable({ rows: { columns, rows, note }, json }: { rows: Rows; json: string }) {
  const numeric = columns.map((_, i) => rows.length > 0 && rows.every((r) => typeof r[i] === "number" || r[i] === null));
  return (
    <div className="border-t">
      <div className="flex h-7 items-center justify-between pr-1 pl-3 text-xs text-muted-foreground">
        <span className="truncate">{note !== null ? visible(note) : (rows.length === 1 ? "1 row" : `${rows.length.toLocaleString()} rows`)}{rows.length > MAX_ROWS && `, first ${MAX_ROWS} shown`}</span>
        <CopyButton text={json} label="Copy as JSON" />
      </div>
      <div tabIndex={0} className="max-h-96 overflow-auto">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 bg-muted">
            <tr>{columns.map((c, i) => <th key={i} scope="col" className={cn("px-3 py-1.5 font-medium whitespace-nowrap", numeric[i] ? "text-right" : "text-left")}>{visible(c)}</th>)}</tr>
          </thead>
          <tbody>
            {rows.slice(0, MAX_ROWS).map((r, n) => (
              <tr key={n} className="border-t">
                {columns.map((_, i) => (
                  <td key={i} title={visible(cellText(r[i]))} className={cn("max-w-72 truncate px-3 py-1.5 tabular-nums", numeric[i] && "text-right", r[i] == null && "text-muted-foreground italic")}>
                    {visible(cellText(r[i]))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
