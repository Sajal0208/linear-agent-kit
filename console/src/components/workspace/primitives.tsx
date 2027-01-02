"use client";

import { useRef, useState } from "react";
import { Dialog as D } from "@base-ui/react/dialog";
import { Select as S } from "@base-ui/react/select";
import { Tooltip } from "@base-ui/react/tooltip";
import { Check, ChevronDown, Copy, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useIsMac } from "./lib/browser";
import { keyLabel, keysFor, type ShortcutId } from "./lib/shortcuts";

const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function Kbd({ keys, className }: { keys: string[]; className?: string }) {
  const mac = useIsMac();
  return (
    <kbd className={cn("inline-flex gap-px font-sans text-xs text-muted-foreground", className)}>
      {keys.map((k) => <span key={k} className="min-w-3.5 text-center">{keyLabel(k, mac)}</span>)}
    </kbd>
  );
}

type IconButtonProps = React.ComponentProps<"button"> & {
  /** The tooltip, and the name for screen readers unless aria-label says more. */
  label: string; shortcut?: ShortcutId; tipSide?: "top" | "bottom" };

export function IconButton({ label, shortcut, tipSide = "bottom", className, ...props }: IconButtonProps) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        aria-label={label}
        className={cn(
          "inline-flex h-7 min-w-7 shrink-0 items-center justify-center gap-1.5 rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 pointer-coarse:h-9 pointer-coarse:min-w-9 [&_svg]:size-4",
          focusRing,
          className,
        )}
        {...props}
        type={props.type ?? "button"}
      />
      <Tooltip.Portal>
        <Tooltip.Positioner side={tipSide} sideOffset={6} className="z-[60]">
          <Tooltip.Popup className="flex items-center gap-2 rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md">
            {label}
            {shortcut && <Kbd keys={keysFor(shortcut)} />}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function CopyButton({ text, label = "Copy", className }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch {
      toast.error("The browser blocked copying. Select the text and copy it by hand.");
    }
  }
  return (
    <IconButton label={done ? "Copied" : label} tipSide="top" onClick={copy} className={cn("h-6 min-w-6 [&_svg]:size-3.5", className)}>
      {done ? <Check /> : <Copy />}
    </IconButton>
  );
}

/** A command to run in a terminal, with a copy button. */
export function Command({ children }: { children: string }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted pl-2 align-middle">
      <code className="overflow-x-auto py-1 font-mono text-xs whitespace-nowrap text-foreground">{children}</code>
      <CopyButton text={children} label="Copy command" />
    </span>
  );
}

const TILE_HUES = [255, 160, 300, 75, 200, 340, 130, 25];

export function RepoTile({ label, className }: { label: string; className?: string }) {
  const parts = label.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  const initials = ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? parts[0]?.[1] ?? "")).toUpperCase();
  const hue = TILE_HUES[[...label].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TILE_HUES.length];
  return (
    <span
      aria-hidden
      // Drawn with CSS, so the letters are never part of a control's name.
      data-initials={initials}
      style={{ "--hue": hue } as React.CSSProperties}
      className={cn(
        "grid size-4 shrink-0 place-items-center rounded-[4px] before:content-[attr(data-initials)] bg-[oklch(0.93_0.05_var(--hue))] text-[8px] font-bold text-[oklch(0.42_0.13_var(--hue))] dark:bg-[oklch(0.3_0.06_var(--hue))] dark:text-[oklch(0.84_0.1_var(--hue))]",
        className,
      )}
    />
  );
}

export type Option<T extends string> = { value: T; label: string; help?: string };

export const pickerClass = cn(
  "inline-flex h-7 max-w-full items-center gap-1 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground data-popup-open:bg-muted data-popup-open:text-foreground disabled:opacity-50 pointer-coarse:h-9",
  focusRing,
);
export const popupClass =
  "max-h-(--available-height) min-w-44 origin-(--transform-origin) overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg outline-none transition-[opacity,scale] duration-100 data-ending-style:scale-97 data-ending-style:opacity-0 data-starting-style:scale-97 data-starting-style:opacity-0";
export const popupItemClass =
  "grid cursor-default grid-cols-[1rem_1fr] items-center gap-x-2 rounded-md px-2 py-1.5 text-[13px] outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-50";

export function Picker<T extends string>({ label, value, options, onChange, icon, disabled }: {
  /** Read by screen readers before the value. */
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (value: T) => void;
  icon?: React.ReactNode;
  disabled?: boolean;
}) {
  const current = options.find((o) => o.value === value)?.label ?? value;
  return (
    <S.Root value={value} onValueChange={(v) => v !== null && onChange(v as T)} disabled={disabled}>
      <S.Trigger aria-label={`${label}: ${current}`} className={pickerClass}>
        {icon}
        <span className="truncate">{current}</span>
        <ChevronDown aria-hidden className="size-3 shrink-0 opacity-60" />
      </S.Trigger>
      <S.Portal>
        <S.Positioner side="top" align="start" sideOffset={6} alignItemWithTrigger={false} className="z-[60]">
          <S.Popup className={popupClass}>
            <S.List>
              {options.map((o) => (
                <S.Item key={o.value} value={o.value} className={popupItemClass}>
                  <S.ItemIndicator className="col-start-1"><Check className="size-3.5" /></S.ItemIndicator>
                  <S.ItemText className="col-start-2">{o.label}</S.ItemText>
                  {o.help && <span className="col-start-2 text-xs text-muted-foreground">{o.help}</span>}
                </S.Item>
              ))}
            </S.List>
          </S.Popup>
        </S.Positioner>
      </S.Portal>
    </S.Root>
  );
}

const backdropClass = "fixed inset-0 z-50 bg-black/30 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 dark:bg-black/60";

export function Modal({ open, onOpenChange, title, description, hideTitle, className, children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  hideTitle?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Backdrop className={backdropClass} />
        <D.Popup
          className={cn(
            "workspace fixed top-[12vh] left-1/2 z-50 flex max-h-[76vh] w-[calc(100vw-1.5rem)] max-w-lg -translate-x-1/2 flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl outline-none transition-[opacity,scale] duration-150 data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0",
            className,
          )}
        >
          <div className={cn("flex items-start gap-3 px-4 pt-3.5 pb-2", hideTitle && "sr-only")}>
            <div className="min-w-0 flex-1">
              <D.Title className="text-sm font-semibold">{title}</D.Title>
              {description && <D.Description className="mt-0.5 text-[13px] text-muted-foreground">{description}</D.Description>}
            </div>
            {!hideTitle && (
              <D.Close aria-label="Close" className={cn("-mr-1 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground", focusRing)}>
                <X className="size-4" />
              </D.Close>
            )}
          </div>
          {children}
        </D.Popup>
      </D.Portal>
    </D.Root>
  );
}

/** A panel that slides over the page on narrow screens. */
export function Sheet({ open, onOpenChange, side, title, children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  side: "left" | "right";
  title: string;
  children: React.ReactNode;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Backdrop className={backdropClass} />
        <D.Popup
          className={cn(
            "workspace fixed inset-y-0 z-50 flex flex-col bg-background text-foreground shadow-2xl outline-none transition-transform duration-200 ease-[cubic-bezier(0.25,1,0.5,1)]",
            side === "left"
              ? "left-0 w-[min(20rem,86vw)] border-r data-ending-style:-translate-x-full data-starting-style:-translate-x-full"
              : "right-0 w-[min(34rem,100vw)] border-l data-ending-style:translate-x-full data-starting-style:translate-x-full",
          )}
        >
          <D.Title className="sr-only">{title}</D.Title>
          {children}
        </D.Popup>
      </D.Portal>
    </D.Root>
  );
}

/** The draggable edge of a side panel. `edge` is the side of the panel it sits on. */
export function ResizeHandle({ label, edge, width, min, max, initial, onResize }: {
  label: string;
  edge: "left" | "right";
  width: number;
  min: number;
  max: number;
  initial: number;
  onResize: (width: number) => void;
}) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const clamp = (w: number) => Math.round(Math.min(max, Math.max(min, w)));
  const grow = edge === "right" ? 1 : -1;
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, width };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => drag.current && onResize(clamp(drag.current.width + (e.clientX - drag.current.x) * grow))}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={() => onResize(initial)}
      onKeyDown={(e) => {
        const step = e.key === "ArrowRight" ? 16 : e.key === "ArrowLeft" ? -16 : 0;
        if (!step) return;
        e.preventDefault();
        onResize(clamp(width + step * grow));
      }}
      className={cn(
        "absolute inset-y-0 z-10 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-px after:-translate-x-1/2 hover:after:bg-ring/60 focus-visible:after:w-0.5 focus-visible:after:bg-ring",
        edge === "right" ? "-right-1" : "-left-1",
      )}
    />
  );
}
