import { describe, expect, it } from "vitest";
import { makeLimiter } from "./rate-limit";

describe("makeLimiter", () => {
  it("blocks after max failures inside the window, then lets go", () => {
    const l = makeLimiter(2, 1000);
    expect(l.blocked("ip", 0)).toBe(false);
    l.fail("ip", 0);
    l.fail("ip", 10);
    expect(l.blocked("ip", 20)).toBe(true);
    expect(l.blocked("other", 20)).toBe(false);
    expect(l.blocked("ip", 1001)).toBe(false);
  });
  it("reset clears a key", () => {
    const l = makeLimiter(1, 1000);
    l.fail("ip", 0);
    l.reset("ip");
    expect(l.blocked("ip", 1)).toBe(false);
  });
});
