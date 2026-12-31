import { buildSnapshot } from "@/lib/snapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(await buildSnapshot(), { headers: { "Cache-Control": "no-store" } });
}
