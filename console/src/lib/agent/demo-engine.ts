import { appendFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Engine, TurnResult } from "./engine";
import { repoDir } from "./home";

/**
 * A scripted engine for trying the UI without a key. It costs nothing and reaches nothing, but uses the same
 * checks, approvals and events as the real one. Words in the message steer it: "fail", "long", "push", "pr".
 */
export const demoEngine: Engine = async ({ thread, text, sessionId, sessionUsd, signal }, io) => {
  const pause = Number(process.env.AGENT_DEMO_DELAY_MS ?? 40);
  let costUsd = 0;
  let n = 0;
  const id = () => `demo-${Date.now().toString(36)}-${++n}`;
  const end = (reason: TurnResult["reason"], message: string | null = null): TurnResult => ({ reason, message, costUsd, sessionUsd: sessionUsd + costUsd });
  const has = (word: string) => new RegExp(`\\b${word}\\b`, "i").test(text);

  const write = async (channel: "assistant" | "thinking", full: string) => {
    const block = id();
    let soFar = "";
    for (const word of full.split(/(?<=\s)/)) {
      await sleep(pause, undefined, { signal });
      soFar += word;
      io.delta(channel, block, soFar);
    }
    await io.block(channel, block, full);
    costUsd += 0.004;
    io.cost(costUsd);
  };

  const call = async (tool: string, input: Record<string, unknown>, run: () => Promise<string> | string): Promise<boolean> => {
    const callId = id();
    await io.tool(callId, tool, input);
    const v = await io.check(tool, input);
    const no = v.do === "deny" ? v.reason : v.do === "ask" ? await io.ask(tool, input, signal) : null;
    signal.throwIfAborted();
    await sleep(pause * 5, undefined, { signal });
    await io.result(callId, no === null, no ?? (await run()));
    return no === null;
  };

  try {
    if (!sessionId) await io.session(`demo-${thread.id}`);
    const repo = thread.repos[0]?.repoId ?? "app";
    await write("thinking", "I should look at the repo first, then make the smallest change that answers the question.");
    await write("assistant", `This is the **demo engine**, so no model is running. You said:\n\n> ${text.split("\n")[0].slice(0, 200)}\n\nI will look around first.`);
    await call("Read", { file_path: `${repo}/README.md` }, () => "1\t# Example\n2\t\n3\tSample output from the demo engine.");
    if (has("fail")) return end("error", "The demo engine failed because the message says \"fail\".");

    if (thread.dbTarget) {
      await call("mcp__daypass__query", { sql: "select status, count(*) from orders group by status limit 20" }, () => "2 row(s), 12 ms\nstatus | count\nopen   | 14\nclosed | 322\n(sample rows from the demo engine)");
    }
    if (has("long")) {
      await write("assistant", Array.from({ length: 40 }, (_, i) => `${i + 1}. A line of a long answer, to try scrolling and the stop button.`).join("\n"));
    }
    if (has("push")) await call("Bash", { command: "git push origin main", description: "Push" }, () => "");

    if (thread.kind === "review") {
      await write("assistant", "I read the pull request. Demo reviews have no findings of their own.");
    } else {
      const file = `${repo}/agent-demo.md`;
      const content = `# Demo change\n\nWritten by the demo engine.\n`;
      const edited = await call("Write", { file_path: file, content }, async () => {
        await appendFile(path.join(repoDir(thread.id, repo), "agent-demo.md"), content);
        return `Wrote ${file}`;
      });
      await call("Bash", { command: `cd ${repo} && npm test`, description: "Run the tests" }, () => "Tests  12 passed (12)\n(sample output from the demo engine, nothing ran)");
      if (has("pr")) {
        await call("mcp__github__create_pull_request", { repoId: repo, title: "Demo change", body: "Opened from the demo engine.", draft: true }, () => "The demo engine does not open pull requests.");
      }
      await write("assistant", edited ? `I added \`agent-demo.md\`. Open the diff to see it.\n\n\`\`\`ts\nexport const demo = true;\n\`\`\`` : "I changed nothing, because edits were not allowed.");
    }
    return end("done");
  } catch (e) {
    if (signal.aborted) return end("stopped");
    throw e;
  }
};
