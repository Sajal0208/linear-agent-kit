// Pure, so the client bundle can import it too: lines are masked on the server before they
// leave the process and again in the browser before render.

const MASK = "[REDACTED]";

// Key names whose value is a secret: token, accessToken, linearRefreshToken, clientSecret,
// password, api_key, x-api-key … The name must END in the secret word, so `maxTokens` and
// `tokenizer` are left alone.
const KEY = String.raw`\b([\w-]*(?:token|secret|password|passwd|api[_-]?key))`;

const RULES: [RegExp, string][] = [
  [/\b(sk-ant-)[A-Za-z0-9_-]+/g, `$1${MASK}`],
  [/\b(lin_(?:oauth|api)_)[A-Za-z0-9_-]+/g, `$1${MASK}`],
  [/\b(gh[pousr]_)[A-Za-z0-9_]+/g, `$1${MASK}`],
  [/\b(github_pat_)[A-Za-z0-9_]+/g, `$1${MASK}`],
  // quoted value: "k":"v", 'k': 'v', k: 'v' (util.inspect), \"k\":\"v\" (JSON inside a string)
  [new RegExp(String.raw`${KEY}(\\?["']?\s*[:=]\s*)(\\?["'])((?:(?!\3).)*)`, "gi"), `$1$2$3${MASK}`],
  // bare value: k=v, k: v
  [new RegExp(String.raw`${KEY}(\s*[:=]\s*)(?![\\"'\s])[^\s&"',;}]+`, "gi"), `$1$2${MASK}`],
  // CLI flag: --token v
  [/(--[\w-]*(?:token|secret|password|api-key)\s+)[^\s-]\S*/gi, `$1${MASK}`],
  [/(Authorization["']?\s*[:=]\s*["']?Basic\s+)[A-Za-z0-9+/=]+/gi, `$1${MASK}`],
  // scheme://user:password@host
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi, `$1${MASK}@`],
  // RFC 6750 token68 chars, plus [ ] so an already-masked value stays put
  [/(Bearer\s+)[A-Za-z0-9._~+/=[\]-]+/g, `$1${MASK}`],
];

export function redact(text: string): string {
  let out = text;
  for (const [re, replacement] of RULES) out = out.replace(re, replacement);
  return out;
}
