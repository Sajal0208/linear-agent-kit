import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { AgentError } from "./guard";
import type { WorkspaceRepo } from "./types";

const NAME = /^[A-Za-z0-9._-]+$/;
const Repo = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i),
  label: z.string().min(1),
  owner: z.string().regex(NAME),
  name: z.string().regex(NAME),
  base: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/),
  path: z.string().refine(path.isAbsolute, "must be an absolute path"),
});
const Config = z.object({ repos: z.array(Repo) });

/** Read on every call, so an edited file needs no restart. No file means no repos yet. */
export function workspaceRepos(): (WorkspaceRepo & { path: string })[] {
  const file = process.env.AGENT_WORKSPACE_CONFIG || path.join(process.cwd(), "config", "workspace.local.json");
  if (!existsSync(file)) return [];
  let repos;
  try {
    repos = Config.parse(JSON.parse(readFileSync(file, "utf8"))).repos;
  } catch (e) {
    const why = e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : "not valid JSON";
    throw new AgentError(`config/workspace.local.json: ${why}`, 500);
  }
  if (new Set(repos.map((r) => r.id)).size !== repos.length) throw new AgentError("config/workspace.local.json: duplicate repo ids", 500);
  return repos;
}

export function engineName(): "claude" | "demo" {
  return process.env.AGENT_ENGINE === "demo" ? "demo" : "claude";
}
