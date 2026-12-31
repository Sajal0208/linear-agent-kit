"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, GitBranch } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useRegistry } from "@/lib/use-registry";
import { cn } from "@/lib/utils";

const selectClass =
  "h-10 w-full rounded-lg border border-input bg-card px-3 text-sm shadow-xs focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none";

export default function NewRunPage() {
  const router = useRouter();
  const reg = useRegistry();
  const [org, setOrg] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (reg && !org) setOrg(reg.me ?? reg.orgs[0]?.id ?? "");
  }, [reg, org]);

  const repos = useMemo(() => reg?.repos.filter((r) => r.org === org) ?? [], [reg, org]);
  useEffect(() => {
    setPicked(repos[0] ? [repos[0].id] : []);
  }, [repos]);

  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repoIds: picked, title, details }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      if (data.issues?.length > 1) {
        toast.success(`Created ${data.parent} with ${data.issues.length} tasks: ${data.issues.map((i: { issue: string }) => i.issue).join(", ")}`);
        router.push("/runs");
      } else {
        toast.success(`Created ${data.issue}`);
        router.push(`/runs/${data.issue}?service=${data.service}`);
      }
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const chosen = repos.filter((r) => picked.includes(r.id));
  const multiOrg = (reg?.orgs.length ?? 0) > 1;
  return (
    <div className="max-w-2xl">
      <PageHeader
        title="New run"
        subtitle="Describe the change in plain words. The agent replies with a plan and waits for your OK before it writes code."
      />
      <form onSubmit={submit} className="grid gap-5 rounded-2xl border bg-card/80 p-6 shadow-xs">
        {multiOrg && (
          <label className="grid gap-1.5 text-sm font-medium sm:max-w-xs">
            Company
            <select className={selectClass} value={org} onChange={(e) => setOrg(e.target.value)}>
              {reg?.orgs.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
        )}
        <fieldset className="grid gap-2">
          <legend className="mb-1.5 text-sm font-medium">
            Where <span className="font-normal text-muted-foreground">(pick one or more)</span>
          </legend>
          <div className="flex flex-wrap gap-2">
            {repos.map((r) => {
              const on = picked.includes(r.id);
              return (
                <button
                  key={r.id}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => toggle(r.id)}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors",
                    on ? "border-primary/50 bg-accent text-accent-foreground" : "bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span className={cn("grid size-4 place-items-center rounded border", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>
                    {on && <Check className="size-3" />}
                  </span>
                  {r.name}
                </button>
              );
            })}
          </div>
          {chosen.length > 0 && (
            <p className="inline-flex items-start gap-1.5 text-xs text-muted-foreground">
              <GitBranch className="mt-px size-3.5 shrink-0" />
              {chosen.length === 1
                ? <>Opens a PR on <code className="font-mono">{chosen[0].owner}/{chosen[0].name}</code> into <code className="font-mono">{chosen[0].base}</code></>
                : <>Makes one main ticket and {chosen.length} sub-tasks, one PR per repo: {chosen.map((r) => `${r.name} → ${r.base}`).join(", ")}</>}
            </p>
          )}
        </fieldset>
        <label className="grid gap-1.5 text-sm font-medium">
          What should change?
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Fix the typo in the settings heading" required minLength={3} className="h-10" />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          <span>Details <span className="font-normal text-muted-foreground">(optional)</span></span>
          <Textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={6} placeholder="Where it is, what it should say or do, and how to check it" />
        </label>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={busy || picked.length === 0 || title.trim().length < 3} className="h-10 justify-self-start px-5">
          {busy ? "Creating…" : <>{picked.length > 1 ? `Start ${picked.length} runs` : "Start run"} <ArrowRight className="size-4" /></>}
        </Button>
      </form>
    </div>
  );
}
