import { beforeEach, expect, it, vi } from "vitest";
import { draftKey, readStored, store } from "./browser";
import { checkAbandoned, enqueue, QUEUE, sendAgain, SENDING, sendQueued, sendTyped, type Sending } from "./queue";

const sent: string[] = [];
let status = "idle";
let answer: () => Promise<Response>;

beforeEach(() => {
  sent.length = 0;
  status = "idle";
  answer = async () => Response.json({ ok: true });
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k),
  });
  vi.stubGlobal("window", new EventTarget());
  const tails = new Map<string, Promise<unknown>>();
  const request = (name: string, a: unknown, b?: unknown) => {
    const run = (b ?? a) as (lock: object | null) => unknown;
    if ((a as { ifAvailable?: boolean }).ifAvailable && tails.has(name)) return Promise.resolve(run(null));
    const mine = (tails.get(name) ?? Promise.resolve()).then(() => run({}));
    const tail = mine.catch(() => {}).then(() => void (tails.get(name) === tail && tails.delete(name)));
    tails.set(name, tail);
    return mine;
  };
  vi.stubGlobal("navigator", { locks: { request } });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/threads") return Response.json({ threads: [{ id: "a", status }] });
    sent.push(JSON.parse(init.body as string).text);
    return answer();
  });
});

const queued = () => readStored(QUEUE + "a", "");
const sending = () => readStored<Sending | null>(SENDING + "a", null);

it("sends once when several tabs try together", async () => {
  enqueue("a", "one");
  enqueue("a", "two");
  await Promise.all([sendQueued("a", "turn end"), sendQueued("a", "turn end"), sendQueued("a", "person"), sendQueued("a", "person")]);
  expect(sent).toEqual(["one\n\ntwo"]);
  expect([queued(), sending()]).toEqual(["", null]);
});

it("holds the message when the turn did not end well, whatever this tab believes", async () => {
  enqueue("a", "one");
  status = "interrupted";
  await sendQueued("a", "turn end");
  expect([sent, queued()]).toEqual([[], "one"]);
  await sendQueued("a", "person");
  expect(sent).toEqual(["one"]);
});

it("never repeats a message by itself when the answer got lost", async () => {
  enqueue("a", "one");
  answer = () => Promise.reject(new Error("offline"));
  await sendQueued("a", "turn end");
  expect(sending()).toMatchObject({ text: "one", unsure: true });
  enqueue("a", "two");
  answer = async () => Response.json({ ok: true });
  await sendQueued("a", "turn end");
  expect(sent).toEqual(["one"]);
  await sendAgain("a");
  expect(sent).toEqual(["one", "one\n\ntwo"]);
});

it("marks what a closed tab left behind as unsure", async () => {
  store(SENDING + "a", { text: "one", at: "2027-01-01T00:00:00Z" });
  await checkAbandoned("a");
  await sendQueued("a", "turn end");
  expect([sending()?.unsure, sent]).toEqual([true, []]);
});

it("keeps a message the server refused: queued when busy, back in the draft otherwise", async () => {
  enqueue("a", "one");
  answer = async () => Response.json({ error: "busy" }, { status: 409 });
  expect(await sendQueued("a", "turn end")).toBeNull();
  expect([queued(), sending()]).toEqual(["one", null]);
  answer = async () => Response.json({ error: "No money left" }, { status: 402 });
  store(draftKey("a"), "typed since");
  expect((await sendQueued("a", "turn end"))?.message).toBe("No money left");
  expect([queued(), readStored(draftKey("a"), "")]).toEqual(["", "one\n\ntyped since"]);
});

it("does not let a queued message overtake the one typed before it", async () => {
  let arrive: (r: Response) => void = () => {};
  answer = () => new Promise((r) => (arrive = r));
  const first = sendTyped("a", "first");
  await vi.waitFor(() => expect(sent).toEqual(["first"]));
  enqueue("a", "second");
  await sendQueued("a", "turn end"); // the server still says idle
  expect(sent).toEqual(["first"]);
  arrive(Response.json({ ok: true }));
  expect(await first).toEqual({ sent: true, error: null });
});
