"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { FileDiff, RepoDiff, Thread } from "@/lib/agent/types";
import { cn } from "@/lib/utils";
import { openFiles, parsePatch, type DiffRow } from "./lib/diff";
import { visible } from "./lib/visible";
import { CopyButton, RepoTile } from "./primitives";
import { useWorkspace } from "./provider";
import type { Jump } from "./right-panel";
import { DiffCount } from "./timeline-view";

/** An open file shows this many rows at a time. */
const LAZY = 400;

const STATUS = {
  added: { letter: "A", word: "Added", className: "text-success" },
  modified: { letter: "M", word: "Changed", className: "text-warning" },
  deleted: { letter: "D", word: "Deleted", className: "text-destructive" },
  renamed: { letter: "R", word: "Renamed", className: "text-primary" },
};

const fileKey = (repoId: string, path: string) => `${repoId}:${path}`;

export function ChangesPanel({ thread, diff, error, jump }: { thread: Thread; diff: RepoDiff[] | null; error: string | null; jump: Jump | null }) {
  const { repo } = useWorkspace();
  const scroller = useRef<HTMLDivElement>(null);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});

  const startOpen = useMemo(
    () => openFiles((diff ?? []).flatMap((d) => d.files.map((f) => ({ key: fileKey(d.repoId, f.path), lines: f.additions + f.deletions })))),
    [diff],
  );
  const toggle = useCallback((key: string, next: boolean) => setToggled((t) => ({ ...t, [key]: next })), []);

  function show(repoId: string, path: string) {
    setToggled((t) => ({ ...t, [fileKey(repoId, path)]: true }));
    scroller.current?.querySelector(`[data-file="${CSS.escape(fileKey(repoId, path))}"]`)?.scrollIntoView({ block: "start" });
  }

  const target = jump && diff?.flatMap((d) => d.files.map((file) => ({ repoId: d.repoId, file }))).find((f) => f.file.path === jump.path);
  const targetRepo = target?.repoId;
  useEffect(() => {
    if (!jump || !targetRepo) return;
    setToggled((t) => ({ ...t, [fileKey(targetRepo, jump.path)]: true }));
    // After the file has opened.
    const frame = requestAnimationFrame(() => {
      const file = scroller.current?.querySelector(`[data-file="${CSS.escape(fileKey(targetRepo, jump.path))}"]`);
      const line = jump.line ? file?.querySelector(`[data-line="${jump.line}"]`) : null;
      if (line) line.scrollIntoView({ block: "center" });
      else file?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [jump, targetRepo]);

  const total = diff?.reduce((n, d) => n + d.files.length, 0) ?? 0;
  if (error && !diff) return <Empty>{error}</Empty>;
  if (!diff) return <Empty>{thread.status === "preparing" ? "The code is still being copied." : "Loading changes"}</Empty>;
  if (total === 0) return <Empty>No changes yet. Files the agent edits show up here.</Empty>;

  return (
    <div ref={scroller} className="h-full overflow-y-auto pb-8">
      {error && <p role="alert" className="px-4 pb-2 text-xs text-destructive">Could not refresh: {error}</p>}
      {diff.filter((d) => d.files.length).map((d) => {
        const label = repo(d.repoId)?.label ?? d.repoId;
        return (
          <section key={d.repoId} aria-label={`Changes in ${label}`}>
            <div className="flex items-center gap-2 px-4 pb-1 text-[13px]">
              <RepoTile label={label} />
              <h2 className="font-medium">{label}</h2>
              <span className="text-xs text-muted-foreground">{d.files.length} file{d.files.length === 1 ? "" : "s"}</span>
              <span className="ml-auto"><DiffCount files={d.files} /></span>
            </div>
            <ul className="px-2 pb-3">
              {d.files.map((f) => (
                <li key={f.path}>
                  <button type="button" onClick={() => show(d.repoId, f.path)} className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-9">
                    <StatusLetter file={f} />
                    <FilePath path={f.path} />
                    <DiffCount files={[f]} />
                  </button>
                </li>
              ))}
            </ul>
            {d.files.map((f) => (
              <FileSection
                key={f.path}
                id={fileKey(d.repoId, f.path)}
                file={f}
                open={toggled[fileKey(d.repoId, f.path)] ?? startOpen.has(fileKey(d.repoId, f.path))}
                onToggle={toggle}
                line={target?.file === f ? (jump?.line ?? null) : null}
              />
            ))}
          </section>
        );
      })}
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="px-6 pt-16 text-center text-[13px] text-muted-foreground">{children}</p>;

function StatusLetter({ file }: { file: FileDiff }) {
  const s = STATUS[file.status];
  return <span title={s.word} className={cn("w-3 shrink-0 text-center text-xs font-semibold", s.className)}><span aria-hidden>{s.letter}</span><span className="sr-only">{s.word}</span></span>;
}

/** The folder gives way first, so the file name stays readable. */
function FilePath({ path }: { path: string }) {
  const at = path.lastIndexOf("/") + 1;
  return (
    <span className="flex min-w-0 flex-1" title={visible(path)}>
      <span className="truncate text-muted-foreground">{visible(path.slice(0, at))}</span>
      <span className="max-w-full shrink-0 truncate">{visible(path.slice(at))}</span>
    </span>
  );
}

const FileSection = memo(function FileSection({ id, file, open, onToggle, line }: {
  id: string;
  file: FileDiff;
  open: boolean;
  onToggle: (id: string, open: boolean) => void;
  /** A line to point out, on the new side. */
  line: number | null;
}) {
  return (
    <article data-file={id} aria-label={file.path} className="border-t">
      <div className="sticky top-0 z-[1] flex h-9 items-center bg-background pr-2">
        <button type="button" aria-expanded={open} onClick={() => onToggle(id, !open)} className="flex h-full min-w-0 flex-1 items-center gap-2 px-3 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
          <FilePath path={file.path} />
          <DiffCount files={[file]} />
        </button>
        <CopyButton text={file.path} label="Copy path" />
      </div>
      {open && <Patch file={file} line={line} />}
    </article>
  );
});

function Patch({ file, line }: { file: FileDiff; line: number | null }) {
  const rows = useMemo(() => parsePatch(file.patch), [file.patch]);
  // The start of a file needs no "lines left out" row.
  const from = rows[0]?.type === "hunk" && !rows[0].text && rows[1] && "newLine" in rows[1] && (rows[1].newLine ?? rows[1].oldLine) === 1 ? 1 : 0;
  const at = line ? rows.findIndex((r) => "newLine" in r && r.newLine === line) : -1;
  const [limit, setLimit] = useState(LAZY);
  const shown = Math.max(limit, at + 50);

  if (file.binary) return <Note>Binary file, not shown.</Note>;
  if (file.tooLarge) return <Note>Too large to show here.</Note>;
  return (
    <>
      {file.oldPath && <Note>Renamed from {visible(file.oldPath)}</Note>}
      {rows.length === 0 ? (
        !file.oldPath && <Note>No text changes.</Note>
      ) : (
        <div tabIndex={0} aria-label={`Diff of ${file.path}`} className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <table className="w-full border-collapse font-mono text-xs leading-5">
            <tbody>{rows.slice(from, shown).map((r, i) => <Row key={i} row={r} marked={i + from === at} />)}</tbody>
          </table>
        </div>
      )}
      {rows.length > shown && (
        <button type="button" onClick={() => setLimit(shown + 2000)} className="w-full px-4 py-2 text-left text-xs text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          Show more, {(rows.length - shown).toLocaleString()} lines left
        </button>
      )}
    </>
  );
}

const Note = ({ children }: { children: React.ReactNode }) => <p className="px-4 pb-3 text-xs text-muted-foreground">{children}</p>;

const SIGN = { add: "+", del: "−", context: " " };
const numberClass = "w-px min-w-9 px-1.5 text-right align-top text-muted-foreground tabular-nums select-none";

function Row({ row, marked }: { row: DiffRow; marked: boolean }) {
  if (row.type === "hunk" || row.type === "note") {
    return (
      <tr className={cn("text-muted-foreground", row.type === "hunk" && "bg-muted/60")}>
        <td colSpan={2} className="px-1.5 text-center select-none">{row.type === "hunk" && "⋯"}</td>
        <td className="px-2 whitespace-pre">{visible(row.text)}</td>
      </tr>
    );
  }
  return (
    <tr
      data-line={row.newLine ?? undefined}
      className={cn(row.type === "add" && "bg-diff-add", row.type === "del" && "bg-diff-del", marked && "outline-2 -outline-offset-2 outline-warning")}
    >
      <td className={numberClass}>{row.oldLine}</td>
      <td className={numberClass}>{row.newLine}</td>
      <td className="pr-4 pl-2 whitespace-pre">
        <span className={cn("mr-2 select-none", row.type === "add" && "text-success", row.type === "del" && "text-destructive")}>{SIGN[row.type]}</span>
        {visible(row.text)}
      </td>
    </tr>
  );
}
