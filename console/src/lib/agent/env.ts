import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { claudeDir, emptyHome, tempDir } from "./home";

type Env = Record<string, string>;

function pick(names: string[]): Env {
  return Object.fromEntries(names.flatMap((n) => (process.env[n] ? [[n, process.env[n]!]] : [])));
}

let tools: string | undefined;

/**
 * PATH with Apple's real developer tools before /usr/bin. The git in /usr/bin only looks those up, and inside the
 * sandbox it cannot use its cache, so every git command would take seconds.
 */
function searchPath(): string {
  const dirs = (process.env.PATH ?? "/usr/bin:/bin").split(":").filter((d) => path.isAbsolute(d));
  if (process.platform !== "darwin") return dirs.join(":");
  if (tools === undefined) {
    try {
      tools = path.dirname(execFileSync("/usr/bin/xcrun", ["-f", "git"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15_000 }).trim());
    } catch {
      tools = "";
    }
  }
  if (tools && dirs.includes("/usr/bin")) dirs.splice(dirs.indexOf("/usr/bin"), 0, tools);
  return dirs.join(":");
}

/** Git settings that win over those of any repo. */
function gitConfig(settings: Env): Env {
  const all = Object.entries(settings);
  return Object.assign({ GIT_CONFIG_COUNT: String(all.length) }, ...all.map(([k, v], i) => ({ [`GIT_CONFIG_KEY_${i}`]: k, [`GIT_CONFIG_VALUE_${i}`]: v })));
}

/** HOME cannot be written, so package managers keep their caches in the temp folder. Only names that Claude Code itself ignores. */
function caches(dir: string): Env {
  const at = (name: string) => path.join(dir, "cache", name);
  return {
    npm_config_cache: at("npm"),
    COREPACK_HOME: at("corepack"),
    YARN_CACHE_FOLDER: at("yarn"),
    PIP_CACHE_DIR: at("pip"),
    GOCACHE: at("go"),
  };
}

/** The whole environment of the agent process: nothing from this server unless it is named here. */
export function agentEnv(threadId: string): Env {
  return {
    PATH: searchPath(),
    ...pick(["LANG", "LC_ALL", "TZ", "TERM", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"]),
    HOME: emptyHome(),
    ...(existsSync("/bin/zsh") ? { SHELL: "/bin/zsh" } : {}), // the bash of macOS is too old for Claude Code
    CLAUDE_CONFIG_DIR: claudeDir(),
    CLAUDE_CODE_TMPDIR: tempDir(threadId),
    // Keeps the key out of commands, hooks and MCP servers that the agent starts.
    CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
    DISABLE_UPDATES: "1",
    ENABLE_TOOL_SEARCH: "false",
    // Claude Code itself runs git outside the sandbox, always from the folder above the clones.
    CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: "1",
    CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: "1",
    GIT_TERMINAL_PROMPT: "0",
    ...gitConfig({ "core.fsmonitor": "false", "core.hooksPath": "/dev/null", "safe.bareRepository": "explicit" }),
    ...caches(tempDir(threadId)),
    npm_config_update_notifier: "false", // would ask for network access on any npm command
  };
}

/** Daypass reads its lease from the real home folder, and runs outside the agent's sandbox. */
export function daypassEnv(): Env {
  return { ...pick(["PATH", "LANG", "TZ", "DAYPASS_HOME"]), HOME: homedir() };
}

/** For git run by this server: the machine's own login, but never a prompt and never this server's own keys. */
export function gitEnv(): Env {
  return {
    PATH: searchPath(),
    ...pick(["HOME", "LANG", "TZ", "USER", "LOGNAME", "TMPDIR", "SSH_AUTH_SOCK", "XDG_CONFIG_HOME", "GH_CONFIG_DIR"]),
    GIT_TERMINAL_PROMPT: "0",
    GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o ConnectTimeout=15",
    GIT_LFS_SKIP_SMUDGE: "1",
  };
}
