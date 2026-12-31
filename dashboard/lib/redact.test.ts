import { describe, expect, it } from "vitest";
import { redact } from "./redact";

const PREFIX =
  "2026-10-30T10:00:00.000Z [INFO ] [ClaudeRunner] {session=1a2b3c4d, issue=ACM-12, repo=acme-backend}";

describe("redact", () => {
  it("masks an Anthropic key", () => {
    expect(redact(`${PREFIX} using key sk-ant-api03-AbC_dEf-123456789xyz`)).toBe(
      `${PREFIX} using key sk-ant-[REDACTED]`,
    );
  });

  it.each([
    ["lin_oauth_0123456789abcdef0123456789abcdef", "lin_oauth_[REDACTED]"],
    ["lin_api_Zx9Yw8Vu7Ts6Rq5Po4Nm3Lk2Ji1Hg0Fe", "lin_api_[REDACTED]"],
    ["ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789", "ghp_[REDACTED]"],
    ["gho_aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789", "gho_[REDACTED]"],
    ["github_pat_11ABCDEFG0_abcdefghijklmnopqrstuvwxyz", "github_pat_[REDACTED]"],
  ])("masks %s", (secret, masked) => {
    expect(redact(`${PREFIX} auth with ${secret} ok`)).toBe(`${PREFIX} auth with ${masked} ok`);
  });

  it("masks the value after token= and keeps the rest of the query", () => {
    expect(redact("GET /callback?token=abc123.def&state=xyz")).toBe(
      "GET /callback?token=[REDACTED]&state=xyz",
    );
  });

  it("masks a JSON token field", () => {
    expect(redact(`[event:x] {"token":"abc123","repo":"r"}`)).toBe(
      `[event:x] {"token":"[REDACTED]","repo":"r"}`,
    );
  });

  it("masks a Bearer credential", () => {
    expect(redact("Authorization: Bearer eyJhbGciOi.abc.def")).toBe(
      "Authorization: Bearer [REDACTED]",
    );
  });

  it("keeps punctuation after a Bearer credential", () => {
    expect(redact("failed (Authorization: Bearer abc.def-ghi), retrying")).toBe(
      "failed (Authorization: Bearer [REDACTED]), retrying",
    );
  });

  // Shapes Cyrus can print when a config object is passed to logger.error (util.inspect),
  // or when JSON uses camelCase keys.
  it.each([
    ["  linearRefreshToken: 'r3fr3shSECRET',", "  linearRefreshToken: '[REDACTED]',"],
    ["  ngrokAuthToken: 'x',", "  ngrokAuthToken: '[REDACTED]',"],
    [`{"accessToken":"S1","refreshToken":"S2"}`, `{"accessToken":"[REDACTED]","refreshToken":"[REDACTED]"}`],
    [`{"api_key":"S3","clientSecret":"S6"}`, `{"api_key":"[REDACTED]","clientSecret":"[REDACTED]"}`],
    [`{\\"token\\":\\"S5\\"}`, `{\\"token\\":\\"[REDACTED]\\"}`],
    ["x-api-key: S4 next", "x-api-key: [REDACTED] next"],
    ["password=hunter2&u=1", "password=[REDACTED]&u=1"],
    ["Authorization: Basic dXNlcjpwYXNz", "Authorization: Basic [REDACTED]"],
    ["db postgres://user:PW@host:5432/db", "db postgres://user:[REDACTED]@host:5432/db"],
    ["cloudflared --token eyJabc.def run", "cloudflared --token [REDACTED] run"],
  ])("masks key-shaped secret %s", (input, output) => {
    expect(redact(input)).toBe(output);
  });

  it("does not mask ordinary words that contain 'token'", () => {
    const line = "Used 1234 tokens; tokenizer ok; maxTokens: 4096";
    expect(redact(line)).toBe(line);
  });

  it("masks every secret on one line", () => {
    const out = redact("a=sk-ant-api03-xxxxxxxxxxxx b=ghp_yyyyyyyyyyyyyyyyyyyy");
    expect(out).toBe("a=sk-ant-[REDACTED] b=ghp_[REDACTED]");
  });

  it("leaves ordinary log lines unchanged", () => {
    const line = `${PREFIX} Created worktree at /home/ubuntu/.cyrus/worktrees/ACM-12 (tokens used: 1234)`;
    expect(redact(line)).toBe(line);
  });

  it("is idempotent", () => {
    const once = redact("key sk-ant-api03-abcdefghijkl token=zzz");
    expect(redact(once)).toBe(once);
  });
});
