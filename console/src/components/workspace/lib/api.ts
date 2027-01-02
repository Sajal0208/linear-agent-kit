export class ApiError extends Error {
  /** HTTP status, or 0 when the server could not be reached. */
  constructor(
    message: string,
    readonly status: number,
    /** The whole JSON answer, for errors that carry more than a message. */
    readonly data: unknown = null,
  ) {
    super(message);
  }
}

/** Fired on window when the server says that this browser has not been let in. The detail is the ApiError. */
export const LOCKED_EVENT = "agent-console:locked";

export const isLocked = (e: unknown): boolean =>
  e instanceof ApiError && e.status === 401 && (e.data as { code?: unknown } | null)?.code === "locked";

export async function api<T>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      cache: "no-store",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the server.", 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const error = new ApiError(typeof data?.error === "string" ? data.error : `The server answered ${res.status}.`, res.status, data);
    if (isLocked(error)) window.dispatchEvent(new CustomEvent(LOCKED_EVENT, { detail: error }));
    throw error;
  }
  return data as T;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
