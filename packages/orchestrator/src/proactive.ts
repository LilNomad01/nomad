import { createHash } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { agentMessages, agents, type Db } from "@nomad/database";
import { NomadError, redact } from "@nomad/shared";
import { emit } from "./tasks";
import { publish } from "./webhooks";

/**
 * Proactive analyses: what an agent sends the coordinator on its own (a routine finding, a suggestion, an alert).
 * They live in agent_messages, so nothing old is lost; read_at stays the recipient's mailbox mark and never hides history.
 * Guards: the same text from the same sender within 24 h is one message; each sender has an hourly cap;
 * the coordinator's replies are never reviewed again, so two agents cannot ping-pong.
 */
export const COORDINATORS = ["nomad-core", "chatgpt", "openai-dots"];
export const PROACTIVE_KINDS = ["analysis", "suggestion", "opportunity", "problem", "result", "message"] as const;
export type ProactiveKind = (typeof PROACTIVE_KINDS)[number];
export const PROACTIVE_STATUS = ["received", "analyzing", "analyzed", "accepted", "deferred", "declined", "converted", "done"] as const;
export type ProactiveStatus = (typeof PROACTIVE_STATUS)[number];
export const DECISIONS = ["analyzed", "accepted", "deferred", "declined", "converted", "done"] as const;
export const STATUS_LABEL: Record<string, string> = {
  received: "Recebido", analyzing: "Em análise", analyzed: "Analisado", accepted: "Aceito", deferred: "Adiado", declined: "Recusado", converted: "Convertido em tarefa", done: "Concluído",
};
const HOURLY_CAP = Number(process.env.NOMAD_AGENT_MSGS_PER_HOUR) || 30;

const normal = (t: string) => t.toLowerCase().replace(/\d{1,2}:\d{2}(:\d{2})?/g, "").replace(/\d{4}-\d{2}-\d{2}/g, "").replace(/\s+/g, " ").trim();
export const dedupeKey = (from: string, to: string, body: string) => createHash("sha256").update(`${from}|${to}|${normal(body)}`).digest("hex").slice(0, 40);
/** A message from another agent to the coordinator is something to review; everything else is plain mail. */
export const needsReview = (from: string, to: string) => COORDINATORS.includes(to) && !COORDINATORS.includes(from) && from !== to;

/**
 * A routine check-in with nothing new ("heartbeat ok, sem novidades") needs no brain: it is recorded as analyzed by a
 * rule, at once, even with every brain offline, and nobody is notified. Anything with a finding, a risk or a
 * suggestion goes to the GPT as usual. The rule is deliberately narrow; when in doubt the GPT decides.
 */
export const ROUTINE_RULE = "nomad-regras";
export function isRoutine(body: string, kind: string, priority: string) {
  if (kind !== "analysis" || priority === "high") return false;
  const t = body.toLowerCase();
  const nothing = /(sem|nenhuma?) (novidades?|tarefas? pendentes?|mensagens? (novas|não lidas)|mudanças?|memórias?\/eventos novos)|nada (de )?novo|nada mudou|heartbeat ok/.test(t);
  const finding = /(ângulo novo|novo ângulo|sugir|sugest|recomend|propon|proposta|oportunidade|problema|erro|falh|urgente|risco|atenção|alerta|bloquead|precisa|deveria|vale )/.test(t);
  return nothing && !finding;
}

export async function sendAgentMessage(db: Db, m: { from: string; to: string; body: string; taskId?: string | null; kind?: ProactiveKind; priority?: "low" | "normal" | "high"; projectId?: string | null }) {
  const body = redact(m.body);
  const key = dedupeKey(m.from, m.to, body);
  const [same] = await db.select({ id: agentMessages.id }).from(agentMessages)
    .where(and(eq(agentMessages.dedupeKey, key), gt(agentMessages.createdAt, new Date(Date.now() - 86_400_000)))).limit(1);
  if (same) return { id: same.id, duplicate: true };
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(agentMessages)
    .where(and(eq(agentMessages.fromAgent, m.from), gt(agentMessages.createdAt, new Date(Date.now() - 3_600_000)))) as [{ n: number }];
  if (n >= HOURLY_CAP) throw new NomadError("rate_limited", `Limite de ${HOURLY_CAP} mensagens por hora para este agente. Junte as informações numa mensagem só.`);
  const review = needsReview(m.from, m.to);
  const kind = m.kind && m.kind !== "message" ? m.kind : review ? "analysis" : "message";
  const routine = review && isRoutine(body, kind, m.priority ?? "normal");
  const [row] = await db.insert(agentMessages).values({ fromAgent: m.from, toAgent: m.to, body, taskId: m.taskId ?? null, kind, priority: m.priority ?? "normal",
    projectId: m.projectId ?? null, status: routine ? "analyzed" : review ? "received" : "", dedupeKey: key,
    ...(routine ? { processedBy: ROUTINE_RULE, processedAt: new Date() } : {}) }).returning();
  await emit(db, "agent.message", m.from, m.projectId ? { id: null as unknown as string, projectId: m.projectId } : null,
    { message_id: row!.id, to: m.to, kind, priority: row!.priority, review: review && !routine, routine });
  // the cloud coordinator (a dot) hears about it without polling; the text is read through a tool, never in the event
  if (review && !routine) await publish(db, "nomad.proactive.received", { message_id: row!.id, from: m.from, kind, priority: row!.priority, urgency: urgencyOf(kind, row!.priority, m.body) });
  return { id: row!.id, duplicate: false };
}

const BLOCKER = /\b(bloque|travad|parad[oa]|sem acesso|n[ãa]o (consigo|consegue|tenho acesso)|aus[eê]ncia|ausentes?|faltando|falh|erro|quebr|fora do ar|expirad|vencid|negad|401|403|500)/i;
/**
 * How fast the coordinator should look at an agent's message. Problems, blockers and high priority: now.
 * Opportunities and suggestions: as soon as they arrive. Ordinary reports: in a batch. Heartbeats never get here.
 */
export function urgencyOf(kind: string, priority: string, body: string): "immediate" | "soon" | "batch" {
  if (priority === "high" || kind === "problem" || BLOCKER.test(body)) return "immediate";
  if (kind === "opportunity" || kind === "suggestion") return "soon";
  return "batch";
}

/** When the (optional) Mac coordinator should review: at once for urgent items, within a minute for opportunities, otherwise in batches. */
export async function proactiveDue(db: Db, now = Date.now()) {
  const rows = await db.select({ kind: agentMessages.kind, priority: agentMessages.priority, body: agentMessages.body, createdAt: agentMessages.createdAt })
    .from(agentMessages).where(eq(agentMessages.status, "received")).limit(100);
  if (!rows.length) return { due: false, count: 0, reason: "" };
  const u = rows.map((r) => ({ ...r, urgency: urgencyOf(r.kind, r.priority, r.body) }));
  if (u.some((r) => r.urgency === "immediate")) return { due: true, count: rows.length, reason: "urgente" };
  if (u.some((r) => r.urgency === "soon" && now - r.createdAt.getTime() > 60_000)) return { due: true, count: rows.length, reason: "oportunidade" };
  const oldest = Math.min(...u.map((r) => r.createdAt.getTime()));
  if (rows.length >= Number(process.env.NOMAD_TRIAGE_BATCH || 5) || now - oldest > Number(process.env.NOMAD_TRIAGE_WAIT_MIN || 30) * 60_000) return { due: true, count: rows.length, reason: "lote" };
  return { due: false, count: rows.length, reason: "" };
}

/** Takes up to `limit` analyses waiting for the coordinator, oldest first, so two coordinators never review the same one. */
export async function claimProactive(db: Db, who: string, limit = 12) {
  return db.transaction(async (tx) => {
    const ids = (await tx.execute(sql`select id from agent_messages where status = 'received' order by (priority = 'high') desc, created_at limit ${limit} for update skip locked`)).rows.map((r) => (r as { id: string }).id);
    if (!ids.length) return [];
    return tx.update(agentMessages).set({ status: "analyzing", processedBy: who, processedAt: new Date() }).where(inArray(agentMessages.id, ids)).returning();
  });
}
/** Analyses stuck "in analysis" (the reviewer died) go back to the queue after 15 minutes. */
export async function releaseStaleProactive(db: Db) {
  await db.execute(sql`update agent_messages set status = 'received', processed_by = null, processed_at = null where status = 'analyzing' and processed_at < now() - interval '15 minutes'`);
}

export async function pendingProactiveSummary(db: Db) {
  const [r] = await db.execute(sql`select count(*)::int as n, min(created_at) as oldest, bool_or(priority = 'high') as high from agent_messages where status = 'received'`).then((x) => x.rows as { n: number; oldest: string | null; high: boolean | null }[]);
  return { count: r?.n ?? 0, oldest: r?.oldest ? new Date(r.oldest) : null, high: !!r?.high };
}

/** Records the coordinator's decision. The reply goes back to the sender as a coordinator_reply, which is never reviewed again. */
export async function decideProactive(db: Db, who: string, d: { id: string; decision: (typeof DECISIONS)[number]; reply: string; taskId?: string | null; notifySender?: boolean }) {
  const [m] = await db.select().from(agentMessages).where(eq(agentMessages.id, d.id));
  if (!m || !m.status) throw new NomadError("not_found", "Análise não encontrada.");
  if (!["received", "analyzing", "deferred"].includes(m.status) && !(m.status === d.decision)) throw new NomadError("conflict", `Esta análise já foi decidida (${STATUS_LABEL[m.status] ?? m.status}).`);
  if (m.status === "analyzing" && m.processedBy && m.processedBy !== who && m.processedAt && Date.now() - m.processedAt.getTime() < 15 * 60_000)
    throw new NomadError("conflict", `${m.processedBy} está analisando esta mensagem.`);
  if (d.decision === "converted" && !d.taskId) throw new NomadError("invalid", "Convertido em tarefa precisa do task_id.");
  const reply = redact(d.reply).slice(0, 2000);
  const [row] = await db.update(agentMessages).set({ status: d.decision, coordinatorReply: reply, processedBy: who, processedAt: new Date(), generatedTaskId: d.taskId ?? null })
    .where(eq(agentMessages.id, d.id)).returning();
  if (d.notifySender !== false && reply) {
    await db.insert(agentMessages).values({ fromAgent: "nomad-core", toAgent: m.fromAgent, body: reply, kind: "coordinator_reply", taskId: d.taskId ?? null, projectId: m.projectId, dedupeKey: dedupeKey("nomad-core", m.fromAgent, `${d.id}:${reply}`) });
  }
  await emit(db, "agent.decision", who, m.projectId ? { id: d.taskId ?? (null as unknown as string), projectId: m.projectId } : null,
    { message_id: d.id, from: m.fromAgent, decision: d.decision, task_id: d.taskId ?? null });
  return row!;
}

/** History for the app: everything agents sent the coordinator and the coordinator answered, newest first. Reading never hides it. */
export async function proactiveFeed(db: Db, limit = 150) {
  return db.select().from(agentMessages).where(sql`${agentMessages.status} <> '' or ${agentMessages.kind} = 'coordinator_reply' or ${agentMessages.fromAgent} <> ${agentMessages.toAgent}`)
    .orderBy(desc(agentMessages.createdAt)).limit(limit);
}

export async function agentsCovering(db: Db, required: string[]) {
  const rows = await db.select({ slug: agents.slug, capabilities: agents.capabilities, paused: agents.paused, revokedAt: agents.revokedAt }).from(agents).orderBy(asc(agents.slug));
  return rows.filter((a) => (a.slug !== "publisher" || required.includes("publicar")) && !a.revokedAt && !a.paused && required.every((c) => a.capabilities.includes(c))).map((a) => a.slug);
}
