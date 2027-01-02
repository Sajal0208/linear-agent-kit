import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { databaseProblem, daypassStatus, parseStatus } from "./daypass";

const NOW = Date.parse("2027-01-01T10:00:00.000Z");

describe("parseStatus", () => {
  it("reads open and expired leases", () => {
    const text = [
      'Lease ab12cd34 on "demo" by dev@laptop.local: 42 min left. Reason: checking a bug: "x" 9 min left.',
      'Lease ef56 on "old" expired at 2027-01-01T09:00:00.000Z. Run: daypass close old',
      "something else",
    ].join("\n");
    expect(parseStatus(text, NOW)).toEqual([
      { name: "demo", open: true, expiresAt: "2027-01-01T10:42:00.000Z" },
      { name: "old", open: false, expiresAt: "2027-01-01T09:00:00.000Z" },
    ]);
  });

  it("reads no lease", () => expect(parseStatus("No lease.\n")).toEqual([]));
  it("skips odd names", () => expect(parseStatus('Lease a on "x; rm -rf" by d: 4 min left. Reason: r')).toEqual([]));
});

describe("daypassStatus", () => {
  let bin: string;
  const fake = async (script: string) => {
    await writeFile(path.join(bin, "daypass"), `#!/bin/sh\n${script}\n`);
    await chmod(path.join(bin, "daypass"), 0o755);
  };
  beforeEach(async () => {
    bin = await mkdtemp(path.join(tmpdir(), "agent-daypass-"));
    vi.stubEnv("PATH", `${bin}:/bin`);
    vi.stubEnv("AGENT_DB_TARGETS", "demo, other");
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(bin, { recursive: true, force: true });
  });

  it("adds known targets that have no lease", async () => {
    await fake(`echo 'Lease a on "demo" by d: 5 min left. Reason: r'`);
    const s = await daypassStatus();
    expect(s.installed).toBe(true);
    expect(s.targets.map((t) => [t.name, t.open])).toEqual([["demo", true], ["other", false]]);
    expect(await databaseProblem("demo")).toBeNull();
    expect(await databaseProblem("other")).toContain("no open Daypass lease");
    expect(await databaseProblem(null)).toBeNull();
  });

  it("survives a failing or missing program", async () => {
    await fake("exit 3");
    expect(await daypassStatus()).toMatchObject({ installed: true, targets: [{ open: false }, { open: false }] });
    await rm(path.join(bin, "daypass"));
    expect((await daypassStatus()).installed).toBe(false);
    expect(await databaseProblem("demo")).toContain("not installed");
  });
});
