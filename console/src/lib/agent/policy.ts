import { readlinkSync, realpathSync } from "node:fs";
import path from "node:path";
import type { Mode, Thread } from "./types";

export type PolicyContext = {
  kind: Thread["kind"];
  mode: Mode;
  dbTarget: string | null;
  /** The thread's work folder, and the folder relative paths start from. */
  root: string;
  /** Other folders the file tools may read. */
  readable: string[];
  /** Tracked .env samples, from the root. */
  samples: string[];
  /** Keys from answers the person chose to remember. */
  remembered: string[];
};

export type Verdict =
  /** `input`, when set, replaces what the model sent. */
  | { do: "allow"; input?: Record<string, unknown> }
  /** `input` as above. `key` is what "always allow" would remember, or null when it may not be remembered. */
  | { do: "ask"; key: string | null; title: string; detail: string; input?: Record<string, unknown> }
  | { do: "deny"; reason: string };

const ALLOW: Verdict = { do: "allow" };
const deny = (reason: string): Verdict => ({ do: "deny", reason });
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Where a path really leads, following links also when the last part does not exist yet. */
function real(p: string, hops = 0): string {
  try {
    return realpathSync(p);
  } catch {
    const parent = path.dirname(p);
    if (parent === p || hops > 40) return p;
    const here = path.join(real(parent, hops + 1), path.basename(p));
    try {
      return real(path.resolve(path.dirname(here), readlinkSync(here)), hops + 1); // a link to something missing
    } catch {
      return here;
    }
  }
}

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir + path.sep);
const isEnv = (p: string) => p.split(path.sep).some((part) => /^\.env/i.test(part));
// Some tools trim what they get, so "ok" here could be somewhere else there.
const odd = (s: string) => s !== s.trim() || /[\u0000-\u001f\u007f]/.test(s);

/** Env files that only show which settings exist. They are readable when git tracks them. */
export const ENV_SAMPLES = ["example", "sample", "template"];

/** Where a path leads when it is fine, otherwise why it is not. */
function place(p: string, ctx: PolicyContext, write: boolean): { to: string } | { bad: string } {
  if (!p || p.startsWith("~") || odd(p)) return { bad: "Give a plain path inside the work folder, with no spaces around it." };
  const asked = path.resolve(ctx.root, p);
  const to = real(asked);
  const root = real(ctx.root);
  const dir = [root, ...(write ? [] : ctx.readable.map((d) => real(d)))].find((d) => inside(to, d));
  if (!dir) return { bad: "That path is outside this thread's work folder." };
  const rel = path.relative(dir, to);
  const sample = !write && dir === root && ctx.samples.includes(rel);
  if (!sample && (isEnv(rel) || isEnv(path.basename(asked)))) return { bad: ".env files are off limits." };
  if (write && rel.split(path.sep).some((part) => part.toLowerCase() === ".git")) return { bad: "Git's own files may not be edited. Use git commands." };
  if (write && !rel.includes(path.sep)) return { bad: "Write inside one of the repos." };
  return { to };
}

function badGlob(glob: string, ctx: PolicyContext): string | null {
  if (!glob) return null;
  if (odd(glob)) return "Give a pattern with no spaces around it.";
  if (/\.env/i.test(glob) && !ENV_SAMPLES.some((w) => glob.endsWith(`.env.${w}`))) return ".env files are off limits.";
  if (glob.startsWith("~") || /(^|[/{,])\.\.([/},]|$)/.test(glob)) return "That pattern leaves the work folder.";
  const fixed = glob.slice(0, glob.search(/[*?{[]|$/)).replace(/[^/]*$/, "");
  const at = fixed ? place(fixed, ctx, false) : null;
  return at && "bad" in at ? at.bad : null;
}

// Text checks can be tricked. They give the model a clear answer early; what really stops a push is that
// commands have no GitHub login, cannot read the home folder, and cannot reach a host nobody approved.
const START = String.raw`(?:^|[\s;&|()\x60{}=])(?:[\w./-]*/)?`;
const GIT = new RegExp(String.raw`${START}git(?:\s+(?:-[cC]\s+\S+|-(?![cC]\s)\S+))*\s+(?:push|merge|pull|send-pack)(?![\w-])`);
const PROGRAMS = new RegExp(String.raw`${START}(?:gh|hub|glab|security)(?=\s|$|[;&|)])`);
const MERGE_URL = /\/(pulls\/[^/\s]+\/merge|merges)\b|mergePullRequest|enablePullRequestAutoMerge/;

function badCommand(command: string): string | null {
  const plain = command.replace(/['"\\]/g, (c, i) => (c === "\\" || /\w/.test(command[i - 1] ?? "") ? "" : " "));
  for (const text of [command, plain, command.replace(/['"\\]/g, "")]) {
    if (PROGRAMS.test(text)) return "gh and other account tools are not available here. Use the create_pull_request tool for a pull request.";
    if (GIT.test(text)) return "Pushing and merging are not available here. Use the create_pull_request tool for a pull request.";
    if (MERGE_URL.test(text)) return "Merging is never allowed here.";
  }
  return null;
}

const DB_TOOLS = new Set(["list_tables", "describe_table", "explain", "query"]);

/** Decides one tool call: allow it, ask the person, or deny it. */
export function decide(tool: string, input: Record<string, unknown>, ctx: PolicyContext): Verdict {
  const readOnly = ctx.kind === "review" || ctx.mode === "plan";
  const why = ctx.kind === "review" ? "Review threads are read-only." : "Plan mode is read-only.";
  const ask = (key: string, title: string, detail: string): Verdict =>
    ctx.remembered.includes(key) ? ALLOW : { do: "ask", key, title, detail };

  switch (tool) {
    // The tools get the path that was checked, not the text it came from.
    case "Read": {
      const at = place(str(input.file_path), ctx, false);
      return "bad" in at ? deny(at.bad) : { do: "allow", input: { ...input, file_path: at.to } };
    }
    case "Grep":
    case "Glob": {
      const bad = badGlob(str(tool === "Glob" ? input.pattern : input.glob), ctx);
      if (bad) return deny(bad);
      if (input.path === undefined) return ALLOW;
      const at = place(str(input.path), ctx, false);
      return "bad" in at ? deny(at.bad) : { do: "allow", input: { ...input, path: at.to } };
    }
    case "Edit":
    case "Write": {
      if (readOnly) return deny(why);
      const at = place(str(input.file_path), ctx, true);
      if ("bad" in at) return deny(at.bad);
      const fixed = { ...input, file_path: at.to };
      if (ctx.mode !== "ask" || ctx.remembered.includes("edits")) return { do: "allow", input: fixed };
      const rel = path.relative(real(ctx.root), at.to);
      const detail =
        tool === "Write" ? `${rel}\n\n${str(input.content)}` : `${rel}${input.replace_all ? " (every match)" : ""}\n\n- ${str(input.old_string).replace(/\n/g, "\n- ")}\n+ ${str(input.new_string).replace(/\n/g, "\n+ ")}`;
      return { do: "ask", key: "edits", title: `${tool} ${rel}`, detail, input: fixed };
    }
    case "Bash": {
      const command = str(input.command);
      if (input.dangerouslyDisableSandbox) return deny("Commands always run in the sandbox here.");
      if (input.run_in_background) return deny("Background commands are not available here.");
      const bad = badCommand(command);
      if (bad) return deny(bad);
      // In read-only threads the sandbox blocks every write to the work folder.
      if (readOnly || ctx.mode === "auto") return ALLOW;
      return ask(`bash:${command}`, "Run a command", command);
    }
    case "SandboxNetworkAccess": {
      const host = str(input.host).toLowerCase();
      if (readOnly || !host) return deny(readOnly ? why : "No host given.");
      return ask(`net:${host}`, `Let commands reach ${host}`, host);
    }
    case "WebFetch": {
      if (ctx.kind === "review") return deny(why);
      const url = str(input.url);
      if (!URL.canParse(url)) return deny("That is not a full URL.");
      const { host } = new URL(url);
      return { do: "ask", key: null, title: `Open ${host}`, detail: url }; // the address itself can carry data out
    }
    case "WebSearch":
      if (ctx.kind === "review") return deny(why);
      return { do: "ask", key: null, title: "Search the web", detail: JSON.stringify(input, null, 2) };
    case "mcp__github__create_pull_request":
      if (readOnly) return deny(why);
      return { do: "ask", key: null, title: "Open a pull request", detail: JSON.stringify(input, null, 2) };
    case "mcp__github__submit_review":
      return ctx.kind === "review" ? ALLOW : deny("Only review threads can save a review.");
  }

  if (tool.startsWith("mcp__daypass__")) {
    if (!ctx.dbTarget) return deny("This thread has no database access.");
    const name = tool.slice("mcp__daypass__".length);
    if (name === "daypass_status") return ALLOW;
    if (!DB_TOOLS.has(name)) return deny("That database tool is not available here.");
    if (input.target !== undefined && input.target !== ctx.dbTarget) return deny(`This thread may query only "${ctx.dbTarget}".`);
    return { do: "allow", input: { ...input, target: ctx.dbTarget } };
  }
  return deny(`${tool} is not available here.`);
}
