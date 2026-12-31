import { describe, it, expect } from "vitest";
import { toRun, prIssueId, repoIdForLabels, type AgentIssue, type RunPr } from "./runs";
import type { LogLine } from "./log";

const NOW = Date.parse("2026-10-30T10:00:00Z");
const issue = (over: Partial<AgentIssue> = {}): AgentIssue => ({
  identifier: "AGT-12", title: "Fix typo", url: "https://linear.app/x/issue/AGT-12",
  org: "acme", stateName: "Todo", stateType: "unstarted", labels: ["admin"],
  createdAt: "2026-10-30T09:00:00Z", updatedAt: "2026-10-30T09:30:00Z", ...over,
});
const pr = (state: RunPr["state"]): RunPr => ({ repoId: "acme/admin", number: 5, url: "https://github.com/pr/5", state, headRefName: "agt-12-fix-typo" });
const log = (minAgo: number, message = "Working on it", level: string | null = "INFO"): LogLine => ({
  ts: new Date(NOW - minAgo * 60_000).toISOString(), level, unit: "cyrus", message, issue: "AGT-12",
});

describe("toRun status", () => {
  it("done with a merged PR → merged", () => {
    expect(toRun(issue({ stateType: "completed" }), [pr("MERGED")], null, NOW).status).toBe("merged");
  });
  it("done or canceled without a merged PR → stopped", () => {
    expect(toRun(issue({ stateType: "completed" }), [], null, NOW).status).toBe("stopped");
    expect(toRun(issue({ stateType: "canceled" }), [pr("CLOSED")], null, NOW).status).toBe("stopped");
  });
  it("open PR → pr-open, with its url", () => {
    const r = toRun(issue(), [pr("OPEN")], log(1), NOW);
    expect(r.status).toBe("pr-open"); expect(r.prUrl).toBe("https://github.com/pr/5");
  });
  it("merged PR while the ticket is still open → merged", () => {
    expect(toRun(issue({ stateType: "started" }), [pr("MERGED")], null, NOW).status).toBe("merged");
  });
  it("last log line is an ERROR → failed", () => {
    expect(toRun(issue(), [], log(1, "boom", "ERROR"), NOW).status).toBe("failed");
  });
  it("last log line asks something → asked", () => {
    for (const m of ["I have a question about scope", "Agent asked for input", "waiting for your reply"]) {
      expect(toRun(issue(), [], log(30, m), NOW).status).toBe("asked");
    }
  });
  it("log in the last 10 min → working", () => {
    expect(toRun(issue(), [], log(9), NOW).status).toBe("working");
  });
  it("old or no log → queued", () => {
    expect(toRun(issue(), [], log(11), NOW).status).toBe("queued");
    expect(toRun(issue(), [], null, NOW).status).toBe("queued");
  });
  it("carries repoId from the label and the newest timestamp", () => {
    const r = toRun(issue({ org: "globex", labels: ["dashboard"] }), [], log(1), NOW);
    expect(r.repoId).toBe("globex/globex-dashboard");
    expect(r.updatedAt).toBe(new Date(NOW - 60_000).toISOString());
  });
});

describe("helpers", () => {
  it("prIssueId reads the issue id from the branch name", () => {
    expect(prIssueId("agt-12-fix-typo")).toBe("AGT-12");
    expect(prIssueId("cyrus/AGT-7")).toBe("AGT-7");
    expect(prIssueId("main")).toBeNull();
  });
  it("repoIdForLabels ignores labels that are not repos", () => {
    expect(repoIdForLabels(["urgent", "backend"], "acme")).toBe("acme/backend");
    expect(repoIdForLabels(["urgent"], "acme")).toBeNull();
  });
  it("repoIdForLabels reads the same label per company", () => {
    expect(repoIdForLabels(["backend"], "globex")).toBe("globex/globex-backend");
    expect(repoIdForLabels(["bot"], "globex")).toBeNull();
  });
  it("toRun picks the repo from the issue's own company", () => {
    expect(toRun(issue({ org: "globex", labels: ["admin"] }), [], null, NOW).repoId).toBe("globex/globex-admin");
  });
});
