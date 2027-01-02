"use client";

import { SHORTCUTS } from "./lib/shortcuts";
import { Kbd, Modal } from "./primitives";
import { useWorkspace } from "./provider";

const COMPOSER = [
  { label: "Send", keys: ["Enter"] },
  { label: "New line", keys: ["shift", "Enter"] },
];

export function ShortcutsDialog() {
  const { dialog, setDialog } = useWorkspace();
  return (
    <Modal open={dialog === "help"} onOpenChange={(o) => setDialog(o ? "help" : null)} title="Keyboard shortcuts" className="max-w-sm">
      <dl className="grid overflow-y-auto px-4 pb-4">
        {[...SHORTCUTS, ...COMPOSER].map((s) => (
          <div key={s.label} className="flex items-center justify-between border-b py-2 text-[13px] last:border-0">
            <dt>{s.label}</dt>
            <dd><Kbd keys={s.keys} className="text-foreground" /></dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
