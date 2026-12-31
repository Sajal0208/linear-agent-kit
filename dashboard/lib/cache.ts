type Entry = { at: number; value: unknown; inflight?: Promise<unknown> };

const g = globalThis as { __dashCache?: Map<string, Entry>; __dashFailures?: Map<string, string> };
const store: Map<string, Entry> = (g.__dashCache ??= new Map());
// key → message of the last failed refresh, cleared by the next success
const failures: Map<string, string> = (g.__dashFailures ??= new Map());
const EVICT_MS = 10 * 60_000;

// Memoise `fn` for `ttlMs`; concurrent callers share one request. On failure, serve the last good
// value (if any) and rethrow only when there is none, so a flaky API never blanks a section;
// staleErrors() says which values are being served stale.
export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.at > 0 && Date.now() - hit.at < ttlMs) return hit.value as T;
  if (hit?.inflight) return hit.inflight as Promise<T>;

  const inflight = fn()
    .then((value) => {
      store.set(key, { at: Date.now(), value });
      failures.delete(key);
      evict();
      return value;
    })
    .catch((err) => {
      if (hit && hit.at > 0) {
        store.set(key, { at: hit.at, value: hit.value });
        failures.set(key, (err as Error).message);
        return hit.value as T;
      }
      store.delete(key);
      throw err;
    });
  store.set(key, { at: hit?.at ?? 0, value: hit?.value, inflight });
  return inflight;
}

export function staleErrors(): string[] {
  return [...failures].map(([key, msg]) => `${key.split(":")[0]} (showing old data): ${msg}`);
}

// Per-query keys (e.g. one per set of Linear issues) would otherwise pile up forever.
function evict() {
  const cutoff = Date.now() - EVICT_MS;
  for (const [key, e] of store) {
    if (!e.inflight && e.at > 0 && e.at < cutoff) {
      store.delete(key);
      failures.delete(key);
    }
  }
}
