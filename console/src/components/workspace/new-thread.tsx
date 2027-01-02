"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Menu } from "@base-ui/react/menu";
import { Bug, Check, ChevronDown, Database, FolderGit2, Map as MapIcon, ScanSearch } from "lucide-react";
import { toast } from "sonner";
import { MODELS, type Thread, type WorkspaceRepo } from "@/lib/agent/types";
import { cn } from "@/lib/utils";
import { Composer } from "./composer";
import { api, errorText } from "./lib/api";
import { draftKey, store, useStored } from "./lib/browser";
import { DEFAULTS, DEFAULTS_KEY } from "./lib/defaults";
import { withStarter } from "./lib/format";
import { canRun, SetupNotice } from "./notices";
import { pickerClass, popupClass, popupItemClass, RepoTile } from "./primitives";
import { useWorkspace } from "./provider";
import { SidebarOpener } from "./sidebar-opener";

const STARTERS = [
  { icon: MapIcon, label: "Explain this codebase", text: "Explain how this codebase is laid out, where the main flows start, and what I should read first." },
  { icon: Bug, label: "Find and fix a bug", text: "Find the cause of this bug, fix it, and add a test that fails without the fix:\n\n" },
  { icon: Database, label: "Ask the database", text: "Use the database to answer this, and show me the query you ran:\n\n" },
];

export function NewThread() {
  const router = useRouter();
  const { status, down, upsert, setDialog } = useWorkspace();
  const [text, setText] = useStored(draftKey("new"), "");
  const [saved, setSaved] = useStored(DEFAULTS_KEY, DEFAULTS);
  const [busy, setBusy] = useState(false);

  const repos = status?.repos ?? [];
  const known = saved.repoIds.filter((id) => repos.some((r) => r.id === id));
  const repoIds = known.length ? known : repos.slice(0, 1).map((r) => r.id);
  // Saved choices can name a model that no longer exists.
  const options = { ...DEFAULTS, ...saved, repoIds, model: MODELS.some((m) => m.id === saved.model) ? saved.model : DEFAULTS.model };

  async function start() {
    setBusy(true);
    try {
      const { thread } = await api<{ thread: Thread }>("/api/threads", { ...options, prompt: text.trim() });
      store(draftKey("new"), null);
      upsert(thread);
      router.push(`/t/${thread.id}`);
    } catch (e) {
      toast.error(errorText(e));
      setBusy(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center px-3"><SidebarOpener /></header>
      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 pb-10">
        <div className="my-auto w-full max-w-(--chat-width) py-6 md:-translate-y-6">
          <h1 className="mb-4 text-xl font-semibold tracking-tight text-balance">What should the agent work on?</h1>
          <div className="mb-2 empty:hidden"><SetupNotice dbTarget={options.dbTarget} /></div>
          <Composer
            autoFocus
            value={text}
            onChange={setText}
            onSubmit={start}
            options={options}
            onOptions={(change) => setSaved({ ...options, ...change })}
            blocked={busy || !repoIds.length || !canRun(status, down)}
            placeholder="Describe a change, or ask about the code"
            leading={repos.length > 0 && <RepoPicker repos={repos} value={repoIds} onChange={(ids) => setSaved({ ...options, repoIds: ids })} />}
          />
          <div className="mt-3 flex flex-wrap gap-x-1 gap-y-0.5">
            {STARTERS.map(({ icon: Icon, label, text: starter }) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  const next = withStarter(text, starter, STARTERS.map((s) => s.text));
                  setText(next);
                  const el = document.querySelector<HTMLTextAreaElement>("[data-composer]");
                  el?.focus();
                  // After React has put the new text in.
                  requestAnimationFrame(() => el?.setSelectionRange(next.length, next.length));
                }}
                className={pickerClass}
              >
                <Icon aria-hidden className="size-3.5" /> {label}
              </button>
            ))}
            <button type="button" onClick={() => setDialog("review")} className={pickerClass}>
              <ScanSearch aria-hidden className="size-3.5" /> Review a PR
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function RepoPicker({ repos, value, onChange }: { repos: WorkspaceRepo[]; value: string[]; onChange: (ids: string[]) => void }) {
  const picked = repos.filter((r) => value.includes(r.id));
  const text = picked.length > 2 ? `${picked[0].label} +${picked.length - 1}` : picked.map((r) => r.label).join(", ");
  return (
    <Menu.Root>
      <Menu.Trigger aria-label={`Repos: ${text}`} className={cn(pickerClass, "text-foreground")}>
        {picked.length === 1 ? <RepoTile label={picked[0].label} /> : <FolderGit2 aria-hidden className="size-3.5" />}
        <span className="truncate">{text}</span>
        <ChevronDown aria-hidden className="size-3 shrink-0 opacity-60" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="top" align="start" sideOffset={6} className="z-[60]">
          <Menu.Popup className={popupClass}>
            {repos.map((r) => {
              const on = value.includes(r.id);
              return (
                <Menu.CheckboxItem
                  key={r.id}
                  checked={on}
                  // A thread needs a repo, so the last one stays on.
                  disabled={on && value.length === 1}
                  onCheckedChange={(next) => onChange(next ? [...value, r.id] : value.filter((id) => id !== r.id))}
                  className={popupItemClass}
                >
                  <Menu.CheckboxItemIndicator className="col-start-1"><Check className="size-3.5" /></Menu.CheckboxItemIndicator>
                  <span className="col-start-2 flex items-center gap-2"><RepoTile label={r.label} /> {r.label}</span>
                  <span className="col-start-2 text-xs text-muted-foreground">{r.owner}/{r.name}, from {r.base}</span>
                </Menu.CheckboxItem>
              );
            })}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
