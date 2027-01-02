import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { GET as unlock } from "@/app/api/workspace/unlock/route";
import { middleware } from "@/middleware";
import { accessKey, keyCookie } from "./access";
import { AgentError, failure, guard } from "./guard";

const req = (method: string, headers: Record<string, string>) => new Request("http://localhost:3000/api/threads", { method, headers: { cookie: `a=b; ${keyCookie().split(";")[0]}`, ...headers } });
const post = (h: Record<string, string> = {}) =>
  req("POST", { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", ...h });

describe("guard", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(path.join(tmpdir(), "agent-guard-"));
    vi.stubEnv("AGENT_HOME", home);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });

  it("is locked without the key, also when every other header is right", async () => {
    for (const cookie of ["", "agent_console_key=", `agent_console_key=${"0".repeat(64)}`, "agent_console_key=%"]) {
      for (const no of [guard(req("GET", { host: "localhost:3000", cookie })), guard(post({ cookie }))]) {
        expect(no?.status).toBe(401);
        expect(await no?.json()).toMatchObject({ code: "locked" });
      }
    }
    expect(statSync(path.join(home, "access-key")).mode & 0o777).toBe(0o600);
  });

  it("makes the key on the very first request, which has no cookie, so the start script can open the link", () => {
    expect(guard(new Request("http://localhost:3000/api/workspace", { headers: { host: "localhost:3000" } }))?.status).toBe(401);
    expect(statSync(path.join(home, "access-key")).size).toBe(64);
  });

  it("lets a browser in once through the private link", async () => {
    const ask = (key: string, host = "127.0.0.1:3000") => unlock(new Request(`http://${host}/api/workspace/unlock?key=${key}`, { headers: { host } }));
    const ok = await ask(accessKey());
    expect([ok.status, ok.headers.get("location")]).toEqual([303, "/"]);
    const cookie = ok.headers.get("set-cookie")!;
    expect(cookie).toMatch(/; HttpOnly; SameSite=Strict$/);
    expect(guard(req("GET", { host: "localhost:3000", cookie: cookie.split(";")[0] }))).toBeNull();
    expect((await ask("wrong")).headers.get("set-cookie")).toBeNull();
    expect((await ask(accessKey(), "evil.example")).status).toBe(403);
    vi.stubEnv("CONSOLE_HOSTED", "1");
    expect((await ask(accessKey())).status).toBe(404);
  });

  it("sends only the private link to the unlock route, and never in hosted mode", async () => {
    const to = async (url: string) => (await middleware(new NextRequest(`http://127.0.0.1:3000${url}`))).headers.get("x-middleware-rewrite")?.replace(/^http:\/\/[^/]+/, "") ?? null;
    expect(await to("/?key=abc")).toBe("/api/workspace/unlock?key=abc");
    expect(await to("/")).toBeNull();
    expect(await to("/runs?key=abc")).toBeNull();
    vi.stubEnv("CONSOLE_HOSTED", "1");
    expect(await to("/?key=abc")).toBeNull();
  });

  it("lets this app's own requests through", () => {
    expect(guard(req("GET", { host: "localhost:3000" }))).toBeNull();
    expect(guard(req("GET", { host: "127.0.0.1:3000", "sec-fetch-site": "same-origin" }))).toBeNull();
    expect(guard(post())).toBeNull();
    expect(guard(post({ "content-type": "application/json; charset=utf-8" }))).toBeNull();
  });

  it("answers 404 in hosted mode", () => {
    vi.stubEnv("CONSOLE_HOSTED", "1");
    expect(guard(req("GET", { host: "localhost:3000" }))?.status).toBe(404);
  });

  it.each(["evil.example", "localhost.evil.example", "127.0.0.1.evil.example:3000", "192.168.1.4:3000", ""])("refuses host %j", (host) => {
    expect(guard(req("GET", { host }))?.status).toBe(403);
  });

  it("refuses other origins, also other local ports", () => {
    expect(guard(post({ origin: "https://evil.example" }))?.status).toBe(403);
    expect(guard(post({ origin: "http://localhost:4000" }))?.status).toBe(403);
    expect(guard(post({ origin: "null" }))?.status).toBe(403);
    expect(guard(req("GET", { host: "localhost:3000", "sec-fetch-site": "cross-site" }))?.status).toBe(403);
    expect(guard(req("GET", { host: "localhost:3000", "sec-fetch-site": "same-site" }))?.status).toBe(403);
  });

  it("needs an origin and JSON for writes", () => {
    expect(guard(req("POST", { host: "localhost:3000", "content-type": "application/json" }))?.status).toBe(403);
    expect(guard(post({ "content-type": "text/plain" }))?.status).toBe(415);
  });

  it("hides unexpected errors", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await failure(new AgentError("busy", 409)).json()).toEqual({ error: "busy" });
    expect(JSON.stringify(await failure(new Error("/secret/path")).json())).not.toContain("secret");
    log.mockRestore();
  });
});
