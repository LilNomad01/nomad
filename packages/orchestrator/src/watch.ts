import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { watchHits, type Db } from "@nomad/database";

/**
 * GET /api/watch/<agent>: a yes/no for a lightweight watcher that has no secrets.
 * It says only whether an executable task exists for that agent: no id, no count, no content.
 * Residual risk (accepted by the owner): anyone who knows the URL can learn when the agent has work.
 * The owner can turn the route off in Settings (settings key "watch" { enabled: false }).
 */
export const WATCHABLE = ["meta-muse"] as const;
const PER_ORIGIN = 12, GLOBAL = 240; // per minute

const cache = new Map<string, { at: number; pending: boolean }>();
export async function watchPending(db: Db, agent: string): Promise<boolean> {
  const hit = cache.get(agent);
  if (hit && Date.now() - hit.at < 2_000) return hit.pending; // 2 s: shared by bursts, invisible at a 15 s interval
  // exactly what claim_task could take now: assigned, available, deadline open, dependencies done, agent not paused
  const r = await db.execute(sql`
    select exists (
      select 1 from tasks t join agents a on a.slug = t.assigned_agent
      where t.assigned_agent = ${agent} and t.status = 'assigned' and t.available_at <= now()
        and (t.deadline is null or t.deadline > now()) and not a.paused and a.revoked_at is null
        and t.required_capabilities <@ a.capabilities
        and not exists (select 1 from jsonb_array_elements_text(t.dependencies) d
                        where not exists (select 1 from tasks p where p.id = d::uuid and p.status = 'completed'))
    ) as pending`);
  const pending = !!(r.rows[0] as { pending: boolean }).pending;
  cache.set(agent, { at: Date.now(), pending });
  return pending;
}

export async function watchEnabled(db: Db) {
  const r = await db.execute(sql`select value from settings where key = 'watch'`);
  const v = r.rows[0] as { value?: { enabled?: boolean } } | undefined;
  return v?.value?.enabled !== false;
}

/** Distributed rate limit (the count lives in Neon, so every serverless instance sees the same numbers). */
export async function watchRequest(db: Db, agent: string, ip: string) {
  const origin = createHash("sha256").update(`watch:${ip}`).digest("hex").slice(0, 16); // never the raw address
  const r = await db.execute(sql`select
      (select count(*) from watch_hits where origin = ${origin} and at > now() - interval '60 seconds')::int as mine,
      (select count(*) from watch_hits where at > now() - interval '60 seconds')::int as total`);
  const { mine, total } = r.rows[0] as { mine: number; total: number };
  if (mine >= PER_ORIGIN || total >= GLOBAL) return { status: 429 as const, retryAfter: 60 };
  const pending = await watchPending(db, agent);
  await db.insert(watchHits).values({ agentSlug: agent, origin, pending });
  return { status: 200 as const, pending };
}

/** For the panel: is a watcher really calling, at what interval, and when it last saw work. */
export async function watchStats(db: Db, agent: string) {
  const r = await db.execute(sql`
    with h as (select at, pending, at - lag(at) over (order by at) as gap from watch_hits where agent_slug = ${agent} and at > now() - interval '24 hours')
    select count(*)::int as hits, max(at) as last_at, max(at) filter (where pending) as last_positive_at,
      (percentile_cont(.5) within group (order by extract(epoch from gap)) filter (where gap > interval '1 second'))::float as interval_s
    from h`);
  const s = r.rows[0] as { hits: number; last_at: string | null; last_positive_at: string | null; interval_s: number | null };
  const since = s.last_at ? (Date.now() - new Date(s.last_at).getTime()) / 1000 : null;
  return { ...s, active: !!(s.interval_s && since !== null && s.hits >= 3 && since < Math.max(s.interval_s * 3, 60)) };
}
