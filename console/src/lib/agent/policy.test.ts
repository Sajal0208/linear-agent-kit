import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decide, type PolicyContext } from "./policy";
import type { Mode } from "./types";

let base: string;
let root: string;
beforeAll(() => {
  base = realpathSync(mkdtempSync(path.join(tmpdir(), "agent-policy-")));
  root = path.join(base, "t1", "work");
  mkdirSync(path.join(root, "app", "src"), { recursive: true });
  mkdirSync(path.join(base, "t2", "work"), { recursive: true });
  writeFileSync(path.join(base, "t2", "work", "other.txt"), "x");
  writeFileSync(path.join(root, "app", "src", "a.ts"), "x");
  symlinkSync(path.join(base, "t2"), path.join(root, "app", "link"));
  symlinkSync(path.join(base, "t2", "work", "other.txt"), path.join(root, "app", "file-link"));
  symlinkSync(path.join(base, "nowhere"), path.join(root, "app", "dangling"));
  writeFileSync(path.join(root, "app", ".env.local"), "x");
  symlinkSync(path.join(root, "app", ".env.local"), path.join(root, "app", "harmless.txt"));
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

const ctx = (mode: Mode, over: Partial<PolicyContext> = {}): PolicyContext => ({ kind: "chat", mode, dbTarget: null, root, readable: [], samples: [], remembered: [], ...over });
const verdict = (tool: string, input: Record<string, unknown>, mode: Mode = "ask", over: Partial<PolicyContext> = {}) => decide(tool, input, ctx(mode, over)).do;
const bash = (command: string, mode: Mode = "auto") => verdict("Bash", { command }, mode);

describe("modes", () => {
  const edit = { file_path: "app/src/a.ts", old_string: "x", new_string: "y" };
  it.each([
    ["ask", "ask", "ask"],
    ["edits", "allow", "ask"],
    ["auto", "allow", "allow"],
    ["plan", "deny", "allow"], // the sandbox makes the folder read-only
  ] as const)("%s: edit %s, command %s", (mode, e, c) => {
    expect(verdict("Edit", edit, mode)).toBe(e);
    expect(verdict("Write", { file_path: "app/new/b.ts", content: "x" }, mode)).toBe(e);
    expect(bash("ls", mode)).toBe(c);
    expect(verdict("Read", { file_path: "app/src/a.ts" }, mode)).toBe("allow");
  });

  it("keeps review threads read-only in every mode", () => {
    for (const mode of ["ask", "edits", "auto"] as const) {
      expect(verdict("Edit", edit, mode, { kind: "review" })).toBe("deny");
      expect(verdict("mcp__github__create_pull_request", {}, mode, { kind: "review" })).toBe("deny");
      expect(verdict("SandboxNetworkAccess", { host: "example.com" }, mode, { kind: "review" })).toBe("deny");
      expect(verdict("WebFetch", { url: "https://example.com" }, mode, { kind: "review" })).toBe("deny");
    }
  });
});

describe("paths", () => {
  it.each([
    "../../t2/work/other.txt", "/etc/passwd", "~/.ssh/id_ed25519", "app/link/work/other.txt", "app/link/new.txt", "app/file-link", "app/dangling",
    "app/.env", "app/.env.local", "app/.ENV", "app/.env.d/x", "app/harmless.txt", "",
  ])("denies %j to every file tool", (p) => {
    for (const mode of ["ask", "auto"] as const) {
      expect(verdict("Read", { file_path: p }, mode)).toBe("deny");
      expect(verdict("Edit", { file_path: p }, mode)).toBe("deny");
      expect(verdict("Write", { file_path: p }, mode)).toBe("deny");
      if (p) expect(verdict("Grep", { pattern: "x", path: p }, mode)).toBe("deny");
      if (p) expect(verdict("Glob", { pattern: "*", path: p }, mode)).toBe("deny");
    }
  });

  it("denies patterns that leave the folder or name .env files", () => {
    for (const pattern of ["/etc/*", "../../**", "app/../../../*", "~/.ssh/*", "**/.env*", "app/{.env,a}"]) {
      expect(verdict("Glob", { pattern })).toBe("deny");
      expect(verdict("Grep", { pattern: "x", glob: pattern })).toBe("deny");
    }
    expect(verdict("Glob", { pattern: "**/*.ts" })).toBe("allow");
    expect(verdict("Glob", { pattern: path.join(root, "app/**") })).toBe("allow");
    expect(verdict("Grep", { pattern: "../env .env" })).toBe("allow");
  });

  it("denies paths a tool would trim, and hands back the real path", () => {
    for (const x of [" ", "\t", "\n", "\u00a0", "\ufeff"]) {
      for (const p of [x + "app/src", "app/src" + x, x + "/etc", "/etc" + x]) {
        expect(verdict("Grep", { pattern: "x", path: p })).toBe("deny");
        expect(verdict("Glob", { pattern: "*", path: p })).toBe("deny");
        expect(verdict("Glob", { pattern: p })).toBe("deny");
        expect(verdict("Read", { file_path: p }, "auto")).toBe("deny");
        expect(verdict("Write", { file_path: p }, "auto")).toBe("deny");
      }
    }
    expect(decide("Grep", { pattern: "x", path: "app/../app/src" }, ctx("ask"))).toEqual({ do: "allow", input: { pattern: "x", path: path.join(root, "app/src") } });
    expect(decide("Write", { file_path: "app/new.ts", content: "" }, ctx("auto"))).toEqual({ do: "allow", input: { file_path: path.join(root, "app/new.ts"), content: "" } });
    expect(decide("Write", { file_path: "app/new.ts", content: "" }, ctx("ask"))).toMatchObject({ do: "ask", input: { file_path: path.join(root, "app/new.ts") } });
    expect(verdict("Glob", { pattern: "app/link/**" })).toBe("deny");
  });

  it("writes only inside a clone", () => {
    expect(verdict("Write", { file_path: "bunfig.toml", content: "" }, "auto")).toBe("deny");
    expect(verdict("Write", { file_path: ".", content: "" }, "auto")).toBe("deny");
  });

  it("checks long hostile commands quickly", () => {
    const start = performance.now();
    for (const piece of ["-c ", "-C -c ", "git ", "git -c x ", "a/", "./", "=", "'", " ", "git\t", "/pulls/"]) decide("Bash", { command: `git ${piece.repeat(Math.ceil(50_000 / piece.length))}x` }, ctx("auto"));
    expect(performance.now() - start).toBeLessThan(2_000);
  });

  it("reads tracked .env samples, and never writes them", () => {
    const over = { samples: ["app/.env.example"] };
    expect(verdict("Read", { file_path: "app/.env.example" }, "auto", over)).toBe("allow");
    expect(verdict("Write", { file_path: "app/.env.example", content: "" }, "auto", over)).toBe("deny");
    expect(verdict("Read", { file_path: "app/src/.env.example" }, "auto", over)).toBe("deny");
    expect(verdict("Read", { file_path: "app/.env.local" }, "auto", over)).toBe("deny");
  });

  it("never edits git's own files, which the server's git would run", () => {
    expect(verdict("Write", { file_path: "app/.git/config", content: "" }, "auto")).toBe("deny");
    expect(verdict("Read", { file_path: "app/.git/HEAD" })).toBe("allow");
  });

  it("reads extra folders but never edits them", () => {
    const readable = [path.join(base, "t2", "work")];
    const file_path = path.join(base, "t2", "work", "other.txt");
    expect(verdict("Read", { file_path }, "auto", { readable })).toBe("allow");
    expect(verdict("Write", { file_path }, "auto", { readable })).toBe("deny");
  });
});

describe("commands", () => {
  it.each([
    "git push", "git push origin main", "git -C app push", "git -c a=b --no-pager push", "cd app && git push", "gh pr merge 1", "/opt/homebrew/bin/gh pr list",
    "bash -c 'gh auth token'", "FOO=1 gh pr create", "echo $(gh auth token)", "git merge main", "git\tpush", "git pull", "npm test; hub merge x", "command git push",
    "curl -X PUT https://api.github.com/repos/acme/web/pulls/1/merge", "git p\\ush", "git 'push'", "true\ngh pr merge 1", "security find-generic-password -s x",
  ])("denies %j", (c) => {
    for (const mode of ["ask", "auto", "plan"] as const) expect(bash(c, mode)).toBe("deny");
  });

  it.each(["git merge-base HEAD main", "git log --oneline", "npm test", "git commit -m 'x'", "ls weigh", "cat src/gh.ts", "git diff", "git stash push", "rg merge src"])("lets %j run", (c) => {
    expect(bash(c)).toBe("allow");
  });

  it("denies leaving the sandbox and background commands", () => {
    expect(verdict("Bash", { command: "ls", dangerouslyDisableSandbox: true }, "auto")).toBe("deny");
    expect(verdict("Bash", { command: "ls", run_in_background: true }, "auto")).toBe("deny");
  });

  it("remembers the exact command only", () => {
    const v = decide("Bash", { command: "npm test" }, ctx("ask"));
    if (v.do !== "ask" || !v.key) throw new Error("expected a key");
    expect(v.detail).toBe("npm test");
    expect(verdict("Bash", { command: "npm test" }, "ask", { remembered: [v.key] })).toBe("allow");
    expect(verdict("Bash", { command: "npm test; rm -rf ." }, "ask", { remembered: [v.key] })).toBe("ask");
  });
});

describe("tools", () => {
  it("always asks for a pull request and never remembers it", () => {
    for (const mode of ["ask", "edits", "auto"] as const) {
      const v = decide("mcp__github__create_pull_request", { title: "T" }, ctx(mode, { remembered: ["mcp__github__create_pull_request", "*"] }));
      expect(v).toMatchObject({ do: "ask", key: null });
      expect(v.do === "ask" && v.detail).toContain("T");
    }
    expect(verdict("mcp__github__create_pull_request", {}, "plan")).toBe("deny");
  });

  it("allows review drafts only in review threads", () => {
    expect(verdict("mcp__github__submit_review", {}, "auto")).toBe("deny");
    expect(verdict("mcp__github__submit_review", {}, "ask", { kind: "review" })).toBe("allow");
    expect(verdict("mcp__github__merge", {}, "auto")).toBe("deny");
  });

  it("forces the thread's database", () => {
    const q = "mcp__daypass__query";
    expect(verdict(q, { sql: "select 1" }, "auto")).toBe("deny");
    expect(decide(q, { sql: "select 1" }, ctx("ask", { dbTarget: "demo" }))).toEqual({ do: "allow", input: { sql: "select 1", target: "demo" } });
    expect(decide(q, { sql: "select 1", target: "demo" }, ctx("ask", { dbTarget: "demo" })).do).toBe("allow");
    expect(verdict(q, { sql: "select 1", target: "prod" }, "ask", { dbTarget: "demo" })).toBe("deny");
    expect(verdict("mcp__daypass__open", {}, "auto", { dbTarget: "demo" })).toBe("deny");
  });

  it("asks for each web page and search again", () => {
    expect(decide("WebFetch", { url: "https://example.com/a" }, ctx("auto"))).toMatchObject({ do: "ask", key: null, detail: "https://example.com/a" });
    expect(decide("WebSearch", { query: "q" }, ctx("auto"))).toMatchObject({ do: "ask", key: null });
  });

  it("asks before reaching a host, and remembers that host", () => {
    const v = decide("SandboxNetworkAccess", { host: "registry.npmjs.org" }, ctx("auto"));
    if (v.do !== "ask" || !v.key) throw new Error("expected a key");
    expect(verdict("SandboxNetworkAccess", { host: "registry.npmjs.org" }, "auto", { remembered: [v.key] })).toBe("allow");
    expect(verdict("WebFetch", { url: "https://registry.npmjs.org/x" }, "auto", { remembered: [v.key] })).toBe("ask");
    expect(verdict("WebFetch", { url: "nope" }, "auto")).toBe("deny");
  });

  it("denies tools it does not know", () => {
    expect(verdict("Agent", {}, "auto")).toBe("deny");
    expect(verdict("mcp__other__thing", {}, "auto")).toBe("deny");
  });
});
