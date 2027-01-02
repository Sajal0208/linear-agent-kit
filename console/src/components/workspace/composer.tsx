"use client";

import { useLayoutEffect, useRef } from "react";
import { ArrowUp, Brain, Database, Hand, ListChecks, Pencil, Square, Zap } from "lucide-react";
import { EFFORTS, MODELS, MODES, type Effort, type Mode, type ModelId } from "@/lib/agent/types";
import { cn } from "@/lib/utils";
import { isComposing } from "./lib/browser";
import { EFFORT_LABEL, MODE_LABEL } from "./lib/format";
import { Picker, type Option } from "./primitives";
import { useWorkspace } from "./provider";

export type Options = { model: ModelId; effort: Effort; mode: Mode; dbTarget: string | null };

const MODEL_OPTIONS = MODELS.map((m) => ({ value: m.id, label: m.label }));
const EFFORT_OPTIONS = EFFORTS.map((e) => ({ value: e, label: EFFORT_LABEL[e] }));
const MODE_OPTIONS = MODES.map((m) => ({ value: m, ...MODE_LABEL[m] }));
const MODE_ICON = { ask: Hand, edits: Pencil, auto: Zap, plan: ListChecks };
const NO_DB = "";

export function ModelPickers({ options, onChange }: { options: Pick<Options, "model" | "effort">; onChange: (change: Partial<Options>) => void }) {
  return (
    <>
      <Picker label="Model" value={options.model} options={MODEL_OPTIONS} onChange={(model) => onChange({ model })} />
      <Picker label="Effort" value={options.effort} options={EFFORT_OPTIONS} onChange={(effort) => onChange({ effort })} icon={<Brain aria-hidden className="size-3.5" />} />
    </>
  );
}

function useDbOptions(current: string | null): Option<string>[] {
  const { status } = useWorkspace();
  const targets = status?.db.targets ?? [];
  const names = [...new Set([...targets.map((t) => t.name), ...(current ? [current] : [])])];
  return [
    { value: NO_DB, label: "No database", help: names.length ? undefined : "Open a Daypass lease to add one" },
    ...names.map((name) => {
      const t = targets.find((x) => x.name === name);
      const until = t?.expiresAt && new Date(t.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      return { value: name, label: name, help: t?.open ? (until ? `Read-only, open until ${until}` : "Read-only, open") : "No open lease" };
    }),
  ];
}

export function Composer({ value, onChange, onSubmit, options, onOptions, busy = false, onStop, placeholder, blocked = false, readOnly = false, autoFocus, leading }: {
  value: string;
  onChange: (text: string) => void;
  onSubmit: () => void;
  options: Options;
  onOptions: (change: Partial<Options>) => void;
  /** An agent is at work: sending queues the message, and Stop is shown. */
  busy?: boolean;
  onStop?: () => void;
  placeholder: string;
  /** Typing works, sending does not. */
  blocked?: boolean;
  /** The agent can't change anything here, so there are no permissions to choose. */
  readOnly?: boolean;
  autoFocus?: boolean;
  /** Extra pickers before the usual ones. */
  leading?: React.ReactNode;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const dbOptions = useDbOptions(options.dbTarget);
  const ModeIcon = MODE_ICON[options.mode];
  const canSend = !blocked && value.trim() !== "";

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.4))}px`;
  }, [value]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Enter" || e.shiftKey || isComposing(e)) return;
    e.preventDefault();
    if (canSend) onSubmit();
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) onSubmit();
      }}
      onClick={(e) => e.target === e.currentTarget && ref.current?.focus()}
      className="rounded-2xl border border-input bg-card shadow-sm focus-within:border-ring/60 dark:shadow-none"
    >
      <textarea
        ref={ref}
        data-composer
        rows={2}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        aria-label="Message to the agent"
        placeholder={placeholder}
        className="block w-full resize-none bg-transparent px-4 pt-3 pb-1 text-base leading-6 outline-none placeholder:text-muted-foreground md:text-sm md:leading-6"
      />
      <div className="flex items-end gap-2 px-2 pb-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center">
          {leading}
          <ModelPickers options={options} onChange={onOptions} />
          {!readOnly && <Picker label="Permissions" value={options.mode} options={MODE_OPTIONS} onChange={(mode) => onOptions({ mode })} icon={<ModeIcon aria-hidden className="size-3.5" />} />}
          <Picker
            label="Database"
            value={options.dbTarget ?? NO_DB}
            options={dbOptions}
            onChange={(v) => onOptions({ dbTarget: v === NO_DB ? null : v })}
            icon={<Database aria-hidden className="size-3.5" />}
          />
        </div>
        {busy && onStop && (
          <button type="button" onClick={onStop} className={cn(roundButton, "bg-foreground text-background hover:bg-foreground/85")} aria-label="Stop the agent">
            <Square className="size-3 fill-current" />
          </button>
        )}
        {(!busy || value.trim() !== "") && (
          <button type="submit" disabled={!canSend} aria-label={busy ? "Queue message" : "Send"} className={cn(roundButton, "bg-primary text-primary-foreground hover:bg-primary/85 disabled:bg-muted disabled:text-muted-foreground")}>
            <ArrowUp className="size-4" />
          </button>
        )}
      </div>
    </form>
  );
}

const roundButton =
  "grid size-8 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card pointer-coarse:size-10";
