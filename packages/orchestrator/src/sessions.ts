import { sql } from "drizzle-orm";
import { agentSessions, type Db } from "@nomad/database";

export const MUSE_AGENT = "meta-muse";

/** The session behind each call: one OAuth family or static token, with the environment the agent declared for it. */
const seen = new Map<string, number>();
export async function touchSession(db: Db, agentSlug: string, sessionKey: string, client: string) {
  const k = `${agentSlug}:${sessionKey}`;
  if (Date.now() - (seen.get(k) ?? 0) < 60_000) return;
  seen.set(k, Date.now());
  await db.insert(agentSessions).values({ agentSlug, sessionKey, client }).onConflictDoUpdate({ target: [agentSessions.agentSlug, agentSessions.sessionKey],
    set: { lastSeenAt: new Date(), calls: sql`${agentSessions.calls} + 1`, client } });
}
export const ENVIRONMENTS = ["app", "whatsapp", "autonomous", "mail", "other"] as const;
export async function declareEnvironment(db: Db, agentSlug: string, sessionKey: string, env: (typeof ENVIRONMENTS)[number], capabilities: Record<string, unknown>) {
  await db.insert(agentSessions).values({ agentSlug, sessionKey, environment: env, capabilities, declaredAt: new Date() })
    .onConflictDoUpdate({ target: [agentSessions.agentSlug, agentSessions.sessionKey], set: { environment: env, capabilities, declaredAt: new Date(), lastSeenAt: new Date() } });
}

/**
 * The last tasks of an agent, stage by stage, from the database: assigned → claim_task → submit_result.
 * "Received" is the first list_tasks that showed it to the Muse (seen_at); the claim is the proof it took it.
 */
export async function wakeTimeline(db: Db, agent = MUSE_AGENT, limit = 6) {
  const r = await db.execute(sql`
    select t.id, t.objective, t.status, t.created_at, t.seen_at, t.started_at, t.finished_at, t.attempts, left(coalesce(t.result, t.error, ''), 400) as outcome, left(coalesce(t.evidence, ''), 300) as evidence,
      (select min(e.created_at) from events e where e.task_id = t.id and e.type in ('task.created', 'task.assigned', 'task.approved')) as assigned_at,
      (select min(h.at) from watch_hits h where h.agent_slug = ${agent} and h.pending and h.at >= t.created_at and h.at <= coalesce(t.started_at, now())) as watch_positive_at,
      t.execution_started_at
    from tasks t where t.assigned_agent = ${agent} order by t.created_at desc limit ${limit}`);
  return r.rows as any[];
}

/**
 * A watcher (a routine of the agent that reads its queue on a timer), measured only from real reads:
 * nothing here is "active" because of a declaration, only because list_tasks / claim_task calls keep coming.
 */
export async function watcherStats(db: Db, agent = MUSE_AGENT) {
  const polls = await db.execute(sql`
    with p as (select at, session_key, tool, found, at - lag(at) over (order by at) as gap from queue_polls where agent_slug = ${agent} and at > now() - interval '24 hours')
    select count(*)::int as polls, max(at) as last_at, count(distinct session_key)::int as sessions,
      (percentile_cont(.5) within group (order by extract(epoch from gap)) filter (where gap > interval '2 seconds'))::float as median_gap_s,
      (min(extract(epoch from gap)) filter (where gap > interval '2 seconds'))::float as min_gap_s
    from p`);
  const q = await db.execute(sql`
    select
      (select count(*) from tasks where assigned_agent = ${agent} and status in ('queued','assigned'))::int as pending,
      (select json_build_object('id', id, 'objective', left(objective, 120), 'started_at', started_at, 'lease_expires_at', lease_expires_at)
         from tasks where assigned_agent = ${agent} and status = 'running' order by started_at desc limit 1) as running,
      (select avg(extract(epoch from (seen_at - created_at)))::float from (select seen_at, created_at from tasks where assigned_agent = ${agent} and seen_at is not null order by created_at desc limit 10) x) as avg_receipt_s,
      (select avg(extract(epoch from (started_at - created_at)))::float from (select started_at, created_at from tasks where assigned_agent = ${agent} and started_at is not null order by created_at desc limit 10) x) as avg_claim_s,
      (select json_build_object('id', id, 'status', status, 'at', finished_at, 'text', left(coalesce(result, error, ''), 200), 'evidence', left(coalesce(evidence, ''), 200))
         from tasks where assigned_agent = ${agent} and finished_at is not null order by finished_at desc limit 1) as last_result`);
  const p = polls.rows[0] as { polls: number; last_at: string | null; sessions: number; median_gap_s: number | null; min_gap_s: number | null };
  const t = q.rows[0] as { pending: number; running: any; avg_receipt_s: number | null; avg_claim_s: number | null; last_result: any };
  const interval = p.median_gap_s;
  const since = p.last_at ? (Date.now() - new Date(p.last_at).getTime()) / 1000 : null;
  // active = at least 3 reads in 24 h and the last one inside 3 intervals (never on a single call)
  const active = !!(interval && since !== null && p.polls >= 3 && since < Math.max(interval * 3, 90));
  return { polls24h: p.polls, lastPollAt: p.last_at, sessions: p.sessions, intervalS: interval, minIntervalS: p.min_gap_s, active, ...t };
}
