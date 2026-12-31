import { describe, it, expect } from "vitest";
import { issueFilter, journalCommand, isService } from "./stream";
import type { LogLine } from "./log";

const at = (sec: number, issue: string | null, message = "m"): LogLine => ({
  ts: new Date(Date.UTC(2026, 9, 30, 8, 0, sec)).toISOString(), level: "INFO", unit: "cyrus", message, issue,
});

describe("issueFilter", () => {
  it("keeps lines for the issue and drops other issues", () => {
    const keep = issueFilter("AGT-12");
    expect(keep(at(0, "AGT-12"))).toBe(true);
    expect(keep(at(1, "AGT-13"))).toBe(false);
  });
  it("keeps id-less lines within 2 s after a matching line, not later", () => {
    const keep = issueFilter("AGT-12");
    expect(keep(at(0, null))).toBe(false);
    keep(at(10, "AGT-12"));
    expect(keep(at(11, null))).toBe(true);
    expect(keep(at(12, null))).toBe(true);
    expect(keep(at(15, null))).toBe(false);
  });
  it("another issue's line ends the window", () => {
    const keep = issueFilter("AGT-12");
    keep(at(10, "AGT-12"));
    keep(at(10, "AGT-99"));
    expect(keep(at(11, null))).toBe(false);
  });
});

describe("journalCommand", () => {
  it("builds the follow command for a known service", () => {
    expect(journalCommand("cyrus")).toBe("journalctl -u cyrus -o json -f -n 200 --no-pager");
  });
  it("only accepts services from the registry", () => {
    expect(isService("cyrus")).toBe(true);
    expect(isService("cyrus; rm -rf /")).toBe(false);
    expect(() => journalCommand("sshd")).toThrow();
  });
});
