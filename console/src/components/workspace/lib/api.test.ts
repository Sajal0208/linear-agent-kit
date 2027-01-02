import { expect, it } from "vitest";
import { ApiError, isLocked } from "./api";

it("tells a locked browser from other refusals", () => {
  expect(isLocked(new ApiError("Locked", 401, { code: "locked" }))).toBe(true);
  expect(isLocked(new ApiError("Sign in", 401, { error: "Sign in" }))).toBe(false);
  expect(isLocked(new ApiError("Down", 0))).toBe(false);
  expect(isLocked(null)).toBe(false);
});
