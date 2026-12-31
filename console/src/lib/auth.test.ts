import { describe, expect, it } from "vitest";
import { loginOrgs, signSession, verifySession } from "./auth";
import { hashPassword, verifyPassword } from "./password";

const SECRET = "test-secret-at-least-32-characters-long";
const DAY = 24 * 60 * 60 * 1000;

describe("passwords", () => {
  it("verifies the password it hashed", async () => {
    const stored = await hashPassword("correct horse");
    expect(stored).toMatch(/^[0-9a-f]{32}\.[0-9a-f]{64}$/);
    expect(await verifyPassword("correct horse", stored)).toBe(true);
  });

  it("rejects a wrong password", async () => {
    expect(await verifyPassword("wrong", await hashPassword("correct horse"))).toBe(false);
  });

  it("rejects a malformed stored value", async () => {
    expect(await verifyPassword("x", "")).toBe(false);
    expect(await verifyPassword("x", "nodot")).toBe(false);
    expect(await verifyPassword("x", "zz.zz")).toBe(false);
  });
});

describe("sessions", () => {
  it("round-trips the org", async () => {
    const token = await signSession("globex", SECRET, 1_000, DAY);
    expect(await verifySession(token, SECRET, 2_000)).toBe("globex");
  });

  it("rejects an expired token", async () => {
    const token = await signSession("acme", SECRET, 0, DAY);
    expect(await verifySession(token, SECRET, DAY + 1)).toBeNull();
  });

  it("rejects a token whose org was swapped", async () => {
    const token = await signSession("globex", SECRET, 0, DAY);
    expect(await verifySession(token.replace(/^globex/, "acme"), SECRET, 1)).toBeNull();
  });

  it("rejects a token with a changed signature", async () => {
    const token = await signSession("globex", SECRET, 0, DAY);
    const last = token.at(-1) === "0" ? "1" : "0";
    expect(await verifySession(token.slice(0, -1) + last, SECRET, 1)).toBeNull();
  });

  it("rejects a token signed with another secret", async () => {
    const token = await signSession("globex", "another-secret-also-32-characters-long", 0, DAY);
    expect(await verifySession(token, SECRET, 1)).toBeNull();
  });

  it("rejects junk", async () => {
    for (const t of ["", "a", "a.b", "a.b.c.d", "globex.notanumber.00"]) {
      expect(await verifySession(t, SECRET, 1)).toBeNull();
    }
  });
});

describe("loginOrgs", () => {
  it("reads CONSOLE_PASS_<ORG> into lower-case org ids", () => {
    const orgs = loginOrgs({ CONSOLE_PASS_ACME: "a.b", CONSOLE_PASS_GLOBEX: "c.d", OTHER: "x" });
    expect([...orgs.entries()]).toEqual([
      ["acme", "a.b"],
      ["globex", "c.d"],
    ]);
  });

  it("skips empty values", () => {
    expect(loginOrgs({ CONSOLE_PASS_ACME: "" }).size).toBe(0);
  });
});
