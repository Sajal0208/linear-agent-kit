import { issueInOrg } from "./linear";
import { ORGS } from "./registry";

const cache = new Map<string, string | null>();

/**
 * The company whose Linear workspace holds this issue, limited to what the caller may see:
 * only `scopeOrg` when hosted, any org in Mac mode (scopeOrg null). Null = not visible.
 */
export async function issueOrg(scopeOrg: string | null, identifier: string): Promise<string | null> {
  const candidates = scopeOrg ? [scopeOrg] : ORGS.map((o) => o.id);
  for (const org of candidates) {
    const key = `${org}/${identifier}`;
    if (!cache.has(key)) cache.set(key, (await issueInOrg(org, identifier).catch(() => null)) ? org : null);
    if (cache.get(key)) return org;
  }
  return null;
}
