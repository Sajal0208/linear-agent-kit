"use client";

import { useEffect, useState } from "react";

export type Registry = {
  orgs: { id: string; label: string }[];
  repos: { id: string; org: string; owner: string; name: string; base: string; service: string }[];
  /** Logged-in company, or null on the Mac (sees every company). */
  me: string | null;
  canMerge: boolean;
};

let shared: Promise<Registry | null> | null = null;

export function useRegistry(): Registry | null {
  const [reg, setReg] = useState<Registry | null>(null);
  useEffect(() => {
    shared ??= fetch("/api/registry").then((r) => (r.ok ? r.json() : null)).catch(() => null);
    shared.then(setReg);
  }, []);
  return reg;
}
