// Starts the console on this machine only, and opens the private link that lets your browser in.
import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = process.env.PORT || "3000";
const url = `http://127.0.0.1:${port}`;

/** AGENT_HOME as the server sees it. Nothing else is taken from the env files. */
function agentHome() {
  let home = process.env.AGENT_HOME;
  for (const f of [".env.development.local", ".env.local", ".env.development", ".env"]) {
    if (home === undefined && existsSync(path.join(root, f))) home = parseEnv(readFileSync(path.join(root, f), "utf8")).AGENT_HOME;
  }
  return path.resolve(root, home || path.join(homedir(), ".agent-console"));
}

/** "ours" when the workspace answers there, "other" for anything else, null for nothing. */
async function probe() {
  try {
    const res = await fetch(`${url}/api/workspace`, { signal: AbortSignal.timeout(60_000) });
    return res.status === 401 && (await res.json()).code === "locked" ? "ours" : "other";
  } catch (e) {
    return e.cause?.code === "ECONNREFUSED" ? null : "other";
  }
}

function open() {
  const key = readFileSync(path.join(agentHome(), "access-key"), "utf8").trim(); // the server made it when it was probed
  const link = `${url}/?key=${key}`;
  const program = process.platform === "darwin" ? "open" : "xdg-open";
  execFile(program, [link], (e) => console.log(e ? `Open this link once in your browser. Keep it private:\n${link}` : `The workspace is open at ${url}`));
}

const found = await probe();
if (found === "other") {
  console.error(`Another program answers on port ${port}. Stop it, or pick a port: PORT=3005 pnpm workspace`);
  process.exit(1);
}
if (found === "ours") {
  open();
} else {
  const next = path.join(root, "node_modules", "next", "dist", "bin", "next");
  const server = spawn(process.execPath, [next, "dev", "-H", "127.0.0.1", "-p", port], { cwd: root, stdio: "inherit" });
  server.on("exit", (code) => process.exit(code ?? 0));
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => server.kill(s));
  let up = null;
  for (let i = 0; i < 120 && !up; i++) {
    await new Promise((r) => setTimeout(r, 500));
    up = await probe();
  }
  if (up === "ours") {
    try {
      open();
    } catch (e) {
      server.kill(); // or it would go on alone and hold the port
      throw e;
    }
  } else console.error("The console did not start as expected. See the messages above.");
}
