import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as files from "./home";
import { progress, reserve, settle, spentUsd } from "./spend";

vi.mock("./home", async (original) => ({ ...(await original<object>()) })); // so that spies reach the callers

const restart = () => void delete (globalThis as { __agentSpend?: unknown }).__agentSpend;
let home: string;
beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "agent-spend-"));
  vi.stubEnv("AGENT_HOME", home);
  vi.stubEnv("AGENT_ENGINE", "claude");
  vi.stubEnv("AGENT_BUDGET_USD", "10");
  vi.stubEnv("AGENT_TURN_BUDGET_USD", "4");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

describe("spend", () => {
  it("never sets aside more than the budget for turns that start together", async () => {
    const all = await Promise.allSettled(["a", "b", "c", "d"].map((t) => reserve(t, t)));
    expect(all.map((r) => (r.status === "fulfilled" ? r.value : "refused"))).toEqual([4, 4, 2, "refused"]);
  });

  it("counts the real cost and frees the rest", async () => {
    await reserve("a", "t");
    await progress("a", 0.5);
    expect(spentUsd()).toBe(0.5);
    expect(await settle("a", 1.5)).toBe(1.5);
    expect(await settle("a", 1.5)).toBe(0);
    expect(spentUsd()).toBe(1.5);
  });

  it("keeps what was seen when the final cost is missing or lower", async () => {
    await reserve("a", "t");
    await progress("a", 0.7);
    expect(await settle("a", 0)).toBe(0.7);
  });

  it("keeps the total after a restart, also for a turn that was cut off", async () => {
    await reserve("a", "t");
    await settle("a", 1);
    await reserve("b", "t");
    await progress("b", 0.25);
    restart();
    expect(spentUsd()).toBe(1.25);
  });

  it("frees the money when it cannot be saved", async () => {
    const write = vi.spyOn(files, "writeJson").mockRejectedValueOnce(new Error("disk full"));
    await expect(reserve("a", "t")).rejects.toThrow("disk full");
    write.mockRestore();
    expect((globalThis as unknown as { __agentSpend: { open: object } }).__agentSpend.open).toEqual({});
  });

  it("stops at the budget", async () => {
    await reserve("a", "t");
    await settle("a", 9.99);
    await expect(reserve("b", "t")).rejects.toThrow("spend limit");
  });

  it("refuses to run when the saved total cannot be read", async () => {
    await writeFile(path.join(home, "spend.json"), "{oops");
    await expect(reserve("a", "t")).rejects.toThrow("cannot be read");
  });
});
