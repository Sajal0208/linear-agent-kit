"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import type { OpenPr, Thread } from "@/lib/agent/types";
import { age } from "@/lib/age";
import { ModelPickers } from "./composer";
import { api, errorText } from "./lib/api";
import { isComposing, useStored } from "./lib/browser";
import { findRepo, parsePrUrl } from "./lib/format";
import { canRun, SetupNotice } from "./notices";
import { DEFAULTS, DEFAULTS_KEY } from "./lib/defaults";
import { Modal, RepoTile } from "./primitives";
import { useWorkspace } from "./provider";

export function ReviewDialog() {
  const { dialog, setDialog } = useWorkspace();
  return (
    <Modal open={dialog === "review"} onOpenChange={(o) => setDialog(o ? "review" : null)} title="Review a PR" description="The agent reads it and drafts findings. You choose what to post." className="max-w-xl">
      <Chooser />
    </Modal>
  );
}

function Chooser() {
  const router = useRouter();
  const { status, down, repo, upsert, setDialog, setPanelOpen, setPanelTab } = useWorkspace();
  const [saved, setSaved] = useStored(DEFAULTS_KEY, DEFAULTS);
  const [prs, setPrs] = useState<OpenPr[] | null>(null);
  const [q, setQ] = useState("");
  const [starting, setStarting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    api<{ prs: OpenPr[] }>("/api/workspace/prs")
      .then((r) => !gone && setPrs(r.prs))
      .catch((e) => {
        if (gone) return;
        setPrs([]);
        setError(errorText(e));
      });
    return () => {
      gone = true;
    };
  }, []);

  const link = parsePrUrl(q);
  const linkRepo = link && findRepo(status?.repos ?? [], link.owner, link.name);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const listed = (prs ?? []).filter((p) => {
    if (link) return linkRepo?.id === p.repoId && link.number === p.number;
    const text = `${p.title} #${p.number} ${p.author} ${p.headRefName} ${repo(p.repoId)?.label ?? p.repoId}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const ready = canRun(status, down) && !starting;

  async function start(repoId: string, number: number) {
    setStarting(`${repoId}#${number}`);
    setError(null);
    try {
      const { thread } = await api<{ thread: Thread }>("/api/reviews", { repoId, number, model: saved.model ?? DEFAULTS.model, effort: saved.effort ?? DEFAULTS.effort });
      upsert(thread);
      setPanelTab("review");
      // On a narrow screen the panel would cover the thread.
      if (window.matchMedia("(min-width: 1180px)").matches) setPanelOpen(true);
      setDialog(null);
      router.push(`/t/${thread.id}`);
    } catch (e) {
      setError(errorText(e));
      setStarting(null);
    }
  }

  return (
    <div className="flex min-h-0 flex-col">
      <div className="px-4 pb-2">
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || isComposing(e) || !ready) return;
            if (link && linkRepo) start(linkRepo.id, link.number);
            else if (!link && listed.length === 1) start(listed[0].repoId, listed[0].number);
          }}
          aria-label="Filter pull requests or paste a GitHub link"
          placeholder="Filter, or paste a GitHub pull request link"
          className="h-9 w-full rounded-lg border border-input bg-background px-3 text-[13px] outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-10 pointer-coarse:text-base"
        />
      </div>
      <div className="px-4 empty:hidden"><SetupNotice dbTarget={null} /></div>
      {error && <p role="alert" className="px-4 py-1.5 text-[13px] [overflow-wrap:anywhere] text-destructive">{error}</p>}

      <div className="min-h-24 flex-1 overflow-y-auto px-2 py-1">
        {link && !linkRepo && <Message>{link.owner}/{link.name} is not in this workspace. Add it to console/config/workspace.local.json.</Message>}
        {link && linkRepo && listed.length === 0 && (
          <PrRow label={linkRepo.label} title={`Pull request #${link.number}`} detail={`${link.owner}/${link.name}`} disabled={!ready} busy={starting !== null} onClick={() => start(linkRepo.id, link.number)} />
        )}
        {!link && prs === null && <Message>Loading open pull requests</Message>}
        {!link && prs?.length === 0 && !error && <Message>No open pull requests in your repos. You can paste a link.</Message>}
        {!link && !!prs?.length && listed.length === 0 && <Message>No open pull request matches.</Message>}
        <ul>
          {listed.map((p) => (
            <li key={`${p.repoId}#${p.number}`}>
              <PrRow
                label={repo(p.repoId)?.label ?? p.repoId}
                title={p.title}
                detail={`#${p.number} by ${p.author}, ${age(p.updatedAt)} ago${p.isDraft ? ", draft" : ""}`}
                disabled={!ready}
                busy={starting === `${p.repoId}#${p.number}`}
                onClick={() => start(p.repoId, p.number)}
              />
            </li>
          ))}
        </ul>
      </div>
      <div className="flex items-center border-t px-2 py-1.5">
        <ModelPickers options={{ ...DEFAULTS, ...saved }} onChange={(change) => setSaved({ ...DEFAULTS, ...saved, ...change })} />
      </div>
    </div>
  );
}

const Message = ({ children }: { children: React.ReactNode }) => <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">{children}</p>;

function PrRow({ label, title, detail, disabled, busy, onClick }: { label: string; title: string; detail: string; disabled: boolean; busy: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
      <RepoTile label={label} className="size-5" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{label} {detail}</span>
      </span>
      {busy && <LoaderCircle aria-label="Starting" className="size-4 animate-spin text-primary" />}
    </button>
  );
}
