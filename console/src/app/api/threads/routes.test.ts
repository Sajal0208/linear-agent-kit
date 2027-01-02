import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keyCookie } from "@/lib/agent/access";
import { addThread, appendEvent, getThread } from "@/lib/agent/store";
import type { Thread } from "@/lib/agent/types";
import { GET as events } from "./[id]/events/route";
import { PATCH } from "./[id]/route";
import { GET, POST } from "./route";

const thread: Thread = {
  id: "t1", kind: "chat", title: "Hi", status: "idle", error: null, model: "claude-opus-5-6", effort: "low", mode: "ask", repos: [],
  dbTarget: null, review: null, archived: false, costUsd: 0, createdAt: "2027-01-01T00:00:00Z", updatedAt: "2027-01-01T00:00:00Z",
};
const host = "localhost:3000";
const write = (method: string, body: unknown) =>
  new Request(`http://${host}/x`, { method, headers: { host, cookie: keyCookie(), origin: `http://${host}`, "content-type": "application/json" }, body: JSON.stringify(body) });
const at = { params: Promise.resolve({ id: "t1" }) };

let home: string;
beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "agent-routes-"));
  vi.stubEnv("AGENT_HOME", home);
  await addThread(thread);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

describe("thread routes", () => {
  it("lists threads, but not in hosted mode or for another host", async () => {
    expect(await (await GET(new Request(`http://${host}/x`, { headers: { host, cookie: keyCookie() } }))).json()).toMatchObject({ threads: [{ id: "t1" }] });
    expect((await GET(new Request("http://evil.example/x", { headers: { host: "evil.example" } }))).status).toBe(403);
    vi.stubEnv("CONSOLE_HOSTED", "1");
    expect((await GET(new Request(`http://${host}/x`, { headers: { host, cookie: keyCookie() } }))).status).toBe(404);
  });

  it("checks bodies", async () => {
    const res = await POST(write("POST", { repoIds: ["a"], prompt: "x", model: "gpt", effort: "low", mode: "ask", dbTarget: null }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("model");
    expect((await PATCH(write("PATCH", { status: "running" }), at)).status).toBe(400);
    expect((await PATCH(write("PATCH", { title: "New", mode: "plan" }), at)).status).toBe(200);
    expect(await getThread("t1")).toMatchObject({ title: "New", mode: "plan" });
  });

  it("streams from the last event the browser saw, and stops listening when it leaves", async () => {
    for (const n of [1, 2, 3]) await appendEvent("t1", { type: "user", id: `u${n}`, text: `m${n}` });
    const gone = new AbortController();
    const res = await events(new Request(`http://${host}/x?after=1`, { headers: { host, cookie: keyCookie(), "last-event-id": "2" }, signal: gone.signal }), at);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let text = "";
    while (!text.includes('"kind":"thread"')) text += dec.decode((await reader.read()).value);
    await appendEvent("t1", { type: "user", id: "u4", text: "m4" });
    while (!text.includes("m4")) text += dec.decode((await reader.read()).value);
    expect([...text.matchAll(/^id: (\d+)$/gm)].map((m) => m[1])).toEqual(["3", "4"]);
    gone.abort();
    expect((await reader.read()).done).toBe(true);
    const store = (globalThis as unknown as { __agentStore: { entries: Map<string, { listeners: Set<unknown> }> } }).__agentStore;
    expect(store.entries.get("t1")!.listeners.size).toBe(0);
  });
});
