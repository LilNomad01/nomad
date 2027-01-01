import { and, eq, isNull, sql } from "drizzle-orm";
import { agents, tasks, type Db } from "@nomad/database";
import { emit, assignTask, recoverStale } from "./tasks";
import { route } from "./routing";
import { tickSchedules } from "./schedules";
import { releaseStaleProactive } from "./proactive";
import { deliverDue, retryDue, republishAbandoned } from "./webhooks";
import { githubDispatch, githubOps } from "./github-exec";
import { routineConfig, routineUpkeep } from "./routine";
import { queueUndelivered } from "./owner-outbox";
import { cleanupPresentations } from "./spatial-present";
import { computerUpkeep } from "./computer";

/** Signals older than this mean an agent is really unavailable; newer ones mean it will look again (periodic agents). */
export const PERIODIC_WINDOW_MS = 6 * 3600_000;

/**
 * Who can receive work now, decided in the cloud. A local program (Claude Code, Codex on the Mac) only counts when the
 * Mac proved it healthy minutes ago; an MCP agent counts when it talked to the NOMAD recently or, if its connection is
 * validated, within its periodic window: its tasks wait for its next look, and the screen says so.
 */
/**
 * Agents that only start when the owner opens them: the Claude app works inside a conversation he opens. Its identity
 * also shows recent activity from his own scheduled tasks and chats (they share the connector), which says nothing
 * about anyone being there to take a task, so it is never "ready" for work that should start by itself.
 */
export const OWNER_STARTED = new Set(["claude-app"]);

export type AgentStart = { now: boolean; how: string };
/** How an agent gets to a task, in words for the coordinator and the panel: never "ready" when it cannot start. */
export function agentStart(a: { slug: string; mode: string; localOk?: boolean | null; localCheckedAt?: Date | null }, ready: { routine: boolean; github: boolean }, now = Date.now()): AgentStart {
  if (a.mode === "routine") return ready.routine
    ? { now: true, how: "Começa na hora: o NOMAD inicia uma sessão do Claude Code na nuvem pelo gatilho oficial. Não depende do dono nem do Mac. Constrói e testa, mas essa sessão NÃO publica na Vercel nem cria repositório no GitHub: quem publica é o agente publisher (publish_project)." }
    : { now: false, how: "Gatilho não configurado (Ajustes → Claude Code na nuvem)." };
  if (a.mode === "github") return ready.github ? { now: true, how: "Começa na hora pelo GitHub (issue no repositório configurado)." } : { now: false, how: "GitHub não configurado." };
  if (a.mode === "local_cli") return a.localOk && a.localCheckedAt && now - a.localCheckedAt.getTime() < 10 * 60_000
    ? { now: true, how: "Começa na hora no Mac do dono (ligado agora)." } : { now: false, how: "Só com o Mac do dono ligado e o motor do NOMAD rodando." };
  if (OWNER_STARTED.has(a.slug)) return { now: false, how: "Só começa quando o dono abrir uma conversa do Claude: pode esperar horas. Para \"o Claude\" fazer algo agora (site, código, pesquisa, testes), use claude-cloud." };
  if (a.slug === "claude-duet") return { now: false, how: "Começa no próximo check-in do Duet (a cada poucas horas) ou quando o dono falar com ele." };
  return { now: false, how: "Consulta o NOMAD de tempos em tempos; a tarefa espera a próxima consulta." };
}

export async function startReadiness(db: Db) {
  const [routine, github] = await Promise.all([routineConfig(db).then((x) => !!x).catch(() => false), githubOps(db).then((x) => !!x).catch(() => false)]);
  return { routine, github };
}

export async function deliverableAgents(db: Db, now = Date.now()) {
  const rows = await db.select().from(agents).where(isNull(agents.revokedAt));
  const set = new Set<string>();
  const github = rows.some((a) => a.mode === "github") ? !!(await githubOps(db).catch(() => null)) : false;
  const routine = rows.some((a) => a.mode === "routine") ? !!(await routineConfig(db).catch(() => null)) : false;
  for (const a of rows) {
    if (a.paused || OWNER_STARTED.has(a.slug)) continue;
    if (a.mode === "github") { if (github) set.add(a.slug); continue; } // started by the NOMAD itself through GitHub
    if (a.mode === "routine") { if (routine) set.add(a.slug); continue; } // started by its official trigger (Claude Code scheduled task, API)
    if (a.mode === "local_cli") { if (a.localOk && a.localCheckedAt && now - a.localCheckedAt.getTime() < 10 * 60_000) set.add(a.slug); continue; }
    const seen = a.lastHeartbeatAt?.getTime() ?? 0;
    const validated = ["communication_validated", "execution_validated", "auto_trigger_validated"].includes(a.integrationLevel);
    if (now - seen < 15 * 60_000 || (validated && now - seen < PERIODIC_WINDOW_MS)) set.add(a.slug);
  }
  return set;
}

/** Queued tasks without an agent get one, from the cloud (no Mac involved). */
export async function routeQueued(db: Db) {
  const waiting = await db.select().from(tasks).where(and(eq(tasks.status, "queued"), isNull(tasks.assignedAgent))).limit(20);
  if (!waiting.length) return 0;
  const online = await deliverableAgents(db);
  let n = 0;
  for (const t of waiting) {
    const agent = await route(db, t.requiredCapabilities, { available: online, hasWorkspace: !!t.workspace });
    if (agent) { await assignTask(db, t, agent.slug); n++; continue; }
    // nobody able to do it for 10 min: say so (the brain is told and tells the owner) instead of waiting forever
    if (Date.now() - t.createdAt.getTime() > 10 * 60_000) {
      const need = t.requiredCapabilities.length ? t.requiredCapabilities.join(", ") : "um executor";
      const [b] = await db.update(tasks).set({ status: "blocked", error: `Nenhum agente disponível na nuvem para isto (precisa de: ${need}).${t.error ? ` Último erro: ${t.error}` : ""}`, updatedAt: new Date() })
        .where(and(eq(tasks.id, t.id), eq(tasks.status, "queued"), isNull(tasks.assignedAgent))).returning();
      if (b) await emit(db, "task.blocked", "engine", b);
    }
  }
  return n;
}

/**
 * The upkeep that used to live in the Mac engine, run in the cloud on normal traffic (the app's state polls, every
 * MCP call from an agent, the daily cron). At most once a minute per server instance, and never for long.
 */
const g = globalThis as { nomadUpkeepAt?: number; nomadUpkeepBusy?: boolean };
export async function cloudUpkeep(db: Db, o: { force?: boolean } = {}) {
  if (g.nomadUpkeepBusy || (!o.force && Date.now() - (g.nomadUpkeepAt ?? 0) < 60_000)) return null;
  g.nomadUpkeepBusy = true; g.nomadUpkeepAt = Date.now();
  const out: Record<string, number | string> = {};
  const step = async (name: string, fn: () => Promise<unknown>) => { try { const r = await fn(); out[name] = typeof r === "number" ? r : "ok"; } catch (e) { out[name] = `erro: ${(e as Error).message}`; } };
  try {
    await step("recover", () => recoverStale(db));
    await step("schedules", () => tickSchedules(db));
    await step("route", () => routeQueued(db));
    await step("proactive", () => releaseStaleProactive(db));
    await step("republish", () => republishAbandoned(db));
    await step("deliver", () => o.force ? deliverDue(db, 10) : retryDue(db, 10));
    await step("owner_outbox", () => queueUndelivered(db)); // answers the relay stopped waiting for: queued for it, once
    await step("github", () => githubDispatch(db));
    await step("routine", () => routineUpkeep(db)); // Claude Code in the cloud: retries and missed starts
    await step("computer", () => computerUpkeep(db)); // virtual computers: idle or expired ones shut down, unwatched streams stop
    await step("spatial", () => cleanupPresentations(db)); // 3D presentations are temporary: gone after 6 h at most
    await db.execute(sql`insert into settings (key, value) values ('upkeep', ${JSON.stringify({ at: new Date().toISOString(), ...out })}::jsonb)
      on conflict (key) do update set value = excluded.value, updated_at = now()`);
  } finally { g.nomadUpkeepBusy = false; }
  return out;
}
