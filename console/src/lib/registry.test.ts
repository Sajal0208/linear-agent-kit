import { describe, it, expect } from "vitest";
import { REPOS, repoById, mergeAccountFor, cyrusAssigneeFor, reposFor, orgById } from "./registry";
describe("registry", () => {
  it("has 7 repos across 2 orgs", () => { expect(REPOS).toHaveLength(7); });
  it("maps acme backend to staging, label backend, assignee Cyrus, merge as acme-org", () => {
    const r = repoById("acme/backend")!;
    expect(r).toMatchObject({ owner: "acme-org", name: "acme-backend", base: "staging", label: "backend", service: "cyrus" });
    expect(mergeAccountFor(r)).toBe("acme-org"); expect(cyrusAssigneeFor(r)).toBe("Cyrus");
  });
  it("maps globex repos to main on the same Cyrus, with the plain labels", () => {
    const r = repoById("globex/globex-backend")!;
    expect(r).toMatchObject({ owner: "globex-org", base: "main", label: "backend", service: "cyrus" });
    expect(mergeAccountFor(r)).toBe("globex-org"); expect(cyrusAssigneeFor(r)).toBe("Cyrus");
  });
  it("rejects unknown ids", () => { expect(repoById("nope/x")).toBeUndefined(); });
  it("reposFor(org) keeps one company's repos; null keeps all", () => {
    expect(reposFor("globex").map((r) => r.name)).toEqual(["globex-backend", "globex-dashboard", "globex-admin"]);
    expect(reposFor("acme").every((r) => r.org === "acme")).toBe(true);
    expect(reposFor(null)).toHaveLength(7);
    expect(reposFor("nope")).toEqual([]);
  });
  it("orgById knows both orgs and their Linear team", () => {
    expect(orgById("acme")?.linearTeam).toBe("ACM");
    expect(orgById("globex")?.label).toBe("Globex");
    expect(orgById("nope")).toBeUndefined();
  });
});
