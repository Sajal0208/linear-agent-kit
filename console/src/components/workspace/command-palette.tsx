"use client";

import { useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, CircleHelp, GitPullRequest, MessageSquare, Plus, ScanSearch, Search, SquarePen } from "lucide-react";
import { age } from "@/lib/age";
import { cn } from "@/lib/utils";
import { statusView } from "./lib/format";
import { keysFor, type ShortcutId } from "./lib/shortcuts";
import { Kbd, Modal } from "./primitives";
import { useWorkspace } from "./provider";
import { Status } from "./status";

type Entry = { id: string; label: string; icon: React.ReactNode; hint?: React.ReactNode; words?: string; shortcut?: ShortcutId; run: () => void };

export function CommandPalette() {
  const { dialog, setDialog } = useWorkspace();
  return (
    <Modal open={dialog === "palette"} onOpenChange={(o) => setDialog(o ? "palette" : null)} title="Search and commands" hideTitle>
      {/* Mounted only while open, so every visit starts with an empty search. */}
      <Palette />
    </Modal>
  );
}

function Palette() {
  const router = useRouter();
  const { threads, repo, setDialog } = useWorkspace();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  const groups = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const match = (e: Entry) => words.every((w) => `${e.label} ${e.words ?? ""}`.toLowerCase().includes(w));
    const go = (path: string) => () => router.push(path);
    const commands: Entry[] = [
      { id: "new", label: "New thread", icon: <SquarePen />, shortcut: "newThread", run: go("/") },
      { id: "review", label: "Review a PR", icon: <ScanSearch />, words: "pull request", run: () => setDialog("review") },
      { id: "runs", label: "Runs", icon: <Activity />, words: "linear cyrus", run: go("/runs") },
      { id: "prs", label: "Pull requests", icon: <GitPullRequest />, words: "pr merge", run: go("/prs") },
      { id: "new-run", label: "New run", icon: <Plus />, words: "linear cyrus ticket", run: go("/runs/new") },
      { id: "help", label: "Keyboard shortcuts", icon: <CircleHelp />, shortcut: "help", run: () => setDialog("help") },
    ];
    const found: Entry[] = [...(threads ?? [])]
      .sort((a, b) => Number(a.archived) - Number(b.archived) || b.updatedAt.localeCompare(a.updatedAt))
      .map((t) => {
        const view = t.archived ? null : statusView(t.status);
        const labels = t.repos.map((r) => repo(r.repoId)?.label ?? r.repoId).join(" ");
        return {
          id: t.id,
          label: t.title,
          icon: t.kind === "review" ? <ScanSearch /> : <MessageSquare />,
          words: `${labels} ${t.repos.map((r) => r.branch).join(" ")}`,
          hint: view ? <Status view={view} /> : t.archived ? "Archived" : age(t.updatedAt),
          run: go(`/t/${t.id}`),
        };
      });
    return [
      { name: "Commands", entries: commands.filter(match) },
      // A short list until you search, everything after that.
      { name: "Threads", entries: found.filter(match).slice(0, words.length ? 50 : 8) },
    ].filter((g) => g.entries.length);
  }, [q, threads, repo, router, setDialog]);

  const flat = groups.flatMap((g) => g.entries);
  const at = Math.min(active, flat.length - 1);

  function run(e: Entry) {
    setDialog(null);
    e.run();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing) return;
    const move = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (move && flat.length) {
      e.preventDefault();
      const next = (at + move + flat.length) % flat.length;
      setActive(next);
      listRef.current?.querySelector(`[data-index="${next}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && flat[at]) {
      e.preventDefault();
      run(flat[at]);
    }
  }

  let index = -1;
  return (
    <>
      <div className="flex items-center gap-2.5 border-b px-4">
        <Search aria-hidden className="size-4 text-muted-foreground" />
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={flat[at] ? `${listId}-${at}` : undefined}
          aria-label="Search threads and commands"
          placeholder="Search threads and commands"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground pointer-coarse:text-base"
        />
      </div>
      <div ref={listRef} id={listId} role="listbox" aria-label="Results" className="min-h-0 overflow-y-auto p-2">
        {flat.length === 0 && <p className="px-2 py-6 text-center text-[13px] text-muted-foreground">Nothing matches.</p>}
        {groups.map((g) => (
          <div key={g.name} role="group" aria-label={g.name} className="not-first:mt-2">
            <div aria-hidden className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">{g.name}</div>
            {g.entries.map((e) => {
              const i = ++index;
              return (
                <div
                  key={e.id}
                  id={`${listId}-${i}`}
                  data-index={i}
                  role="option"
                  aria-selected={i === at}
                  onPointerMove={() => setActive(i)}
                  onClick={() => run(e)}
                  className={cn(
                    "flex h-9 items-center gap-2.5 rounded-md px-2 text-[13px] [&_svg]:size-4 [&_svg]:shrink-0",
                    i === at && "bg-accent text-accent-foreground",
                  )}
                >
                  <span aria-hidden className="text-muted-foreground">{e.icon}</span>
                  <span className="min-w-0 flex-1 truncate">{e.label}</span>
                  {e.hint && <span className="text-xs text-muted-foreground">{e.hint}</span>}
                  {e.shortcut && <Kbd keys={keysFor(e.shortcut)} />}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </>
  );
}
