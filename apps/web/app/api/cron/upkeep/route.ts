import { timingSafeEqual } from "node:crypto";
import { cloudUpkeep } from "@nomad/orchestrator";
import { db } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/** Daily backstop (Vercel cron) for the cloud upkeep that otherwise rides on normal traffic. Needs CRON_SECRET. */
export async function GET(req: Request) {
  const want = process.env.CRON_SECRET ?? "";
  const got = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!want || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) return new Response("Forbidden", { status: 403 });
  return Response.json({ ok: true, upkeep: await cloudUpkeep(db(), { force: true }) });
}
