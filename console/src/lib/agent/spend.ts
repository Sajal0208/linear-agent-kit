import { readFileSync } from "node:fs";
import path from "node:path";
import { engineName } from "./config";
import { AgentError } from "./guard";
import { agentHome, writeJson } from "./home";

/** A turn that is running. Saved, so a crash does not lose what it had already cost. */
type Open = { threadId: string; reserved: number; seen: number };
type Spend = { file: string; spentUsd: number; open: Record<string, Open>; tail: Promise<unknown> };

const MIN_TURN_USD = 0.05;
const g = globalThis as typeof globalThis & { __agentSpend?: Spend };

const amount = (name: string, fallback: number): number => {
  const n = Number(process.env[name] || fallback);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};
export const budgetUsd = () => amount("AGENT_BUDGET_USD", 20);

// Demo turns cost nothing real, so they have their own file. Loaded synchronously: reserve() must not wait halfway.
function state(): Spend {
  const file = path.join(agentHome(), engineName() === "demo" ? "spend-demo.json" : "spend.json");
  if (g.__agentSpend?.file === file) return g.__agentSpend;
  const s: Spend = { file, spentUsd: 0, open: {}, tail: Promise.resolve() };
  let text: string | null = null;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  if (text !== null) {
    // An unreadable file must not turn into a fresh budget.
    try {
      const saved = JSON.parse(text) as { spentUsd: number; open?: Record<string, Open> };
      if (!(saved.spentUsd >= 0)) throw new Error("bad total");
      s.spentUsd = saved.spentUsd + Object.values(saved.open ?? {}).reduce((sum, o) => sum + o.seen, 0);
    } catch {
      throw new AgentError(`${file} cannot be read, so the spend limit cannot be checked. Fix or remove it.`, 500);
    }
  }
  g.__agentSpend = s;
  return s;
}

function save(s: Spend): Promise<unknown> {
  s.tail = s.tail.catch(() => {}).then(() => writeJson(s.file, { spentUsd: s.spentUsd, open: s.open }));
  return s.tail;
}

export const spentUsd = () => {
  const s = state();
  return s.spentUsd + Object.values(s.open).reduce((sum, o) => sum + o.seen, 0);
};

/** Sets money aside for one turn, so turns that run together cannot pass the budget. */
export async function reserve(turnId: string, threadId: string): Promise<number> {
  const s = state();
  const held = Object.values(s.open).reduce((sum, o) => sum + Math.max(o.reserved, o.seen), 0);
  const left = budgetUsd() - s.spentUsd - held;
  if (left < MIN_TURN_USD) {
    throw new AgentError(held > 0 ? "The rest of the budget is set aside for turns that are running. Wait for one to finish." : `The spend limit of $${budgetUsd()} is reached. Raise AGENT_BUDGET_USD to go on.`, 402);
  }
  const reserved = Math.min(left, amount("AGENT_TURN_BUDGET_USD", 5) || left);
  s.open[turnId] = { threadId, reserved, seen: 0 };
  try {
    await save(s);
  } catch (e) {
    delete s.open[turnId]; // the turn will not run, so the money is free again
    throw e;
  }
  return reserved;
}

/** What a running turn has cost so far. */
export async function progress(turnId: string, costUsd: number): Promise<void> {
  const s = state();
  const open = s.open[turnId];
  if (!open || !(costUsd > open.seen)) return;
  open.seen = costUsd;
  await save(s);
}

/** Ends a turn: counts what it cost and frees the rest. Returns the counted cost. */
export async function settle(turnId: string, costUsd: number): Promise<number> {
  const s = state();
  const open = s.open[turnId];
  if (!open) return 0;
  const cost = Math.max(open.seen, Number.isFinite(costUsd) ? costUsd : 0);
  delete s.open[turnId];
  s.spentUsd += cost;
  await save(s);
  return cost;
}
