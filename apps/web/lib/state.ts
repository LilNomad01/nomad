import "server-only";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { spatialPresentations, eventSubscriptions, obsidianSync, agentProjects, agentTokens, agents, approvals, artifacts, auditLogs, chatMessages, events, projects, requests, runtime, schedules, tasks, usageRecords , settings, agentSessions } from "@nomad/database";
import { GRANTABLE, wakeTimeline, watcherStats, watchStats, watchEnabled, requestTimeline, agentMetrics, storageStats, listOwnerChannels, agentStats, bottleneck, coordinatorPipelines, perfStats, proactiveFeed, recordPerf, routineConfig, activeComputers } from "@nomad/orchestrator";
import { getLimits, usageToday } from "@nomad/security";
import { agentState, findCadence } from "./agent-state";
import { loadGithubToken, obsidianConfigured } from "@nomad/memory";
import { db, memory } from "./server";

export const ENGINE_FRESH_MS = 90_000;

export async function snapshot(memoryQuery = "") {
  const d = db();
  const now = Date.now();
  // the database's own round trip, measured on a trivial query (at most once a minute)
  const g = globalThis as { nomadDbProbeAt?: number };
  if (now - (g.nomadDbProbeAt ?? 0) > 60_000) { g.nomadDbProbeAt = now; const t0 = performance.now(); await d.execute(sql`select 1`); void recordPerf(d, "db", performance.now() - t0).catch(() => null); }
  // everything that does not depend on another read starts now, together (one wave instead of eight in a row)
  const extras = Promise.all([
    d.select({ key: settings.key, value: settings.value, updatedAt: settings.updatedAt }).from(settings).where(inArray(settings.key, ["github_ops", "secret:github_ops_token", "brain", "upkeep", "approvals", "grants"])),
    cached("perf", 30_000, () => perfStats(d)).catch(() => []),
    listOwnerChannels(d).catch(() => []), cached("metrics", 30_000, () => agentMetrics(d)).catch(() => new Map()), cached("storage", 300_000, () => storageStats(d)).catch(() => null),
    cached("timeline", 10_000, () => requestTimeline(d)).catch(() => []),
    d.select().from(agentSessions).orderBy(desc(agentSessions.lastSeenAt)).limit(40).catch(() => []),
    cached("museTimeline", 3_000, () => wakeTimeline(d)).catch(() => []),
    cached("museWatch", 5_000, () => watcherStats(d)).catch(() => null),
    cached("museRoute", 5_000, () => watchStats(d, "meta-muse")).catch(() => null), cached("watchOn", 10_000, () => watchEnabled(d)).catch(() => true),
    cached("githubToken", 60_000, () => loadGithubToken(d)).catch(() => null),
    cached("outbox", 10_000, () => d.execute(sql`select
        count(*) filter (where delivered_at is null)::int as waiting,
        count(*) filter (where delivered_at is not null and confirmed_at is null)::int as handed,
        count(*) filter (where confirmed_at is not null)::int as confirmed,
        count(*) filter (where provider_message_id is not null)::int as "withId",
        (select count(*) from audit_logs where action in ('delivery.repeated', 'owner_msg.duplicate_suppressed') and created_at > now() - interval '24 hours')::int as repeats
      from chat_messages where role = 'nomad' and channel <> 'app' and created_at > now() - interval '24 hours'`).then((r) => r.rows[0])).catch(() => null),
    // the 3D presentation, light (the devices fetch scene and script only when the revision changes)
    d.select({ id: spatialPresentations.id, title: spatialPresentations.title, revision: spatialPresentations.revision, step: spatialPresentations.step, status: spatialPresentations.status,
      control: spatialPresentations.control, leader: spatialPresentations.leader, viewRev: spatialPresentations.viewRev, asks: spatialPresentations.asks, updatedAt: spatialPresentations.updatedAt }).from(spatialPresentations).orderBy(desc(spatialPresentations.createdAt)).limit(1).then((r) => r[0] ?? null).catch(() => null),
    // virtual computers that are on: one indexed read; the screen itself never comes through here
    activeComputers(d).catch(() => []),
  ] as const);
  const v = await versions(d);
  const later = laterReads(d, memoryQuery, v);
  const [[engine], stats, taskRows, agentRows, tokens, links, audit, [today], calls] = await Promise.all([
    d.select().from(runtime).where(eq(runtime.id, "local")),
    cached("agentStats", 30_000, () => agentStats(d)),
    same("tasks", v.tasks, () => onlyChanged("tasks",
      () => d.select({ id: tasks.id, v: sql<string>`${tasks}.xmin::text` }).from(tasks).orderBy(desc(tasks.createdAt)).limit(120),
      (ids) => d.select().from(tasks).where(inArray(tasks.id, ids)))),
    d.select().from(agents).orderBy(agents.name),
    d.select({
      agentId: agentTokens.agentId,
      active: sql<number>`count(*) filter (where ${agentTokens.revokedAt} is null and (${agentTokens.expiresAt} is null or ${agentTokens.expiresAt} > now()))::int`,
      last: sql<string | null>`max(${agentTokens.lastUsedAt})`,
    }).from(agentTokens).groupBy(agentTokens.agentId),
    d.select().from(agentProjects),
    same("audit", v.audit, () => onlyChanged("audit",
      () => d.select({ id: auditLogs.id, v: sql<string>`${auditLogs}.xmin::text` }).from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(150),
      (ids) => d.select().from(auditLogs).where(inArray(auditLogs.id, ids)))),
    d.select({ runs: sql<number>`count(*)::int`, tokens: sql<number>`coalesce(sum(${usageRecords.inputTokens}+${usageRecords.outputTokens}),0)::int` })
      .from(usageRecords).where(sql`${usageRecords.createdAt} >= date_trunc('day', now())`),
    // each agent's own MCP calls over 36 h: a steady rhythm means a routine (Muse every hour), not a disconnection
    // json_agg: the driver returns arrays of timestamps as plain text, JSON always comes back as a real list
    cached("calls", 30_000, () => d.execute(sql`select actor, json_agg(created_at order by created_at) as at from audit_logs where action like 'mcp.%' and created_at > now() - interval '36 hours' group by actor`))
      .then((r) => new Map((r.rows as { actor: string; at: unknown }[]).map((x) => [x.actor, (Array.isArray(x.at) ? x.at : typeof x.at === "string" ? JSON.parse(x.at) : []).map((t: string) => new Date(t))])))
      .catch(() => new Map<string, Date[]>()),
  ]);
  const seen = !!engine && now - engine.lastSeenAt.getTime() < ENGINE_FRESH_MS;
  const resting = !!engine?.nextCheckAt && now < engine.nextCheckAt.getTime() + ENGINE_FRESH_MS;
  const engineOnline = seen || resting;
  const localWindowMs = resting ? engine!.nextCheckAt!.getTime() - engine!.lastSeenAt.getTime() + 7 * 60_000 : undefined;

  const [settingRows, perf, channels, metrics, storage, timeline, sessions, museTimeline, museWatch, museRoute, watchOn, , outbox, presentation, computers] = await extras;
  // GitHub executors are ready when both the repository and the sealed token were saved
  const githubReady = settingRows.filter((x) => x.key === "github_ops" || x.key === "secret:github_ops_token").length === 2;
  const routineReady = !!(await routineConfig(d).catch(() => null));
  const ref = (t: (typeof taskRows)[number] | undefined) => (t ? { id: t.id, objective: t.objective, error: t.error, at: t.updatedAt } : null);
  const agentsOut = agentRows.filter((a) => !(a.slug === "claude-api" && a.revokedAt)).map((a) => {
    const t = tokens.find((x) => x.agentId === a.id);
    const mine = taskRows.filter((x) => x.assignedAgent === a.slug);
    const lastMcpAt = t?.last ? new Date(t.last) : null;
    const finished = mine.find((x) => x.finishedAt);
    return {
      ...a, lastMcpAt, activeTokens: t?.active ?? 0, stats: stats.get(a.slug) ?? null,
      projectIds: links.filter((l) => l.agentId === a.id).map((l) => l.projectId),
      cadence: a.mode === "local_cli" ? null : findCadence(calls.get(a.slug) ?? []),
      ...agentState({ ...a, githubReady, routineReady, lastMcpAt, activeTokens: t?.active ?? 0, engineOnline, localWindowMs, cadence: a.mode === "local_cli" ? null : findCadence(calls.get(a.slug) ?? []),
        running: mine.filter((x) => x.status === "running").length, waiting: mine.filter((x) => x.status === "waiting_approval").length,
        blocked: mine.filter((x) => x.status === "blocked").length, lastFailed: finished?.status === "failed",
        blockedTask: ref(mine.find((x) => x.status === "blocked")), failedTask: finished?.status === "failed" ? ref(finished) : null,
        lastCompletedAt: mine.find((x) => x.status === "completed")?.finishedAt ?? null }),
    };
  });

  const [chat, requestRows, eventRows, pending, decided, projectRows, memories, scheduleRows, files, subs, [vault], proactive, limits, usage, counters] = await later;
  const liveSubs = subs.filter((s) => !s.refreshBefore || s.refreshBefore.getTime() > now);
  // the identities that could coordinate from the cloud: the ChatGPT connector (used by the dot) and the dedicated dots identity
  const cloudCandidates = agentRows.filter((a) => !a.revokedAt && (a.slug === "chatgpt" || a.slug === "openai-dots" || a.scopes.includes("brain:coordinate"))).map((a) => a.slug);
  const localBrain = (settingRows.find((x) => x.key === "brain")?.value as { local?: boolean } | undefined)?.local === true;
  const upkeep = settingRows.find((x) => x.key === "upkeep") ?? null;
  const relaySelf = (settingRows.find((x) => x.key === "approvals")?.value as { relay_self?: boolean } | undefined)?.relay_self === true;
  const grants = (settingRows.find((x) => x.key === "grants")?.value ?? {}) as Record<string, { until: string; at: string }>;
  // the one read that needs the agent list; cached, so usually free
  const coordinators = await cached("pipelines", 15_000, () => coordinatorPipelines(d, cloudCandidates)).catch(() => []);
  const cloudBrain = liveSubs.find((s) => s.name === "nomad.request.created" && s.failures < 3) ?? null;

  return {
    now: new Date(now),
    engine: { online: engineOnline, resting: resting && !seen, nextCheckAt: engine?.nextCheckAt ?? null, lastSeenAt: engine?.lastSeenAt ?? null, brain: engine?.brain ?? "", brainOk: engineOnline && !!engine?.brainOk, brainDetail: engine?.brainDetail ?? "", workspaces: engine?.workspaces ?? [],
      // a cloud coordinator (dot) subscribed to new requests: answers without the Mac
      cloudBrain: cloudBrain ? { agent: cloudBrain.agent, lastDeliveryAt: cloudBrain.lastDeliveryAt, lastError: cloudBrain.lastError } : null, subscriptions: liveSubs, coordinators,
      control: engine?.control ?? null, localBrain, upkeep: upkeep ? { ...(upkeep.value as object), updatedAt: upkeep.updatedAt } : null },
    perf: { stats: perf, bottleneck: bottleneck(perf), timeline },
    storage,
    metrics: Object.fromEntries(metrics),
    channels,
    // which deployment answered: an open screen reloads itself after a publish (never in the middle of a call)
    build: process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "local",
    sessions, museTimeline, museWatch, museRoute, watchOn, relaySelf, grants, grantable: GRANTABLE, outbox, presentation, computers,
    voice: { elevenlabs: !!process.env.ELEVENLABS_API_KEY },
    obsidian: { configured: obsidianConfigured(), repo: process.env.OBSIDIAN_REPO ?? null, notes: vault?.notes ?? 0, lastOkAt: vault?.lastOkAt ?? null, lastRunAt: vault?.lastRunAt ?? null, lastError: vault?.lastError ?? null },
    chat: [...chat].reverse(), // a copy: the kept rows are shared between answers
    requests: requestRows,
    tasks: taskRows,
    events: eventRows,
    approvals: pending.map(({ a, ...rest }) => ({ ...a, ...rest })),
    decided,
    agents: agentsOut,
    projects: projectRows,
    memories,
    schedules: scheduleRows,
    files,
    audit,
    today: today!,
    proactive,
    limits, usage: { ...usage, ...counters },
    config: {
      mcpUrl: process.env.NOMAD_PUBLIC_URL ? `${process.env.NOMAD_PUBLIC_URL.replace(/\/$/, "")}/mcp` : null,
      dailyRuns: Number(process.env.NOMAD_DAILY_RUNS) || 80,
    },
  };
}

const memo = new Map<string, { at: number; value: Promise<unknown> }>();
/** Per-instance cache for slow-changing aggregates: a failed read is not kept. */
function cached<T>(key: string, ms: number, fn: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value as Promise<T>;
  const value = fn().catch((e) => { memo.delete(key); throw e; });
  memo.set(key, { at: Date.now(), value });
  return value;
}

/**
 * The database bills every byte that leaves it, and this read used to pull ~1 MB each time, even with nothing new.
 * One tiny query now says what changed. xmin is the row version Postgres itself keeps, so no write can be missed,
 * not even one that forgets updated_at. events and audit_logs are never edited: count and newest date are enough.
 */
async function versions(d: ReturnType<typeof db>) {
  const rows = (t: string) => sql.raw(`(select count(*) || ':' || coalesce(sum(xmin::text::bigint), 0) from ${t})`);
  const r = await d.execute(sql`select ${rows("tasks")} as tasks, ${rows("chat_messages")} || '/' || ${rows("requests")} as chat, ${rows("requests")} as requests,
    ${rows("memories")} as memories, ${rows("artifacts")} as files, ${rows("agent_messages")} as proactive,
    (select count(*) || ':' || coalesce(max(created_at)::text, '') from events where type <> 'perf') as events,
    (select count(*) || ':' || coalesce(max(created_at)::text, '') from audit_logs) as audit`);
  return r.rows[0] as Record<"tasks" | "chat" | "requests" | "memories" | "files" | "proactive" | "events" | "audit", string>;
}
const last = new Map<string, { version: string; value: unknown }>();
/** Per-instance: the previous answer again while the version is the same. */
async function same<T>(key: string, version: string, fn: () => Promise<T>): Promise<T> {
  const hit = last.get(key);
  if (hit?.version === version) return hit.value as T;
  const value = await fn();
  last.set(key, { version, value });
  return value;
}
const shelf = new Map<string, Map<string, { v: string; row: unknown }>>();
/** Asks for the ids and versions of the list, then for the full rows only of what is new or different. */
async function onlyChanged<T extends { id: string }>(key: string, heads: () => PromiseLike<{ id: string; v: string }[]>, load: (ids: string[]) => PromiseLike<T[]>): Promise<T[]> {
  const list = await heads(), old = shelf.get(key);
  const missing = list.filter((h) => old?.get(h.id)?.v !== h.v).map((h) => h.id);
  const got = new Map((missing.length ? await load(missing) : []).map((x) => [x.id, x]));
  const now = new Map<string, { v: string; row: T }>();
  for (const h of list) { const row = got.get(h.id) ?? (missing.includes(h.id) ? undefined : (old!.get(h.id)!.row as T)); if (row) now.set(h.id, { v: h.v, row }); }
  shelf.set(key, now);
  return [...now.values()].map((x) => x.row);
}

/** The reads that only depend on the database (chat, requests, approvals...), started together with the rest. */
function laterReads(d: ReturnType<typeof db>, memoryQuery: string, v: Awaited<ReturnType<typeof versions>>) {
  return Promise.all([
    // the files you sent with a message come along (ids only), so the conversation can show them
    same("chat", v.chat, () => onlyChanged("chat",
      () => d.select({ id: chatMessages.id, v: sql<string>`concat(${chatMessages}.xmin, '/', ${requests}.xmin)` }).from(chatMessages).leftJoin(requests, eq(requests.id, chatMessages.requestId)).orderBy(desc(chatMessages.createdAt)).limit(80),
      (ids) => d.select({ m: chatMessages, attachments: requests.attachments }).from(chatMessages).leftJoin(requests, eq(requests.id, chatMessages.requestId)).where(inArray(chatMessages.id, ids))
        .then((rows) => rows.map((r) => ({ ...r.m, attachments: r.m.role === "user" ? r.attachments ?? [] : [] }))))),
    same("requests", v.requests, () => d.select().from(requests).orderBy(desc(requests.createdAt)).limit(30)),
    same("events", v.events, () => onlyChanged("events",
      () => d.select({ id: events.id, v: sql<string>`${events}.xmin::text` }).from(events).where(sql`${events.type} <> 'perf'`).orderBy(desc(events.createdAt)).limit(200),
      (ids) => d.select().from(events).where(inArray(events.id, ids)))),
    d.select({ a: approvals, context: tasks.context, expected: tasks.expectedOutput, agent: tasks.assignedAgent, objective: tasks.objective, permissions: tasks.permissions, workspace: tasks.workspace })
      .from(approvals).leftJoin(tasks, eq(tasks.id, approvals.taskId)).where(eq(approvals.status, "pending")).orderBy(desc(approvals.createdAt)),
    d.select().from(approvals).where(inArray(approvals.status, ["approved", "rejected", "expired"])).orderBy(desc(approvals.createdAt)).limit(15),
    d.select().from(projects).orderBy(projects.name),
    memoryQuery.trim() ? memory().search("owner", memoryQuery, { limit: 25 }) : same("memories", v.memories, () => memory().list("owner", { limit: 80 })),
    d.select().from(schedules).orderBy(desc(schedules.createdAt)),
    same("files", v.files, () => d.select({ id: artifacts.id, name: artifacts.name, mime: artifacts.mime, createdBy: artifacts.createdBy, size: artifacts.size, projectId: artifacts.projectId, taskId: artifacts.taskId, createdAt: artifacts.createdAt })
      .from(artifacts).orderBy(desc(artifacts.createdAt)).limit(60)),
    d.select({ agent: eventSubscriptions.agentSlug, name: eventSubscriptions.name, failures: eventSubscriptions.failures, lastDeliveryAt: eventSubscriptions.lastDeliveryAt, lastError: eventSubscriptions.lastError, refreshBefore: eventSubscriptions.refreshBefore }).from(eventSubscriptions),
    d.select().from(obsidianSync).where(eq(obsidianSync.id, "vault")),
    same("proactive", v.proactive, () => proactiveFeed(d, 150)),
    getLimits(d),
    usageToday(d),
    // what is NOT a model run, counted apart so it never looks like spending: MCP calls, heartbeats, failures
    d.execute(sql`select
      count(*) filter (where action like 'mcp.%' and action <> 'mcp.agent_heartbeat')::int as mcp,
      count(*) filter (where action = 'mcp.agent_heartbeat')::int as heartbeats,
      (select count(*)::int from tasks where status = 'failed' and updated_at >= (date_trunc('day', now() at time zone ${process.env.NOMAD_TIMEZONE || "America/Sao_Paulo"}) at time zone ${process.env.NOMAD_TIMEZONE || "America/Sao_Paulo"})) as failures
      from audit_logs where created_at >= (date_trunc('day', now() at time zone ${process.env.NOMAD_TIMEZONE || "America/Sao_Paulo"}) at time zone ${process.env.NOMAD_TIMEZONE || "America/Sao_Paulo"})`).then((r) => r.rows[0] as { mcp: number; heartbeats: number; failures: number }),
  ]);
}
