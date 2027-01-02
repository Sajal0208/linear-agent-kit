import { appendFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eventsFile, threadDir, threadFile } from "./home";
import { addThread, appendEvent, clearPartials, getEvents, getMeta, getThread, listThreads, redactText, sendDelta, subscribe, updateMeta, updateThread } from "./store";
import type { StreamMessage, Thread } from "./types";

const thread = (id: string): Thread => ({
  id, kind: "chat", title: "Hi", status: "idle", error: null, model: "claude-opus-5-6", effort: "low", mode: "ask", repos: [],
  dbTarget: null, review: null, archived: false, costUsd: 0, createdAt: "2027-01-01T00:00:00Z", updatedAt: "2027-01-01T00:00:00Z",
});
const restart = () => void delete (globalThis as { __agentStore?: unknown }).__agentStore;
const say = (id: string, text: string) => ({ type: "assistant" as const, id, text });

let home: string;
beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "agent-store-"));
  vi.stubEnv("AGENT_HOME", home);
  await addThread(thread("t1"));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

describe("store", () => {
  it("numbers events in call order, also when called together", async () => {
    await Promise.all(Array.from({ length: 50 }, (_, i) => appendEvent("t1", say(`m${i}`, String(i)))));
    const events = await getEvents("t1");
    expect(events.map((e) => e.seq)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(events.map((e) => e.type === "assistant" && e.text)).toEqual(Array.from({ length: 50 }, (_, i) => String(i)));
    expect((await getEvents("t1", 48)).map((e) => e.seq)).toEqual([49, 50]);
  });

  it("redacts before saving and sending", async () => {
    vi.stubEnv("MY_SERVICE_TOKEN", "plain-looking-value-123");
    const seen: StreamMessage[] = [];
    await subscribe("t1", 0, (m) => seen.push(m));
    const text = ["sk-ant-abc123", "ghp_abc123", "gho_abc123", "postgres://app:hunter2@db/x", "plain-looking-value-123", "AKIAABCDEFGHIJKLMNOP"].join(" ");
    await appendEvent("t1", { type: "approval", approval: { id: "a", tool: "Bash", title: "x", detail: text, canRemember: true } });
    await updateThread("t1", { error: text });
    const all = (await readFile(eventsFile("t1"), "utf8")) + (await readFile(threadFile("t1"), "utf8")) + JSON.stringify(seen);
    for (const s of ["abc123", "hunter2", "plain-looking", "AKIAABC"]) expect(all).not.toContain(s);
  });

  it("never sends a secret that arrives in pieces", async () => {
    const seen: string[] = [];
    await subscribe("t1", 0, (m) => m.kind === "delta" && seen.push(m.text));
    const full = "the key is sk-ant-verysecret123 and Bearer abcdefghij then done now ok";
    for (let i = 1; i <= full.length; i++) await sendDelta("t1", "b", "assistant", full.slice(0, i));
    expect(seen.join("")).toBe("the key is sk-ant-REDACTED and Bearer REDACTED then done ");
  });

  it("keeps private files private", async () => {
    expect((await stat(threadDir("t1"))).mode & 0o777).toBe(0o700);
    await appendEvent("t1", say("a", "x"));
    expect((await stat(threadFile("t1"))).mode & 0o777).toBe(0o600);
    expect((await stat(eventsFile("t1"))).mode & 0o777).toBe(0o600);
  });

  it("keeps meta out of threads", async () => {
    await updateMeta("t1", { sessionId: "s-1" });
    expect(JSON.stringify([await getThread("t1"), await listThreads()])).not.toContain("s-1");
    expect((await getMeta("t1")).sessionId).toBe("s-1");
  });

  it("marks busy threads interrupted and open approvals expired after a restart", async () => {
    await appendEvent("t1", { type: "approval", approval: { id: "a1", tool: "Bash", title: "", detail: "", canRemember: true } });
    await appendEvent("t1", { type: "approval_result", id: "a1", decision: "allow", note: null });
    await appendEvent("t1", { type: "approval", approval: { id: "a2", tool: "Bash", title: "", detail: "", canRemember: true } });
    await updateThread("t1", { status: "waiting" });
    await addThread(thread("t2"));
    await appendFile(eventsFile("t1"), '{"seq":4,"ty'); // crash in the middle of a write
    restart();
    expect((await getThread("t1"))?.status).toBe("interrupted");
    expect((await getThread("t2"))?.status).toBe("idle");
    const events = await getEvents("t1");
    expect(events.slice(3)).toMatchObject([
      { seq: 4, type: "approval_result", id: "a2", decision: "expired" },
      { seq: 5, type: "turn_end", reason: "stopped" },
    ]);
    expect((await appendEvent("t1", say("x", "y"))).seq).toBe(6);
  });

  it("replays and goes live with no gap or repeat", async () => {
    const writes = Array.from({ length: 200 }, (_, i) => i);
    for (const i of writes.slice(0, 50)) await appendEvent("t1", say(`m${i}`, "x"));
    const rest = Promise.all(writes.slice(50).map((i) => appendEvent("t1", say(`m${i}`, "x"))));
    const seqs: number[] = [];
    const stop = await subscribe("t1", 10, (m) => m.kind === "event" && seqs.push(m.event.seq));
    await rest;
    expect(seqs).toEqual(Array.from({ length: 190 }, (_, i) => i + 11));
    stop();
    await appendEvent("t1", say("late", "x"));
    expect(seqs).toHaveLength(190);
  });

  it("gives a browser that joins midway the text so far", async () => {
    await sendDelta("t1", "b", "assistant", "one two three four five");
    const seen: StreamMessage[] = [];
    await subscribe("t1", 0, (m) => m.kind === "delta" && seen.push(m));
    await sendDelta("t1", "b", "assistant", "one two three four five six seven");
    expect(seen.map((m) => m.kind === "delta" && m.text)).toEqual(["one two three ", "four five "]);
    await clearPartials("t1");
  });

  it("loads the good threads when others are damaged", async () => {
    const good = JSON.parse(await readFile(threadFile("t1"), "utf8"));
    const put = async (id: string, text: string) => {
      await mkdir(threadDir(id), { recursive: true });
      await writeFile(threadFile(id), text);
    };
    await put("half", "{");
    await put("empty", "null");
    await put("bare", JSON.stringify({ ...good, id: "bare", repos: undefined }));
    await put("other", JSON.stringify(good));
    await put("old", JSON.stringify({ ...good, id: "old", meta: {} }));
    await put("events", JSON.stringify({ ...good, id: "events", status: "running" }));
    await mkdir(eventsFile("events"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    restart();
    expect((await listThreads()).map((t) => t.id).sort()).toEqual(["old", "t1"]);
    expect(await getMeta("old")).toMatchObject({ prepared: false, remembered: [] });
    expect(warn).toHaveBeenCalledTimes(5);
    warn.mockRestore();
  });

  it("keeps the event after a half-written line", async () => {
    await appendEvent("t1", { type: "user", id: "a", text: "one" });
    await appendFile(eventsFile("t1"), '{"seq":2,"type":"us');
    restart();
    await appendEvent("t1", { type: "user", id: "b", text: "two" });
    await appendEvent("t1", { type: "user", id: "c", text: "three" });
    expect((await getEvents("t1")).map((e) => [e.seq, "text" in e && e.text])).toEqual([[1, "one"], [2, "two"], [3, "three"]]);
  });

  it("refuses ids that are paths", async () => {
    expect(await getThread("../t1")).toBeNull();
    expect(() => threadDir("../x")).toThrow();
  });
});

it.each([
  "eyJ", "eyJaaaaaaaaa.", "eyJaaaaaaaaa.b", "a.", "a.b.", "-", "_", "-----BEGIN ", "-----BEGIN A PRIVATE KEY-----", "-----END ", "A ", "sk-", "sk-ant-", "xoxb-", "gho_", "AKIA",
  "a://", "a:", "a://b:c", "://", "@", "token=", "Bearer ", "Bearer", " ", "\n", "\t ", "a ", "a  ",
])("redacts a long row of %j quickly", async (piece) => {
  const text = piece.repeat(Math.ceil(400_000 / piece.length));
  const start = performance.now();
  redactText(text);
  redactText(`Bearer${text}`);
  redactText(`eyJ${text}!`);
  expect(performance.now() - start).toBeLessThan(600);
});

it("redacts JWTs wherever they stand", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl";
  for (const [before, after] of [["", ""], ["x=", ";"], ["www.example.", " ok"], ["id_", ""], ["a-", ".tail"], ['{"t":"', '"}']]) {
    const out = redactText(before + jwt + after);
    expect(out).toContain("JWT_REDACTED");
    expect(out).not.toMatch(/eyJ|c2lnbmF0/);
  }
  expect(redactText("see www.docs.example.com and v1.2.3")).toBe("see www.docs.example.com and v1.2.3");
});

it("redacts a very long word without slowing down", () => {
  const start = Date.now();
  redactText("a".repeat(300_000));
  redactText("a.b-".repeat(75_000));
  expect(Date.now() - start).toBeLessThan(1_000);
  expect(redactText("postgres://app:hunter2@db.example.com/x")).toBe("postgres://app:REDACTED@db.example.com/x");
});
