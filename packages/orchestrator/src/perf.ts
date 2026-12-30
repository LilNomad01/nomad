import { sql } from "drizzle-orm";
import { events, type Db } from "@nomad/database";

/** Components measured for the latency diagnosis. Each sample is one real operation, in milliseconds. */
export const PERF_COMPONENTS = ["gpt", "memory", "queue", "dispatch", "transcription", "tts", "first_audio", "mcp", "db"] as const;
export type PerfComponent = (typeof PERF_COMPONENTS)[number];

export async function recordPerf(db: Db, component: PerfComponent, ms: number, extra: Record<string, unknown> = {}) {
  if (!Number.isFinite(ms) || ms < 0) return;
  await db.insert(events).values({ type: "perf", actor: "system", payload: { component, ms: Math.round(ms), ...extra } });
}

/** Samples older than 7 days are dropped: the diagnosis looks at recent behaviour only. */
export async function prunePerf(db: Db) {
  await db.execute(sql`delete from events where type = 'perf' and created_at < now() - interval '7 days'`);
}

export type PerfStat = { component: string; n: number; p50: number; p95: number; failures: number };

/** Median and 95th percentile per component over the last 24 h, from perf samples, voice turns and task timings. */
export async function perfStats(db: Db): Promise<PerfStat[]> {
  const r = await db.execute(sql`
    with s as (
      select payload->>'component' as c, (payload->>'ms')::float as ms, coalesce((payload->>'ok')::boolean, true) as ok from events where type = 'perf' and created_at > now() - interval '24 hours'
      union all select 'gpt', extract(epoch from (updated_at - claimed_at)) * 1000, true from requests where status = 'answered' and claimed_at is not null and created_at > now() - interval '24 hours'
      -- the wait before a brain takes the request, kept apart: the cloud GPT now, the Mac before (history, not deleted)
      union all select 'queue', extract(epoch from (claimed_at - created_at)) * 1000, true from requests where claimed_at is not null and claimed_by <> 'nomad-core' and created_at > now() - interval '24 hours'
      union all select 'queue_mac', extract(epoch from (claimed_at - created_at)) * 1000, true from requests where claimed_at is not null and claimed_by = 'nomad-core' and created_at > now() - interval '24 hours'
      -- the cloud path split: NOMAD fires the event, the provider confirms (HTTP), the provider starts the GPT (claim)
      union all select 'event_fire', extract(epoch from (d.created_at - r.created_at)) * 1000, true from requests r join lateral (select created_at, delivered_at from event_deliveries d where d.body like '%' || r.id::text || '%' order by created_at limit 1) d on true where r.created_at > now() - interval '24 hours'
      union all select 'webhook_ack', extract(epoch from (d.delivered_at - d.created_at)) * 1000, true from requests r join lateral (select created_at, delivered_at from event_deliveries d where d.body like '%' || r.id::text || '%' order by created_at limit 1) d on true where d.delivered_at is not null and r.created_at > now() - interval '24 hours'
      union all select 'provider_start', extract(epoch from (r.claimed_at - d.delivered_at)) * 1000, true from requests r join lateral (select delivered_at from event_deliveries d where d.body like '%' || r.id::text || '%' order by created_at limit 1) d on true where d.delivered_at is not null and r.claimed_at is not null and r.claimed_by <> 'nomad-core' and r.created_at > now() - interval '24 hours'
      union all select 'presented', (payload->>'ms')::float, true from events where type = 'request.presented' and created_at > now() - interval '24 hours'
      union all select 'gpt', 0, false from requests where status = 'failed' and created_at > now() - interval '24 hours'
      union all select 'tts', (payload->>'tts_first_byte_ms')::float, true from events where type = 'voice.turn' and created_at > now() - interval '24 hours' and payload->>'tts_first_byte_ms' is not null
      union all select 'first_audio', (payload->>'total_ms')::float, true from events where type = 'voice.turn' and created_at > now() - interval '24 hours' and payload->>'total_ms' is not null
      union all select 'transcription', (payload->>'end_of_speech_ms')::float, true from events where type = 'voice.turn' and created_at > now() - interval '24 hours' and payload->>'end_of_speech_ms' is not null
      union all select 'dispatch', extract(epoch from (coalesce(t.started_at, t.updated_at) - t.created_at)) * 1000, true from tasks t
        where t.created_at > now() - interval '24 hours' and t.status not in ('queued', 'assigned', 'waiting_approval', 'cancelled') and t.assigned_agent is not null
      union all select 'voice_error', 0, false from events where type = 'voice.error' and created_at > now() - interval '24 hours'
      union all select 'reconnect', 0, false from events where type = 'stream.reconnect' and created_at > now() - interval '24 hours'
    )
    select c as component, count(*) filter (where ok)::int as n,
      coalesce(percentile_cont(0.5) within group (order by ms) filter (where ok), 0)::int as p50,
      coalesce(percentile_cont(0.95) within group (order by ms) filter (where ok), 0)::int as p95,
      count(*) filter (where not ok)::int as failures
    from s where ms is not null group by c`);
  return r.rows as PerfStat[];
}

/** Budget per component (ms at p95) above which it is called slow. The worst ratio is the bottleneck. */
/** Who can act on each stage: the NOMAD's own code and infrastructure, or an outside provider. */
export const PERF_OWNER: Record<string, "nomad" | "provider" | "device"> = { gpt: "provider", memory: "nomad", queue: "provider", queue_mac: "nomad", event_fire: "nomad", webhook_ack: "provider", provider_start: "provider", presented: "nomad", dispatch: "provider", transcription: "device", tts: "provider", first_audio: "nomad", mcp: "nomad", db: "nomad" };
export const PERF_BUDGET: Record<string, number> = { event_fire: 300, webhook_ack: 1500, provider_start: 10_000, presented: 2000,  gpt: 6000, memory: 400, queue: 1500, dispatch: 60_000, transcription: 1500, tts: 900, first_audio: 2500, mcp: 1500, db: 300 };
export function bottleneck(stats: PerfStat[]) {
  const ranked = stats.filter((s) => s.n >= 3 && PERF_BUDGET[s.component] && s.component !== "queue_mac" && s.component !== "queue")
    .map((s) => ({ ...s, ratio: s.p95 / PERF_BUDGET[s.component]! })).sort((a, b) => b.ratio - a.ratio);
  const top = ranked[0];
  return top && top.ratio > 1 ? { ...top, owner: PERF_OWNER[top.component] ?? "nomad" } : null;
}

/**
 * The seven separate facts about a cloud coordinator. Each one is read from its own record, so a heartbeat
 * (or a token) never stands in for the brain actually answering.
 */
export type CoordinatorPipeline = {
  slug: string; canCoordinate: boolean;
  authenticated: { ok: boolean; tokens: number; scopeOnToken: boolean };
  mcpAt: string | null; subscribedAt: string | null; subscriptionExpires: string | null; subscriptionError: string | null;
  deliveredAt: string | null; deliveriesPending: number; deliveriesDead: number;
  receivedAt: string | null; answeredAt: string | null; returnedAt: string | null;
  abandoned: number; stale: number;
};
export async function coordinatorPipelines(db: Db, slugs: string[]): Promise<CoordinatorPipeline[]> {
  if (!slugs.length) return [];
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  const out: CoordinatorPipeline[] = [];
  const [common] = (await db.execute(sql`select
      (select count(*)::int from requests where status = 'pending' and created_at < now() - interval '2 minutes' and created_at > now() - interval '6 hours') as abandoned,
      (select count(*)::int from requests where status = 'pending' and created_at <= now() - interval '6 hours') as stale`)).rows as { abandoned: number; stale: number }[];
  for (const slug of slugs) {
    const [r] = (await db.execute(sql`select
      a.scopes ? 'brain:coordinate' as can,
      (select count(*)::int from agent_tokens t where t.agent_id = a.id and t.revoked_at is null and (t.expires_at is null or t.expires_at > now())) as tokens,
      exists (select 1 from agent_tokens t where t.agent_id = a.id and t.revoked_at is null and (t.expires_at is null or t.expires_at > now()) and t.scopes ? 'brain:coordinate') as scope_on_token,
      (select max(created_at) from audit_logs l where l.actor = a.slug and l.action like 'mcp.%' and l.action <> 'mcp.auth') as mcp_at,
      (select max(created_at) from event_subscriptions s where s.agent_slug = a.slug and s.name = 'nomad.request.created' and (s.refresh_before is null or s.refresh_before > now())) as sub_at,
      (select max(refresh_before) from event_subscriptions s where s.agent_slug = a.slug and s.name = 'nomad.request.created') as sub_exp,
      (select last_error from event_subscriptions s where s.agent_slug = a.slug and s.name = 'nomad.request.created' order by updated_at desc limit 1) as sub_err,
      (select max(d.delivered_at) from event_deliveries d join event_subscriptions s on s.id = d.subscription_id where s.agent_slug = a.slug) as delivered_at,
      (select count(*)::int from event_deliveries d join event_subscriptions s on s.id = d.subscription_id where s.agent_slug = a.slug and d.status = 'pending') as pending,
      (select count(*)::int from event_deliveries d join event_subscriptions s on s.id = d.subscription_id where s.agent_slug = a.slug and d.status = 'dead' and d.created_at > now() - interval '24 hours') as dead,
      (select max(claimed_at) from requests q where q.claimed_by = a.slug) as received_at,
      (select max(updated_at) from requests q where q.claimed_by = a.slug and q.status = 'answered') as answered_at,
      (select max(m.created_at) from chat_messages m join requests q on q.correlation_id = m.correlation_id where q.claimed_by = a.slug and m.role = 'nomad') as returned_at
      from agents a where a.slug = ${slug}`)).rows as any[];
    if (!r) continue;
    out.push({ slug, canCoordinate: !!r.can, authenticated: { ok: r.tokens > 0, tokens: r.tokens, scopeOnToken: !!r.scope_on_token },
      mcpAt: iso(r.mcp_at), subscribedAt: iso(r.sub_at), subscriptionExpires: iso(r.sub_exp), subscriptionError: r.sub_err ?? null,
      deliveredAt: iso(r.delivered_at), deliveriesPending: r.pending, deliveriesDead: r.dead,
      receivedAt: iso(r.received_at), answeredAt: iso(r.answered_at), returnedAt: iso(r.returned_at) ?? iso(r.answered_at),
      abandoned: common?.abandoned ?? 0, stale: common?.stale ?? 0 });
  }
  return out;
}

/** Per agent, kept apart: answering the owner, coordinating, delegating and executing are different jobs. */
export type AgentMetrics = {
  agent: string; answered: number; coordinated: number; delegated: number; executed: number; failed: number;
  successRate: number | null; wait: Pctl; exec: Pctl; perceived: Pctl;
};
type Pctl = { n: number; p50: number | null; p95: number | null };
export async function agentMetrics(db: Db): Promise<Map<string, AgentMetrics>> {
  const r = await db.execute(sql`
    with req as (
      select claimed_by as agent, count(*) filter (where status = 'answered')::int as answered, count(*) filter (where correlation_id is not null)::int as coordinated,
        count(*) filter (where status = 'answered' and updated_at > created_at)::int as pn,
        percentile_cont(0.5) within group (order by extract(epoch from (updated_at - created_at)) * 1000) filter (where status = 'answered') as p50,
        percentile_cont(0.95) within group (order by extract(epoch from (updated_at - created_at)) * 1000) filter (where status = 'answered') as p95
      from requests where claimed_by is not null and created_at > now() - interval '30 days' group by claimed_by),
    del as (select created_by as agent, count(*)::int as delegated from tasks where created_at > now() - interval '30 days' group by created_by),
    ex as (
      select assigned_agent as agent, count(*) filter (where status = 'completed')::int as executed, count(*) filter (where status = 'failed')::int as failed,
        count(started_at)::int as wn,
        percentile_cont(0.5) within group (order by extract(epoch from (started_at - created_at)) * 1000) filter (where started_at is not null) as w50,
        percentile_cont(0.95) within group (order by extract(epoch from (started_at - created_at)) * 1000) filter (where started_at is not null) as w95,
        count(*) filter (where finished_at is not null and started_at is not null)::int as en,
        percentile_cont(0.5) within group (order by extract(epoch from (finished_at - started_at)) * 1000) filter (where finished_at is not null and started_at is not null) as e50,
        percentile_cont(0.95) within group (order by extract(epoch from (finished_at - started_at)) * 1000) filter (where finished_at is not null and started_at is not null) as e95
      from tasks where assigned_agent is not null and created_at > now() - interval '30 days' group by assigned_agent)
    select coalesce(req.agent, del.agent, ex.agent) as agent, req.answered, req.coordinated, req.pn, req.p50, req.p95, del.delegated,
      ex.executed, ex.failed, ex.wn, ex.w50, ex.w95, ex.en, ex.e50, ex.e95
    from req full join del on del.agent = req.agent full join ex on ex.agent = coalesce(req.agent, del.agent)`);
  const out = new Map<string, AgentMetrics>();
  const num = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v)));
  for (const x of r.rows as any[]) {
    if (!x.agent) continue;
    const executed = x.executed ?? 0, failed = x.failed ?? 0;
    out.set(x.agent, {
      agent: x.agent, answered: x.answered ?? 0, coordinated: x.coordinated ?? 0, delegated: x.delegated ?? 0, executed, failed,
      successRate: executed + failed ? executed / (executed + failed) : null,
      wait: { n: x.wn ?? 0, p50: num(x.w50), p95: num(x.w95) }, exec: { n: x.en ?? 0, p50: num(x.e50), p95: num(x.e95) },
      perceived: { n: x.pn ?? 0, p50: num(x.p50), p95: num(x.p95) },
    });
  }
  return out;
}

/** What the NOMAD keeps in Neon, from the database itself: sizes and row counts, nothing estimated. */
export async function storageStats(db: Db) {
  const size = await db.execute(sql`select pg_database_size(current_database())::bigint as bytes`);
  const tables = await db.execute(sql`select c.relname as name, pg_total_relation_size(c.oid)::bigint as bytes, greatest(c.reltuples, 0)::bigint as rows
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 2 desc`);
  const cleanable = await db.execute(sql`select
      (select count(*) from events where type = 'perf' and created_at < now() - interval '7 days')::int as perf,
      (select count(*) from event_deliveries where status in ('delivered', 'dead') and created_at < now() - interval '30 days')::int as deliveries,
      (select count(*) from events where type not in ('perf') and created_at < now() - interval '90 days')::int as old_events`);
  return { bytes: Number((size.rows[0] as any).bytes), tables: (tables.rows as any[]).map((t) => ({ name: t.name, bytes: Number(t.bytes), rows: Number(t.rows) })), cleanable: cleanable.rows[0] as { perf: number; deliveries: number; old_events: number }, at: new Date().toISOString() };
}

/** Safe cleanup, only when the owner asks: technical logs only. Memories, conversations, projects, files and audit are never touched. */
export async function cleanupTechnical(db: Db) {
  const a = await db.execute(sql`delete from events where type = 'perf' and created_at < now() - interval '7 days'`);
  const b = await db.execute(sql`delete from event_deliveries where status in ('delivered', 'dead') and created_at < now() - interval '30 days'`);
  const c = await db.execute(sql`delete from queue_polls where at < now() - interval '7 days'`);
  const w = await db.execute(sql`delete from watch_hits where at < now() - interval '7 days'`);
  return { perf: a.rowCount ?? 0, deliveries: b.rowCount ?? 0, polls: (c.rowCount ?? 0) + (w.rowCount ?? 0) };
}

/** The last requests, stage by stage: created → event fired → provider confirmed (HTTP) → GPT claimed → answered → seen on screen. */
export async function requestTimeline(db: Db, limit = 12) {
  const r = await db.execute(sql`
    select r.id, r.created_at, r.origin, r.channel, r.claimed_by, r.status, left(r.content, 60) as content,
      round(extract(epoch from (d.created_at - r.created_at)) * 1000) as event_ms,
      round(extract(epoch from (d.delivered_at - d.created_at)) * 1000) as ack_ms,
      round(extract(epoch from (r.claimed_at - coalesce(d.delivered_at, r.created_at))) * 1000) as start_ms,
      case when r.status = 'answered' then round(extract(epoch from (r.updated_at - r.claimed_at)) * 1000) end as answer_ms,
      (select (e.payload->>'ms')::int from events e where e.type = 'request.presented' and e.payload->>'request_id' = r.id::text limit 1) as seen_ms
    from requests r left join lateral (select created_at, delivered_at from event_deliveries d where d.body like '%' || r.id::text || '%' order by created_at limit 1) d on true
    order by r.created_at desc limit ${limit}`);
  return r.rows as { id: string; created_at: string; origin: string; channel: string; claimed_by: string | null; status: string; content: string; event_ms: number | null; ack_ms: number | null; start_ms: number | null; answer_ms: number | null; seen_ms: number | null }[];
}
