import { eq, sql } from "drizzle-orm";
import { events, requests } from "@nomad/database";
import { db, guard, limiter, user } from "../../../../lib/server";
export const dynamic = "force-dynamic";

const ms = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 600_000 ? Math.round(v) : null);

/**
 * One measured call turn. The browser reports what only it can see (end of speech, sending, the reply showing up,
 * first audio byte, playback); the server adds the request's own times from the database (waiting for the brain,
 * the brain thinking). Nothing is estimated: a missing value stays empty.
 */
export async function POST(req: Request) {
  const denied = await guard(req);
  if (denied) return denied;
  const me = await user();
  try { limiter.check(`voice-metrics:${me?.id}`); } catch { return Response.json({ error: "Muitas medições." }, { status: 429 }); }
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const id = String(b.request_id ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id)) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const [r] = await db().select().from(requests).where(eq(requests.id, id));
  if (!r) return Response.json({ error: "Pedido não encontrado." }, { status: 404 });
  const payload = {
    request_id: id, provider: b.provider === "system" ? "system" : b.provider === "none" ? "none" : "elevenlabs", streamed: !!b.streamed, brain: r.claimedBy,
    end_of_speech_ms: ms(b.end_of_speech_ms), send_ms: ms(b.send_ms),
    queue_ms: r.claimedAt ? r.claimedAt.getTime() - r.createdAt.getTime() : null,
    brain_ms: r.claimedAt && r.status === "answered" ? r.updatedAt.getTime() - r.claimedAt.getTime() : null,
    reply_seen_ms: ms(b.reply_seen_ms), tts_first_byte_ms: ms(b.tts_first_byte_ms), play_ms: ms(b.play_ms), total_ms: ms(b.total_ms),
  };
  // one measurement per turn, even if the browser reports twice
  const dup = await db().execute(sql`select 1 from events where type = 'voice.turn' and payload->>'request_id' = ${id} limit 1`);
  if (dup.rows.length) return Response.json({ ok: true, duplicate: true });
  await db().insert(events).values({ type: "voice.turn", actor: "owner", payload });
  return Response.json({ ok: true });
}
