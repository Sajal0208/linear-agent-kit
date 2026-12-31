import { NextResponse } from "next/server";
import { z } from "zod";
import { listBotPrs, mergePr } from "@/lib/gh";
import { isHosted } from "@/lib/auth";
import { repoById } from "@/lib/registry";

const Body = z.object({ repoId: z.string(), number: z.number().int().positive() });

export async function POST(req: Request) {
  // The hosted console never merges; merging stays on the Mac with the owner's gh logins.
  if (isHosted()) return NextResponse.json({ ok: false, output: "merging is turned off here" }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, output: "bad request" }, { status: 400 });
  const { repoId, number } = parsed.data;
  const repo = repoById(repoId);
  if (!repo) return NextResponse.json({ ok: false, output: `unknown repo ${repoId}` }, { status: 400 });
  // Only merge PRs the console lists: open, by the bot, with the Cyrus marker.
  const prs = await listBotPrs();
  if (!prs.some((p) => p.repoId === repoId && p.number === number)) {
    return NextResponse.json({ ok: false, output: `${repoId}#${number} is not an open Cyrus PR` }, { status: 404 });
  }
  const result = await mergePr(repo, number);
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
