import { cached } from "./cache";

export interface LinearIssue {
  url: string;
  state: string;
}

// Personal API key (read-only scope); Linear expects it raw, without "Bearer".
export function linearIssues(identifiers: string[]): Promise<Map<string, LinearIssue>> {
  const key = process.env.LINEAR_API_KEY;
  if (!key) return Promise.reject(new Error("LINEAR_API_KEY not set"));
  const ids = [...new Set(identifiers)].sort();
  if (ids.length === 0) return Promise.resolve(new Map());
  return cached(`linear:${ids.join(",")}`, 30_000, async () => {
    // Linear's `issue(id:)` accepts the identifier (ACM-12) as well as the UUID.
    const query = `query { ${ids
      .map((id, i) => `i${i}: issue(id: ${JSON.stringify(id)}) { identifier url state { name } }`)
      .join("\n")} }`;
    const res = await fetch("https://api.linear.app/graphql", {
      method: "POST",
      headers: { Authorization: key, "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Linear ${res.status}`);
    const json = await res.json();
    const map = new Map<string, LinearIssue>();
    ids.forEach((id, i) => {
      const n = json.data?.[`i${i}`];
      if (n) map.set(id, { url: n.url, state: n.state?.name ?? "" });
    });
    return map;
  });
}
