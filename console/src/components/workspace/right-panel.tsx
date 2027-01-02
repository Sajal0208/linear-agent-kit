"use client";

import { memo, useState } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { RefreshCw, X } from "lucide-react";
import type { RepoDiff, Thread } from "@/lib/agent/types";
import { ChangesPanel } from "./changes-panel";
import type { SavedReview } from "./lib/timeline";
import { PrPanel } from "./pr-panel";
import { IconButton } from "./primitives";
import { useWorkspace, type PanelTab } from "./provider";
import { ReviewPanel } from "./review-panel";

export type Jump = { path: string; line: number | null; at: number };

const tabClass =
  "h-7 rounded-md px-2.5 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-active:bg-muted data-active:font-medium data-active:text-foreground pointer-coarse:h-9";

/** Memoized, so typing in the composer does not redraw a large diff. */
export const RightPanel = memo(function RightPanel({ thread, review, diff, diffError, reloadDiff, onClose, lastReply }: {
  thread: Thread;
  review: SavedReview | null;
  diff: RepoDiff[] | null;
  diffError: string | null;
  reloadDiff: () => void;
  onClose: () => void;
  lastReply: string;
}) {
  const { panelTab, setPanelTab } = useWorkspace();
  const [jump, setJump] = useState<Jump | null>(null);
  const tabs: { id: PanelTab; label: string }[] = [
    { id: "changes", label: "Changes" },
    // A review thread reads somebody else's PR. It does not open one.
    thread.kind === "review" ? { id: "review", label: "Review" } : { id: "pr", label: "Pull request" },
  ];
  const tab = tabs.some((t) => t.id === panelTab) ? panelTab : tabs[thread.kind === "review" ? 1 : 0].id;

  return (
    <Tabs.Root value={tab} onValueChange={(v) => setPanelTab(v as PanelTab)} className="flex h-full flex-col">
      <div className="flex h-12 shrink-0 items-center gap-1 px-3">
        <Tabs.List className="flex flex-1 gap-0.5">
          {tabs.map((t) => <Tabs.Tab key={t.id} value={t.id} className={tabClass}>{t.label}</Tabs.Tab>)}
        </Tabs.List>
        {tab === "changes" && <IconButton label="Refresh changes" onClick={reloadDiff}><RefreshCw /></IconButton>}
        <IconButton label="Hide panel" shortcut="panel" onClick={onClose}><X /></IconButton>
      </div>
      <Tabs.Panel value="changes" className="min-h-0 flex-1 outline-none">
        <ChangesPanel thread={thread} diff={diff} error={diffError} jump={jump} />
      </Tabs.Panel>
      <Tabs.Panel value="pr" className="min-h-0 flex-1 overflow-y-auto outline-none">
        <PrPanel thread={thread} diff={diff} diffError={diffError} lastReply={lastReply} />
      </Tabs.Panel>
      <Tabs.Panel value="review" className="min-h-0 flex-1 overflow-y-auto outline-none">
        <ReviewPanel
          thread={thread}
          review={review}
          onOpen={(path, line) => {
            setJump({ path, line, at: Date.now() });
            setPanelTab("changes");
          }}
        />
      </Tabs.Panel>
    </Tabs.Root>
  );
});
