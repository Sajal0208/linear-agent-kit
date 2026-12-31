import { describe, expect, it } from "vitest";
import { planRun } from "./plan-run";
import { repoById } from "./registry";

const be = repoById("acme/backend")!;
const dash = repoById("acme/dashboard")!;
const pine = repoById("globex/globex-admin")!;

describe("planRun", () => {
  it("one repo: a single task, no parent", () => {
    const p = planRun("Add a dark mode", "Toggle in settings", [be]);
    expect(p.parent).toBeNull();
    expect(p.children).toEqual([{ repo: be, title: "Add a dark mode", description: "Toggle in settings" }]);
  });

  it("several repos: a parent plus one task per repo that names its siblings", () => {
    const p = planRun("Add a dark mode", "Toggle in settings", [be, dash]);
    expect(p.parent).toEqual({ title: "Add a dark mode", description: expect.stringContaining("acme-backend, acme-dashboard") });
    expect(p.children.map((c) => c.title)).toEqual(["Add a dark mode (acme-backend)", "Add a dark mode (acme-dashboard)"]);
    const d = p.children[1].description;
    expect(d).toContain("Toggle in settings");
    expect(d).toContain("Only change `acme-dashboard`");
    expect(d).toContain("acme-backend");
  });

  it("drops duplicate repos", () => {
    expect(planRun("x y z", "", [be, be]).children).toHaveLength(1);
  });

  it("refuses repos from two companies", () => {
    expect(() => planRun("x y z", "", [be, pine])).toThrow(/one company/);
  });

  it("refuses an empty list", () => {
    expect(() => planRun("x y z", "", [])).toThrow(/at least one/);
  });
});
