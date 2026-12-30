import { eq, sql } from "drizzle-orm";
import { events, requests } from "@nomad/database";
import { db, guard } from "../../../../lib/server";
export const dynamic = "force-dynamic";

/** The screen saw the answer: time from sending to seeing, measured once per request. */
export async function POST(req: Request) {
  const denied = await guard(req);
  if (denied) return denied;
  const { request_id } = (await req.json().catch(() => ({}))) as { request_id?: string };
  if (!request_id || !/^[0-9a-f-]{36}$/i.test(request_id)) return Response.json({ ok: false }, { status: 400 });
  const [r] = await db().select({ createdAt: requests.createdAt, claimedBy: requests.claimedBy, channel: requests.channel }).from(requests).where(eq(requests.id, request_id));
  if (!r) return Response.json({ ok: false }, { status: 404 });
  const seen = await db().execute(sql`select 1 from events where type = 'request.presented' and payload->>'request_id' = ${request_id} limit 1`);
  if (!seen.rows.length) await db().insert(events).values({ type: "request.presented", actor: "owner", payload: { request_id, ms: Date.now() - r.createdAt.getTime(), brain: r.claimedBy, channel: r.channel } });
  return Response.json({ ok: true });
}
