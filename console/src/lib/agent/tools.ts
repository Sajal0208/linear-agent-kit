import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { openPullRequest, PrClosed, PushRefused, type PrInput } from "./pr";
import { appendEvent, getEvents, getThread } from "./store";
import type { ReviewDraft } from "./types";

export const PrFields = {
  repoId: z.string().min(1).max(64).describe("Id of a repo in this thread"),
  title: z.string().trim().min(1).max(200).refine((t) => !/[\r\n]/.test(t), "one line only"),
  body: z.string().max(20_000).describe("Markdown: what changed, why, and how it was tested"),
  draft: z.boolean().default(false),
};

const FindingInput = z.object({
  severity: z.enum(["high", "medium", "low"]),
  path: z.string().min(1).max(500).refine((p) => !p.startsWith("/") && !p.split("/").includes(".."), "must be a path inside the repo"),
  line: z.number().int().positive().nullable().describe("Line in the new version of the file, or null for a note on the whole file"),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(5_000).describe("What goes wrong, when, and how to fix it"),
});
export const ReviewFields = {
  summary: z.string().trim().min(1).max(5_000),
  findings: z.array(FindingInput).max(50).describe("Real problems only, worst first. Empty when there are none"),
};

const text = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: t }], isError });
const failed = (e: unknown) => text(e instanceof Error ? e.message : String(e), true);

/** All reviews saved on a thread, oldest first. `seq` is the number of the event that holds the draft. */
export async function savedReviews(threadId: string): Promise<(ReviewDraft & { seq: number })[]> {
  return (await getEvents(threadId)).flatMap((e) => (e.type === "review" ? [{ ...e.draft, seq: e.seq }] : []));
}

/** The two tools, apart from the server so they can be tested. */
export function githubToolList(threadId: string, open: (input: PrInput, person: null) => Promise<{ did: string }> = openPullRequest) {
  return [
    tool(
      "create_pull_request",
      "Push this thread's changes in one repo and open a pull request. Uncommitted changes are included. If one is already open, its code, title and description are updated, except text a person edited on GitHub. A person must approve every call.",
      PrFields,
      async (args) => {
        try {
          return text((await open({ ...z.object(PrFields).parse(args), threadId }, null)).did);
        } catch (e) {
          if (e instanceof PushRefused && e.code === "workflows") return text(`${e.message} You cannot allow this. Ask the person to open the pull request from the panel.`, true);
          if (e instanceof PrClosed) return text(`${e.message} Call this tool again to open a new one.`, true);
          return failed(e);
        }
      },
      { annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true } },
    ),
    tool(
      "submit_review",
      "Save the finished review for the person to read. Nothing is posted to GitHub: the person picks what to post.",
      ReviewFields,
      async (args) => {
        try {
          const review = z.object(ReviewFields).parse(args);
          if ((await getThread(threadId))?.kind !== "review") return text("This thread is not a pull request review.", true);
          if ((await savedReviews(threadId)).some((r) => r.postedUrl)) return text("This review is already posted. Start a new review instead.", true);
          await appendEvent(threadId, { type: "review", draft: { ...review, postedUrl: null } });
          return text(`Saved ${review.findings.length} findings.`);
        } catch (e) {
          return failed(e);
        }
      },
      { annotations: { readOnlyHint: true, openWorldHint: false } },
    ),
  ];
}

/** In-process MCP server "github". There is no merge tool, on purpose. */
export function githubTools(threadId: string): McpSdkServerConfigWithInstance {
  return {
    ...createSdkMcpServer({ name: "github", version: "1.0.0", tools: githubToolList(threadId), alwaysLoad: true }),
    // Claude Code asks us before every pull request, even in modes that skip approvals.
    tools: [{ name: "create_pull_request", permission_policy: "always_ask" }],
  };
}
