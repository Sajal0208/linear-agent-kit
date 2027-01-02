import { MODELS } from "@/lib/agent/types";
import type { Options } from "../composer";

/** What a new thread starts with until you choose otherwise. Your last choices are kept under the key. */
export const DEFAULTS: Options & { repoIds: string[] } = { model: MODELS[0].id, effort: "medium", mode: "ask", dbTarget: null, repoIds: [] };
export const DEFAULTS_KEY = "agent-console:new-thread";
