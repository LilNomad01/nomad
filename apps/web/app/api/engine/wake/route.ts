import { unstable_cache } from "next/cache";
import { wakeKeyOk } from "@nomad/shared/wake";
import { ringWake } from "../../../../lib/wake";
export const dynamic = "force-dynamic";

/**
 * Wake signal for the Mac engine while it rests. The answer comes from the platform cache, not the database,
 * so the engine can ask every few seconds and the free database still sleeps. New work expires the cache:
 * the next answer carries a new stamp and the engine wakes up.
 */
const stamp = unstable_cache(async () => String(Date.now()), ["nomad-wake"], { tags: ["nomad-wake"] });

export async function GET(req: Request) {
  if (!wakeKeyOk(req.headers.get("x-nomad-wake"))) return new Response("Forbidden", { status: 403 });
  return Response.json({ stamp: await stamp() }, { headers: { "cache-control": "no-store" } });
}

/** Other servers of the NOMAD (the MCP) ring the bell after creating work for the Mac. */
export async function POST(req: Request) {
  if (!wakeKeyOk(req.headers.get("x-nomad-wake"))) return new Response("Forbidden", { status: 403 });
  ringWake();
  return Response.json({ ok: true });
}

