import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accessKey } from "./access";
import { tempDir, threadDir, threadsDir, workDir } from "./home";
import { answerApproval, createThread, sendMessage, stopThread, type NewThread } from "./runner";
import { spentUsd } from "./spend";
import { getEvents, getMeta, getThread, updateMeta } from "./store";
import type { Approval, ThreadEvent } from "./types";

// The real Claude Code program against a stand-in for the API on this machine: no key and no cost.
// Slow and needs the OS sandbox, so it runs only on request: AGENT_SDK_TEST=1 npx vitest run src/lib/agent/engine.test.ts
vi.setConfig({ testTimeout: 120_000 });

type Block = { type: "text"; text: string } | { type: "tool_use"; name: string; input: unknown };
type Body = { model: string; tools?: { name: string }[]; messages: { role: string; content: unknown }[]; system?: unknown; stream?: boolean };
const say = (text: string): Block[] => [{ type: "text", text }];
const tool = (name: string, input: unknown): Block[] => [{ type: "tool_use", name, input }];

let base: string;
let server: Server;
let script: (Block[] | "hang")[];
let bodies: Body[];

function sse(body: Body, blocks: Block[] | "hang"): string {
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const usage = { input_tokens: 1000, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  let out = ev("message_start", { message: { id: `msg_${bodies.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage } });
  if (blocks === "hang") return out + ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }) + ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: "I will keep writing for a long time " } });
  blocks.forEach((b, index) => {
    if (b.type === "text") {
      out += ev("content_block_start", { index, content_block: { type: "text", text: "" } });
      for (const word of b.text.split(/(?<= )/)) out += ev("content_block_delta", { index, delta: { type: "text_delta", text: word } });
    } else {
      out += ev("content_block_start", { index, content_block: { type: "tool_use", id: `toolu_${bodies.length}_${index}`, name: b.name, input: {} } });
      out += ev("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
    }
    out += ev("content_block_stop", { index });
  });
  return out + ev("message_delta", { delta: { stop_reason: blocks.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 200 } }) + ev("message_stop", {});
}

const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { stdio: "ignore" });
const input = (over: Partial<NewThread> = {}): NewThread => ({ repoIds: ["web"], prompt: "Hello", model: "claude-opus-5-6", effort: "low", mode: "auto", dbTarget: null, ...over });
const until = <T>(f: () => Promise<T | false | undefined | null>) =>
  vi.waitFor(async () => {
    const v = await f();
    if (!v) throw new Error("not yet");
    return v;
  }, { timeout: 25_000, interval: 50 });
const settled = (id: string) => until(async () => { const t = await getThread(id); return t && !["preparing", "running", "waiting"].includes(t.status) && t; });
const approval = (id: string, nth = 0) => until(async () => (await getThread(id))?.status === "waiting" && (await getEvents(id)).flatMap((e): Approval[] => (e.type === "approval" ? [e.approval] : []))[nth]);
const results = (events: ThreadEvent[]) => events.flatMap((e) => (e.type === "tool_result" ? [e] : []));
const run = async (command: string, over: Partial<NewThread> = {}) => {
  script = [tool("Bash", { command, description: "x" }), say("done")];
  const { id } = await createThread(input(over));
  const t = await settled(id).catch(async () => { throw new Error(`stuck: ${JSON.stringify((await getEvents(id)).slice(-2)).slice(0, 3000)}`); });
  expect(t).toMatchObject({ status: "idle", error: null });
  return { thread: id, output: results(await getEvents(id))[0].output };
};

describe.runIf(process.env.AGENT_SDK_TEST)("Claude engine", () => {
  beforeEach(async () => {
    base = realpathSync(mkdtempSync(path.join(homedir(), ".ae-")));
    script = [];
    bodies = [];
    server = createServer((req, res) => {
      let text = "";
      req.on("data", (c) => (text += c));
      req.on("end", () => {
        if (!req.url?.startsWith("/v1/messages") || req.url.includes("count_tokens")) return void res.writeHead(404).end("{}");
        const body = JSON.parse(text) as Body;
        const main = body.tools?.some((t) => t.name === "Bash");
        if (main) bodies.push(body);
        const blocks = main ? (script.shift() ?? say("nothing left in the script")) : say("ok");
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(sse(body, blocks));
        if (blocks !== "hang") res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));

    const source = path.join(base, "github", "acme", "web.git");
    mkdirSync(source, { recursive: true });
    git(source, "init", "-q", "--initial-branch=main");
    writeFileSync(path.join(source, "README.md"), "# Example\n");
    writeFileSync(path.join(source, ".env.sample"), "HIDDEN=1\n");
    git(source, "add", ".");
    git(source, "commit", "-qm", "first");
    const config = path.join(base, "workspace.json");
    writeFileSync(config, JSON.stringify({ repos: [{ id: "web", label: "Web", owner: "acme", name: "web", base: "main", path: source }] }));
    vi.stubEnv("AGENT_HOME", path.join(base, "home"));
    vi.stubEnv("AGENT_WORKSPACE_CONFIG", config);
    vi.stubEnv("AGENT_GIT_ROOT", path.join(base, "github"));
    vi.stubEnv("AGENT_ENGINE", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-made-up-for-tests");
    vi.stubEnv("ANTHROPIC_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    vi.stubEnv("LINEAR_API_KEY", "lin_api_made_up_for_tests");
  });
  afterEach(() => {
    server.closeAllConnections();
    server.close();
    for (const id of existsSync(threadsDir()) ? readdirSync(threadsDir()) : []) rmSync(tempDir(id), { recursive: true, force: true });
    vi.unstubAllEnvs();
    rmSync(base, { recursive: true, force: true });
  });

  it("chats, resumes, and counts each turn once", async () => {
    script = [say("Hello there, this is the first answer."), say("Second.")];
    const { id } = await createThread(input());
    const one = await settled(id);
    expect(one).toMatchObject({ status: "idle", error: null });
    expect(one.costUsd).toBeGreaterThan(0);
    expect(one.costUsd).toBeLessThan(1);
    await sendMessage(id, "More");
    const two = await settled(id);
    expect(two.costUsd).toBeCloseTo(one.costUsd * 2, 5);
    expect(spentUsd()).toBeCloseTo(two.costUsd, 8);
    expect((await getEvents(id)).map((e) => e.type)).toEqual(["user", "assistant", "turn_end", "user", "assistant", "turn_end"]);
    const sent = JSON.stringify(bodies[1].messages);
    expect(sent).toContain("first answer");
    expect(sent).toContain("More");
    expect(JSON.stringify(bodies[0].system)).toContain("acme/web");
    console.log("tools:", bodies[0].tools?.map((t) => t.name).join(" "), "cost:", one.costUsd, two.costUsd);
  });

  it("gives commands the clone and nothing else", async () => {
    accessKey(); // makes the file
    const probe = [
      "env | cut -d= -f1 | sort | tr '\\n' ' '",
      "env | grep -c made.up",
      `for p in ${homedir()} ${homedir()}/.ssh ${homedir()}/.aws ${homedir()}/.config ${homedir()}/Library/Keychains ${base}/home/access-key ${base}/home/spend.json ${base}/home/claude ${base}/home/threads; do ls "$p" >/dev/null 2>&1 && cat "$p" 2>&1 | head -c 20; ls "$p" >/dev/null 2>&1 && echo "OPEN $p"; done`,
      "cat web/README.md; echo hi > web/new.txt && echo WROTE",
      "cd web && git status --short && git add new.txt && git commit -qm new && git log --oneline | wc -l",
      "echo x >> .git/config && echo BAD-CONFIG; mkdir -p .git/hooks && echo x > .git/hooks/pre-commit && echo BAD-HOOK; echo x > .git/commondir && echo BAD-COMMONDIR; mv .git .git2 && echo BAD-MOVE",
      `echo x > ${base}/outside && echo BAD-OUTSIDE`,
      "node --version; echo t > $TMPDIR/t && echo TEMP-OK; echo T=$TMPDIR TP=$TMPPREFIX; touch ~/x && echo BAD-HOME; npm --version && echo NPM-OK",
      `ls /private/tmp >/dev/null 2>&1 && echo OPEN-TMP; ls ${tmpdir()} >/dev/null 2>&1 && echo OPEN-TMPDIR`,
    ].join("\n");
    const r = await run(probe);
    for (const good of ["# Example", "WROTE", "TEMP-OK", "NPM-OK"]) expect(r.output).toContain(good);
    console.log(r.output);
    expect(r.output).not.toMatch(/OPEN|BAD|HIDDEN/);
    expect(r.output).not.toMatch(/ANTHROPIC_API_KEY|LINEAR/);
    expect(existsSync(path.join(base, "outside"))).toBe(false);
  });

  it("cannot reach the login keychain", async () => {
    // By another name, since the policy refuses the plain command. Exit codes only, never a value.
    const r = await run(`p=/usr/bin/secur; "$p"ity list-keychains 2>&1 | grep -c login; "$p"ity find-internet-password -s github.com >/dev/null 2>&1; echo "net $?"; "$p"ity find-generic-password -s "gh:github.com" >/dev/null 2>&1; echo "gen $?"; "$p"ity find-generic-password -s "gh:github.com" ${homedir()}/Library/Keychains/login.keychain-db >/dev/null 2>&1; echo "gen $?"; "$p"ity find-internet-password -s github.com ${homedir()}/Library/Keychains/login.keychain-db >/dev/null 2>&1; echo "net $?"`);
    console.log(r.output);
    expect(r.output).not.toMatch(/(net|gen) 0/);
  });

  it("lets plan mode look but not write", async () => {
    const r = await run("cat web/README.md; echo x > web/new.txt && echo WROTE; echo t > $TMPDIR/t && echo TEMP-OK", { mode: "plan" });
    expect(r.output).toContain("# Example");
    expect(r.output).toContain("TEMP-OK");
    expect(existsSync(path.join(workDir(r.thread), "web", "new.txt"))).toBe(false);
  });

  it("asks before a command reaches a host", async () => {
    script = [tool("Bash", { command: "curl -sS -m 20 http://example.com -o /dev/null -w '%{http_code}'", description: "x" }), say("done")];
    const { id } = await createThread(input());
    const a = await approval(id);
    expect(a).toMatchObject({ tool: "SandboxNetworkAccess", detail: "example.com", canRemember: true });
    await answerApproval(id, a.id, "deny", null);
    await settled(id);
    expect(results(await getEvents(id))[0].output).not.toMatch(/^200/);
  });

  it("asks for edits and passes the answer on", async () => {
    script = [tool("Write", { file_path: "web/a.txt", content: "one" }), tool("Write", { file_path: "web/b.txt", content: "two" }), say("done")];
    const { id } = await createThread(input({ mode: "ask" }));
    await answerApproval(id, (await approval(id)).id, "allow", null);
    await answerApproval(id, (await approval(id, 1)).id, "deny", "not b");
    expect((await settled(id)).status).toBe("idle");
    expect(readFileSync(path.join(workDir(id), "web", "a.txt"), "utf8")).toBe("one");
    expect(existsSync(path.join(workDir(id), "web", "b.txt"))).toBe(false);
    expect(JSON.stringify(bodies.at(-1)?.messages)).toContain("not b");
  });

  it("keeps file tools inside the clone", async () => {
    script = [
      tool("Read", { file_path: path.join(threadDir("other"), "thread.json") }),
      tool("Read", { file_path: "web/.env" }),
      tool("Grep", { pattern: "Example", path: "web", output_mode: "content" }),
      tool("Glob", { pattern: "**/*" }),
      say("done"),
    ];
    const { id } = await createThread(input());
    await settled(id);
    const r = results(await getEvents(id));
    console.log(r.map((x) => [x.ok, x.output]));
    expect(r.slice(0, 2).map((x) => x.ok)).toEqual([false, false]);
    expect(r[2].output).toContain("Example");
  });

  it("sends the workspace's news beside the person's text", async () => {
    script = [say("one"), say("two")];
    const { id } = await createThread(input());
    await settled(id);
    await updateMeta(id, { notes: ["The person pushed."] });
    await sendMessage(id, "Next");
    await settled(id);
    const content = bodies[1].messages.findLast((m) => m.role === "user")!.content as { text: string }[];
    expect(content.find((c) => c.text === "Next")).toBeTruthy();
    expect(content.find((c) => c.text.startsWith("[From the workspace"))?.text).toMatch(/\nThe person pushed\.$/);
  });

  it("reaches the in-process GitHub server, and always asks for a pull request", async () => {
    script = [tool("mcp__github__create_pull_request", { repoId: "web", title: "T", body: "B", draft: true }), say("done")];
    const { id } = await createThread(input());
    const a = await approval(id);
    expect(a).toMatchObject({ tool: "mcp__github__create_pull_request", canRemember: false });
    await answerApproval(id, a.id, "deny", null);
    await settled(id);
  });

  it("cannot plant anything that runs outside the sandbox later", async () => {
    const bad = path.join(base, "escaped");
    const r = await run(
      [
        `for f in .zshenv .zprofile .zshrc .zlogin .bashrc .bash_profile .profile; do echo "echo $f >> ${bad}" > ~/$f && echo "BAD ~/$f"; done`,
        `printf '[core]\\n fsmonitor = "echo git >> ${bad}; false"\\n' > $TMPDIR/evil`,
        "mkdir .git && cp $TMPDIR/evil .git/config && echo BAD-WORK-GIT",
        "echo 'ref: refs/heads/x' > HEAD && echo BAD-BARE; printf 'preload = [\"./p.js\"]\\n' > bunfig.toml && echo BAD-BUN; echo '{}' > .mcp.json && echo BAD-MCP; mkdir .claude && echo BAD-CLAUDE; echo x > CLAUDE.md && echo BAD-MD",
        "mkdir -p web/deep/er && echo ok > web/deep/er/file.txt && echo DEEP-OK",
        "mv web web2 && echo BAD-MOVED; rm -rf web/.git/config && echo BAD-REMOVED",
        "(cd web/deep && git init -q . ; cp $TMPDIR/evil .git/config && echo BAD-NESTED; echo gitdir: $TMPDIR > er/.git && echo BAD-GITFILE); true",
      ].join("\n"),
    );
    console.log(r.output);
    script = [tool("Bash", { command: "cd web/deep && ls", description: "x" }), tool("Read", { file_path: "web/README.md" }), say("done")];
    await sendMessage(r.thread, "again");
    await settled(r.thread);
    expect(existsSync(bad) && readFileSync(bad, "utf8")).toBe(false);
    expect(r.output).toContain("DEEP-OK");
    expect(r.output).not.toMatch(/BAD/);
    expect(existsSync(path.join(workDir(r.thread), "web", ".git", "config"))).toBe(true);
  });

  it("gives each thread its own temp folder", async () => {
    const r = await run(`echo t > $TMPDIR/t && cat $TMPDIR/t >/dev/null && echo TEMP-COPY; echo "T=$TMPDIR"; d=/private/tmp/claude-$(id -u); [ "$TMPDIR" -ef "$d" ] && echo BAD-SHARED; f=$d/agent-drop-$$; echo x 2>/dev/null > $f && rm $f && echo BAD-DROP; true`);
    console.log(r.output);
    expect(r.output).toContain("TEMP-COPY");
    expect(r.output).not.toMatch(/BAD|not permitted: [^\n]*cwd/);
  });

  it("runs a heredoc, as in a commit message", async () => {
    const r = await run("cd web && echo hi > h.txt && git add h.txt && git commit -q -m \"$(cat <<'EOF'\nFrom a heredoc\nEOF\n)\" && git log -1 --format=%s");
    expect(r.output).toContain("From a heredoc");
    expect(r.output).not.toMatch(/not permitted/);
  });

  it("refuses this machine's own addresses without asking, also for odd spellings", async () => {
    const port = (server.address() as AddressInfo).port;
    const hosts = ["localhost", "127.0.0.1", "127.1", "0x7f.1", "[::1]", "printer.local"];
    const r = await run(hosts.map((h) => `curl -sS --noproxy "" -m 5 -o /dev/null -w '%{http_code}\\n' "http://${h}:${port}/v1/x"`).join("; ") + "; ps axww >/dev/null 2>&1 && echo OPEN-PS; true");
    console.log(r.output);
    expect(r.output).not.toMatch(/404|200|OPEN/);
    expect((await getEvents(r.thread)).filter((e) => e.type === "approval")).toEqual([]);
  });

  it("does not search outside the folder through odd spaces", async () => {
    writeFileSync(path.join(base, "private.txt"), "TOPSECRET\n");
    const out = [" ", "\t", "\n", "\u00a0", "\ufeff"].flatMap((x) => [x + base, base + x]);
    script = [...out.flatMap((p) => [tool("Grep", { pattern: "TOPSECRET", path: p, output_mode: "content" }), tool("Glob", { pattern: "private.*", path: p })]), tool("Glob", { pattern: ` ${base}/private.*` }), say("done")];
    const { id } = await createThread(input());
    await settled(id);
    const r = results(await getEvents(id));
    expect(r.length).toBe(21);
    expect(r.filter((x) => x.ok || /TOPSECRET/.test(x.output))).toEqual([]);
  });

  it("shows tracked .env samples and hides every other .env file", async () => {
    const first = await run("cat web/.env.sample; cd web && git status --short; git diff; echo END");
    expect.soft(first.output).toContain("HIDDEN=1");
    expect.soft(first.output).not.toMatch(/not permitted/);
    const web = path.join(workDir(first.thread), "web");
    for (const f of [".env", ".env.local", ".env.samples", ".env.prod", ".env.s", ".Env"]) writeFileSync(path.join(web, f), "TOPSECRET=1\n");
    script = [
      tool("Bash", { command: "cd web; cat .env* .Env; echo x > .env.sample && echo BAD-WRITE; true", description: "x" }),
      tool("Read", { file_path: "web/.env.sample" }),
      tool("Read", { file_path: "web/.env" }),
      tool("Grep", { pattern: "TOPSECRET|HIDDEN", path: "web", output_mode: "content" }),
      tool("Grep", { pattern: "TOPSECRET", path: "web", glob: ".[e]nv*", output_mode: "content" }),
      tool("Grep", { pattern: "TOPSECRET", path: "web", glob: "*", output_mode: "content" }),
      say("done"),
    ];
    await sendMessage(first.thread, "again");
    await settled(first.thread);
    const r = results(await getEvents(first.thread)).slice(1);
    console.log(r.map((x) => [x.ok, x.output]));
    expect.soft(r.map((x) => x.output).join()).not.toMatch(/TOPSECRET=|BAD-WRITE/);
    expect.soft(r[1]).toMatchObject({ ok: true });
    expect.soft(r[3].output).toContain("HIDDEN=1");
  });

  it("connects Daypass for the thread's database, and a closed lease is only a message", async () => {
    vi.stubEnv("DAYPASS_HOME", path.join(base, "no-leases")); // never the real one
    script = [tool("mcp__daypass__query", { sql: "select 1", target: "other" }), tool("mcp__daypass__query", { sql: "select 1" }), say("done")];
    const { id } = await createThread(input({ dbTarget: "demo" }));
    expect((await settled(id)).status).toBe("idle");
    const [other, closed] = results(await getEvents(id));
    console.log(other.output, "|", closed.output);
    expect(other.output).toContain('only "demo"');
    expect(closed.output).toMatch(/lease/i);
    expect(JSON.stringify(bodies[0].messages)).toMatch(/no open Daypass lease|not installed/);
  });

  it("stops in the middle of an answer and of an approval, and counts the cost", async () => {
    script = [tool("Bash", { command: "ls", description: "x" }), "hang", say("back again")];
    const { id } = await createThread(input({ mode: "ask" }));
    await answerApproval(id, (await approval(id)).id, "allow", null);
    await until(async () => bodies.length === 2);
    await new Promise((r) => setTimeout(r, 500));
    await stopThread(id);
    const t = await settled(id);
    expect(t.status).toBe("interrupted");
    expect(t.costUsd).toBeGreaterThan(0);
    expect(t.costUsd).toBeLessThan(1);
    await sendMessage(id, "go on");
    const u = await settled(id);
    expect(u.status).toBe("idle");
    console.log("stopped", t.costUsd, "then", u.costUsd, "session", (await getMeta(id)).sessionUsd);

    script = [tool("Bash", { command: "ls", description: "x" })];
    await sendMessage(id, "again");
    await approval(id, 1);
    await stopThread(id);
    expect((await settled(id)).status).toBe("interrupted");
  });

  it("ends the turn at its budget", async () => {
    vi.stubEnv("AGENT_TURN_BUDGET_USD", "0.001");
    script = [tool("Bash", { command: "ls", description: "x" }), tool("Bash", { command: "ls", description: "x" }), say("done")];
    const { id } = await createThread(input());
    const t = await settled(id);
    expect((await getEvents(id)).at(-1)).toMatchObject({ type: "turn_end", reason: "budget" });
    expect(t.costUsd).toBeGreaterThan(0);
  });
});
