"use client";

import { useState } from "react";
import { ArrowUpRight, GitBranch, GitPullRequest } from "lucide-react";
import { toast } from "sonner";
import type { RepoDiff, Thread, ThreadRepo } from "@/lib/agent/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError, errorText } from "./lib/api";
import { store, useStored } from "./lib/browser";
import { isBusy, isClosedPr, pushBlock, type PushBlock } from "./lib/format";
import { Notice } from "./notices";
import { Modal, RepoTile } from "./primitives";
import { visible } from "./lib/visible";
import { useWorkspace } from "./provider";
import { DiffCount } from "./timeline-view";

type Pr = NonNullable<ThreadRepo["pr"]>;
const EMPTY_FORM: { title: string | null; body: string; draft: boolean } = { title: null, body: "", draft: true };
type Allowed = { allowSecrets?: true; allowWorkflows?: true };

export function PrPanel({ thread, diff, diffError, lastReply }: { thread: Thread; diff: RepoDiff[] | null; diffError: string | null; lastReply: string }) {
  const { repo } = useWorkspace();
  const changed = thread.repos.filter((r) => r.pr || diff?.find((d) => d.repoId === r.repoId)?.files.length);
  const [picked, setPicked] = useState<string | null>(null);
  const current = changed.find((r) => r.repoId === picked) ?? changed[0];

  if (!current) {
    if (!diff && diffError) return <p role="alert" className="px-6 pt-16 text-center text-[13px] text-destructive">Could not load the changes: {diffError}</p>;
    return (
      <p className="px-6 pt-16 text-center text-[13px] text-muted-foreground">
        {diff ? "Nothing to open a pull request for yet. It needs at least one changed file." : thread.status === "preparing" ? "The code is still being copied." : "Loading changes"}
      </p>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-4 px-4 pt-1 pb-8">
      {changed.length > 1 && (
        <fieldset>
          <legend className="mb-1.5 text-[13px] text-muted-foreground">One pull request per repo</legend>
          <div className="flex flex-wrap gap-1.5">
            {changed.map((r) => (
              <label key={r.repoId} className="flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[13px] text-muted-foreground has-checked:border-primary/60 has-checked:bg-accent has-checked:text-accent-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring">
                <input type="radio" name="pr-repo" className="sr-only" checked={r === current} onChange={() => setPicked(r.repoId)} />
                <RepoTile label={repo(r.repoId)?.label ?? r.repoId} />
                {repo(r.repoId)?.label ?? r.repoId}
                {r.pr && <span className="text-xs">#{r.pr.number}</span>}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {/* A new key per repo gives each its own form. */}
      <RepoPr key={current.repoId} thread={thread} entry={current} files={diff?.find((d) => d.repoId === current.repoId)?.files ?? []} lastReply={lastReply} />
    </div>
  );
}

function RepoPr({ thread, entry, files, lastReply }: { thread: Thread; entry: ThreadRepo; files: RepoDiff["files"]; lastReply: string }) {
  const { repo } = useWorkspace();
  const info = repo(entry.repoId);
  // Saved, so closing the panel does not lose what was written.
  const formKey = `agent-console:pr:${thread.id}:${entry.repoId}`;
  const [form, setForm] = useStored(formKey, EMPTY_FORM);
  const title = form.title ?? thread.title.slice(0, 200);
  const { body, draft } = form;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<Pr | null>(null);
  const [block, setBlock] = useState<PushBlock | null>(null);
  // What the person has agreed to for this push. Starts empty again with every press of the main button.
  const [allowed, setAllowed] = useState<Allowed>({});
  // A pull request that was merged or closed since. The next push opens a new one.
  const [closed, setClosed] = useState<{ number: number; message: string } | null>(null);
  const pr = [opened, entry.pr].find((p) => p && p.number !== closed?.number) ?? null;
  const working = isBusy(thread);

  async function submit(allow: Allowed = {}) {
    setAllowed(allow);
    setBlock(null);
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ pr: Pr }>(`/api/threads/${thread.id}/pr`, { repoId: entry.repoId, title: title.trim(), body, draft, ...(pr ? { expectedPr: pr.number } : {}), ...allow });
      setOpened(res.pr);
      store(formKey, null);
      toast.success(pr ? `Pushed to #${res.pr.number}` : `Opened #${res.pr.number}`);
    } catch (e) {
      const found = e instanceof ApiError ? pushBlock(e.status, e.data) : null;
      if (found) setBlock(found);
      else if (pr && e instanceof ApiError && isClosedPr(e.status, e.data)) setClosed({ number: pr.number, message: e.message });
      else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const where = `${entry.branch} into ${entry.base}${info ? ` in ${info.owner}/${info.name}` : ""}`;
  const branch = (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <GitBranch aria-hidden className="size-3.5 shrink-0" />
      <span title={where} className="min-w-0 truncate">{where}</span>
      <span className="ml-auto shrink-0"><DiffCount files={files} /></span>
    </p>
  );
  const problem = error && <p role="alert" className="text-[13px] [overflow-wrap:anywhere] text-destructive">{error}</p>;
  const confirm = (
    <BlockDialog
      block={block}
      action={pr ? "Push anyway" : "Open anyway"}
      onCancel={() => setBlock(null)}
      onAllow={(code) => submit({ ...allowed, ...(code === "secrets" ? { allowSecrets: true } : { allowWorkflows: true }) })}
    />
  );
  const wait = working && <p className="text-xs text-muted-foreground">Wait until the agent has finished its turn.</p>;

  if (pr) {
    return (
      <div className="grid grid-cols-1 gap-3">
        <a href={pr.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2.5 rounded-xl border bg-card px-3.5 py-3 outline-none hover:border-ring/60 focus-visible:ring-2 focus-visible:ring-ring">
          <GitPullRequest aria-hidden className="size-4 shrink-0 text-success" />
          <span className="min-w-0 flex-1 truncate font-medium">{pr.draft ? "Draft pull request" : "Pull request"} #{pr.number}</span>
          <ArrowUpRight aria-hidden className="size-4 text-muted-foreground" />
        </a>
        {branch}
        {problem}
        <Button variant="outline" disabled={busy || working} onClick={() => submit()} className="justify-self-start pointer-coarse:h-10">{busy ? "Pushing" : "Push update"}</Button>
        {wait}
        {confirm}
      </div>
    );
  }
  return (
    <form
      className="grid grid-cols-1 gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {closed && <Notice>{closed.message} This form opens a new one.</Notice>}
      {branch}
      <label className="grid gap-1.5 text-[13px] font-medium">
        Title
        <Input value={title} onChange={(e) => setForm({ ...form, title: e.target.value })} required maxLength={200} className="h-9" />
      </label>
      <div className="grid gap-1.5">
        <div className="flex items-center justify-between text-[13px]">
          <label htmlFor="pr-body" className="font-medium">Description</label>
          {lastReply && <Button size="xs" variant="ghost" onClick={() => setForm({ ...form, body: lastReply })}>Use the last reply</Button>}
        </div>
        <Textarea id="pr-body" value={body} onChange={(e) => setForm({ ...form, body: e.target.value })} rows={8} placeholder="What changed, why, and how to check it" className="max-h-96" />
      </div>
      <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" checked={draft} onChange={(e) => setForm({ ...form, draft: e.target.checked })} className="size-4 accent-primary" />
        Open as a draft
      </label>
      {problem}
      <Button type="submit" disabled={busy || working || !title.trim()} className="justify-self-start px-4 pointer-coarse:h-10">
        {busy ? "Pushing and opening" : draft ? "Open draft pull request" : "Open pull request"}
      </Button>
      {wait}
      {confirm}
    </form>
  );
}

/** The server found something a person should look at before it leaves this machine. */
function BlockDialog({ block, action, onCancel, onAllow }: { block: PushBlock | null; action: string; onCancel: () => void; onAllow: (code: PushBlock["code"]) => void }) {
  const title = block?.code === "secrets" ? "This may contain a secret" : "This changes GitHub workflows";
  return (
    <Modal open={block !== null} onOpenChange={(o) => !o && onCancel()} title={title} description={block?.message} className="max-w-md">
      {block && block.matches.length > 0 && (
        <ul className="mx-4 max-h-60 divide-y overflow-y-auto rounded-lg border text-[13px]">
          {block.matches.map((m, i) => (
            <li key={i} className="px-3 py-2">
              <span className="block font-medium [overflow-wrap:anywhere]">{visible(m.path)}{m.line !== null && `:${m.line}`}</span>
              {m.kind && <span className="text-muted-foreground">{m.kind}</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap justify-end gap-2 p-4">
        <Button type="button" variant="outline" onClick={onCancel} className="pointer-coarse:h-10">Go back</Button>
        <Button type="button" variant="destructive" onClick={() => block && onAllow(block.code)} className="pointer-coarse:h-10">{action}</Button>
      </div>
    </Modal>
  );
}
