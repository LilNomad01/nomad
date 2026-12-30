import { sql } from "drizzle-orm";
import { db, guard } from "../../../lib/server";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// the stream ends well before the platform's 60 s limit, even with a slow query and the longest wait added
const LIFETIME_MS = 40_000, QUERY_TIMEOUT_MS = 6_000;

/**
 * SSE: tells the client when something changed. Each message carries an id (the state version), so when the
 * browser reconnects it sends Last-Event-ID and a change that happened while it was away is announced at once.
 * Timing samples (perf) are not changes: counting them made every MCP call reload the whole screen.
 * One light query per round (maxima, not counts over whole tables); it closes by itself and the browser reconnects.
 */
export async function GET(req: Request) {
  const denied = await guard(req);
  if (denied) return denied;
  const enc = new TextEncoder();
  let last = req.headers.get("last-event-id") ?? "";
  const stream = new ReadableStream({
    async start(ctrl) {
      const until = Date.now() + LIFETIME_MS;
      const send = (s: string) => { try { ctrl.enqueue(enc.encode(s)); return true; } catch { return false; } };
      send("retry: 1500\n\n");
      let quiet = 0;
      while (!req.signal.aborted && Date.now() < until) {
        const q = db().execute(sql`select concat_ws('|',
          (select max(updated_at) from tasks), (select max(updated_at) from requests), (select max(created_at) from chat_messages),
          (select count(*) from approvals where status='pending'), (select max(created_at) from events where type <> 'perf'),
          (select count(*) from runtime where last_seen_at > now() - interval '90 seconds' or next_check_at > now()), (select max(last_test_at) from agents),
          (select max(coalesce(processed_at, created_at)) from agent_messages), (select max(coalesce(done_at, sent_at, created_at)) from desktop_commands), (select max(updated_at) from spatial_presentations), (select max(updated_at) from computer_sessions)) as v,
          (exists(select 1 from requests where status in ('pending','thinking')) or exists(select 1 from desktop_commands where status in ('pending','sent')) or exists(select 1 from spatial_presentations where status in ('loading','playing')) or exists(select 1 from computer_sessions where status in ('starting','running') and coalesce(last_action_at, created_at) > now() - interval '60 seconds')) as waiting`);
        // a slow database round is skipped, never allowed to push the stream past the platform limit
        const r = await Promise.race([q, new Promise<null>((res) => setTimeout(() => res(null), QUERY_TIMEOUT_MS))]).catch(() => null);
        if (!r) { if (!send(": slow\n\n")) return; continue; }
        const row = r.rows[0] as { v: string; waiting: boolean };
        const v = String(row.v).replace(/\s+/g, "_");
        if (!send(v !== last ? `id: ${v}\nevent: change\ndata: 1\n\n` : `: ping\n\n`)) return;
        quiet = v === last ? quiet + 1 : 0;
        last = v;
        // while an answer is on its way, look every 0.7 s so it shows (and is spoken) as soon as it lands
        const wait = row.waiting ? 700 : quiet > 5 ? 8000 : 3000;
        await new Promise((res) => setTimeout(res, Math.max(0, Math.min(wait, until - Date.now()))));
      }
      try { ctrl.close(); } catch {}
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
}
