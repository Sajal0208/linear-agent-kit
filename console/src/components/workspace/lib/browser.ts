"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

const CHANGED = "agent-console:storage";

function subscribeStorage(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Saves a value under `key`. Null removes it. */
export function store(key: string, value: unknown) {
  try {
    if (value === null || value === "") localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be full or turned off. The app still works, it only forgets.
  }
  window.dispatchEvent(new Event(CHANGED));
}

export function readStored<T>(key: string, fallback: T): T {
  return parse(read(key), fallback);
}

function parse<T>(raw: string | null, fallback: T): T {
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** State kept in localStorage and shared by every component that uses the same key. `fallback` must be a constant. */
export function useStored<T>(key: string, fallback: T): [T, (value: T) => void] {
  const raw = useSyncExternalStore(subscribeStorage, () => read(key), () => null);
  const value = useMemo(() => parse(raw, fallback), [raw, fallback]);
  const set = useCallback((v: T) => store(key, v), [key]);
  return [value, set];
}

const NOTHING = "{}";

/** Every saved value whose key starts with `prefix`, by the rest of the key. */
export function useStoredGroup<T>(prefix: string): Record<string, T> {
  const raw = useSyncExternalStore(
    subscribeStorage,
    () => {
      try {
        const keys = Object.keys(localStorage).filter((k) => k.startsWith(prefix)).sort();
        return JSON.stringify(Object.fromEntries(keys.map((k) => [k.slice(prefix.length), readStored(k, null)])));
      } catch {
        return NOTHING;
      }
    },
    () => NOTHING,
  );
  return useMemo(() => JSON.parse(raw), [raw]);
}

function subscribeVisible(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}
export const useVisible = () => useSyncExternalStore(subscribeVisible, () => !document.hidden, () => true);

export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", onChange);
      return () => m.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

/** Enter and Escape also pick or drop a word in Japanese, Chinese and Korean input. That must not send or close. */
export const isComposing = (e: React.KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229;

const never = () => () => {};
export const useIsMac = () => useSyncExternalStore(never, () => /Mac|iPhone|iPad/.test(navigator.platform), () => true);

export const draftKey = (threadId: string) => `agent-console:draft:${threadId}`;
