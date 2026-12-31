/** Fixed-window counter per key. In memory: one process, resets on restart. */
export function makeLimiter(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; until: number }>();
  return {
    /** True when the key is over the limit. */
    blocked(key: string, now = Date.now()): boolean {
      const h = hits.get(key);
      return !!h && h.until > now && h.n >= max;
    },
    fail(key: string, now = Date.now()): void {
      const h = hits.get(key);
      if (!h || h.until <= now) hits.set(key, { n: 1, until: now + windowMs });
      else h.n++;
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
    },
    reset(key: string): void {
      hits.delete(key);
    },
  };
}
