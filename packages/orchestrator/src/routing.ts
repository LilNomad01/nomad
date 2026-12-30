import { eq, isNull, sql } from "drizzle-orm";
import { agents, feedback, tasks, usageRecords, type Db } from "@nomad/database";

export type AgentStats = { agent: string; completed: number; failed: number; rework: number; avgSeconds: number; quality: number | null; costUsd: number; tokens: number };

export async function agentStats(db: Db): Promise<Map<string, AgentStats>> {
  const base = await db.select({
    agent: tasks.assignedAgent,
    completed: sql<number>`count(*) filter (where ${tasks.status}='completed')::int`,
    failed: sql<number>`count(*) filter (where ${tasks.status}='failed')::int`,
    rework: sql<number>`coalesce(sum(greatest(${tasks.attempts}-1,0)),0)::int`,
    avgSeconds: sql<number>`coalesce(avg(extract(epoch from (${tasks.finishedAt}-${tasks.startedAt}))) filter (where ${tasks.status}='completed'),0)::float8`,
  }).from(tasks).groupBy(tasks.assignedAgent);
  const q = await db.select({ agent: feedback.agent, quality: sql<number>`avg(${feedback.score})::float8` }).from(feedback).groupBy(feedback.agent);
  const u = await db.select({ agent: usageRecords.agent, costUsd: sql<number>`sum(${usageRecords.costUsd})::float8`, tokens: sql<number>`sum(${usageRecords.inputTokens}+${usageRecords.outputTokens})::int` }).from(usageRecords).groupBy(usageRecords.agent);
  const out = new Map<string, AgentStats>();
  for (const b of base) if (b.agent) out.set(b.agent, { ...b, agent: b.agent, quality: null, costUsd: 0, tokens: 0 });
  const get = (a: string) => out.get(a) ?? out.set(a, { agent: a, completed: 0, failed: 0, rework: 0, avgSeconds: 0, quality: null, costUsd: 0, tokens: 0 }).get(a)!;
  for (const r of q) get(r.agent).quality = r.quality;
  for (const r of u) Object.assign(get(r.agent), { costUsd: r.costUsd, tokens: r.tokens });
  return out;
}

export type Candidate = { slug: string; mode: string; capabilities: string[]; integrationLevel: string; lastHeartbeatAt: Date | null };

/**
 * Deterministic routing: capabilities are mandatory; availability must be proven;
 * ties are decided by observed success, quality, speed and cost. This is rules over history, not model training.
 */
export async function route(db: Db, required: string[], opts: { available: Set<string>; preferred?: string | null; exclude?: string[]; hasWorkspace?: boolean }) {
  const all = await db.select().from(agents).where(isNull(agents.revokedAt));
  const stats = await agentStats(db);
  const scored = all
    .filter((a) => (a.slug !== "publisher" || opts.preferred === "publisher" || required.includes("publicar")) && !a.paused && !opts.exclude?.includes(a.slug) && opts.available.has(a.slug) && (opts.hasWorkspace !== false || a.mode !== "local_cli") && required.every((c) => a.capabilities.includes(c)))
    .map((a) => {
      const s = stats.get(a.slug);
      const success = ((s?.completed ?? 0) + 1) / ((s?.completed ?? 0) + (s?.failed ?? 0) + 2);
      const quality = (s?.quality ?? 3) / 5;
      const speed = 1 / (1 + (s?.avgSeconds ?? 0) / 600);
      const cost = 1 / (1 + (s?.completed ? s.costUsd / s.completed : 0));
      const preferred = opts.preferred === a.slug ? 0.15 : 0;
      return { slug: a.slug, mode: a.mode, score: success * 0.45 + quality * 0.3 + speed * 0.1 + cost * 0.15 + preferred };
    })
    .sort((x, y) => y.score - x.score || x.slug.localeCompare(y.slug));
  return scored[0] ?? null;
}
export const setAgentTest = (db: Db, slug: string, level: string, note: string) =>
  db.update(agents).set({ integrationLevel: level, lastTestAt: new Date(), evidence: sql`${agents.evidence} || ${JSON.stringify([{ at: new Date().toISOString(), level, note: note.slice(0, 500) }])}::jsonb` }).where(eq(agents.slug, slug));
