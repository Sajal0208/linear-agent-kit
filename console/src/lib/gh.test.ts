import { describe, it, expect } from "vitest";
import { planMergeCommands, hasCyrusMarker } from "./gh";
import { repoById } from "./registry";

describe("planMergeCommands", () => {
  it("acme repo: switches to acme-org, merges, switches back to acme-org", () => {
    expect(planMergeCommands(repoById("acme/admin")!, 12)).toEqual([
      ["gh", "auth", "switch", "--user", "acme-org"],
      ["gh", "pr", "merge", "12", "-R", "acme-org/acme-admin", "--merge", "--delete-branch"],
      ["gh", "auth", "switch", "--user", "acme-org"],
    ]);
  });
  it("globex repo: switches to globex-org, merges, switches back to acme-org", () => {
    const cmds = planMergeCommands(repoById("globex/globex-admin")!, 3);
    expect(cmds[0]).toEqual(["gh", "auth", "switch", "--user", "globex-org"]);
    expect(cmds[1]).toEqual(["gh", "pr", "merge", "3", "-R", "globex-org/globex-admin", "--merge", "--delete-branch"]);
    expect(cmds[2]).toEqual(["gh", "auth", "switch", "--user", "acme-org"]);
  });
  it("rejects a non-positive or non-integer PR number", () => {
    expect(() => planMergeCommands(repoById("acme/admin")!, 0)).toThrow();
    expect(() => planMergeCommands(repoById("acme/admin")!, 1.5)).toThrow();
  });
});

describe("hasCyrusMarker", () => {
  it("finds the marker", () => { expect(hasCyrusMarker("x\n<!-- generated-by-cyrus -->\n")).toBe(true); });
  it("ignores PRs without it", () => { expect(hasCyrusMarker("plain body")).toBe(false); expect(hasCyrusMarker(null)).toBe(false); });
});
