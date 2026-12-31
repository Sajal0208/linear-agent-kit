import { cached } from "./cache";
import type { PrView } from "./types";

const BOT = process.env.GITHUB_BOT_LOGIN ?? "acme-bot";
const REPOS = (
  process.env.GITHUB_REPOS ??
  "acme-org/acme-backend,acme-org/acme-dashboard,acme-org/acme-admin,acme-org/acme-voicebot"
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const PR_FIELDS = `nodes { number title state url createdAt baseRefName headRefName reviewDecision
  author { login } mergedBy { login } }`;

interface PrNode {
  number: number;
  title: string;
  state: PrView["state"];
  url: string;
  createdAt: string;
  baseRefName: string;
  headRefName: string;
  reviewDecision: string | null;
  author: { login: string } | null;
  mergedBy: { login: string } | null;
}

export function botPrs(): Promise<PrView[]> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) return Promise.reject(new Error("GITHUB_TOKEN not set"));
  return cached("github", 30_000, async () => {
    // Query only; this token has no write scopes and this file sends no mutations.
    const query = `query { ${REPOS.map((full, i) => {
      const [owner, name] = full.split("/");
      return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) {
        pullRequests(first: 30, orderBy: {field: CREATED_AT, direction: DESC}) { ${PR_FIELDS} } }`;
    }).join("\n")} }`;
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`GitHub ${res.status}`);
    const json = await res.json();
    if (json.errors?.length && !json.data) throw new Error(`GitHub: ${json.errors[0].message}`);

    const prs: PrView[] = [];
    REPOS.forEach((full, i) => {
      for (const n of (json.data?.[`r${i}`]?.pullRequests?.nodes ?? []) as PrNode[]) {
        if (n.author?.login !== BOT) continue;
        prs.push({
          repo: full.split("/")[1],
          number: n.number,
          title: n.title,
          state: n.state,
          base: n.baseRefName,
          head: n.headRefName,
          reviewDecision: n.reviewDecision,
          mergedBy: n.mergedBy?.login ?? null,
          mergedByHuman: n.state === "MERGED" && !!n.mergedBy && n.mergedBy.login !== BOT,
          url: n.url,
          createdAt: n.createdAt,
        });
      }
    });
    return prs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
}
