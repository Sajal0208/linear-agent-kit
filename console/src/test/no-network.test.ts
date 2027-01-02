import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { git } from "@/lib/agent/git";
import { realDeps } from "@/lib/agent/pr";
import { blocked } from "./no-network";

// example.com addresses, so even a broken guard would not ask GitHub.
const URL = "https://github.example.com/acme/web.git";

it("stops the real gh and git over the network", async () => {
  await expect(realDeps.gh(["--version"])).rejects.toThrow(/tried to reach GitHub/);
  await expect(git(["ls-remote", URL], { env: { GIT_ALLOW_PROTOCOL: "https" } })).rejects.toThrow(/tried to reach GitHub/);
  await expect((async () => promisify(execFile)("gh", ["--version"]))()).rejects.toThrow(/tried to reach GitHub/);
  expect(() => execFileSync("git", ["push", "git@github.example.com:acme/web.git"])).toThrow(/tried to reach GitHub/);
  expect(blocked.splice(0)).toHaveLength(4); // otherwise this test would fail, as it should
});

it("stops an address hidden in git's config", () => {
  const run = () => execFileSync("git", ["-c", `remote.x.url=${URL}`, "-c", "core.bare=true", "ls-remote", "x"], { stdio: "pipe" });
  expect(run).toThrow(/transport 'https' not allowed/);
});
