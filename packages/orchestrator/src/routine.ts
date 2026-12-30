import { and, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { agentDispatches, agents, events, tasks, type Db } from "@nomad/database";
import { audit, openSecret, sealSecret } from "@nomad/security";

/**
 * Starting Claude Code in the cloud for one task, through Anthropic's official mechanism: a Claude Code cloud
 * scheduled task (formerly "routine") with ONLY an API trigger (no schedule). POST …/fire with the task's bearer
 * token starts one new cloud session on the owner's Claude subscription (no inference API key). Docs:
 * https://code.claude.com/docs/en/routines (beta header experimental-cc-routine-2026-04-01, research preview).
 *
 * The trigger only starts the session. Its text is just `NOMAD task_id=<uuid>` (Anthropic wraps it as untrusted
 * data); the session reads that id, takes the task with claim_task through the "NOMAD Cloud" connector (identity
 * claude-cloud, OAuth), does it and delivers with submit_result. Permissions and approvals stay the NOMAD's.
 *
 * Guarantees here: one dispatch row per task (unique index) and an atomic queued→firing step, so two servers never
 * fire twice for the same task; at most 3 attempts with backoff; the provider's limit (30 fires an hour per
 * scheduled task, 100 per account) is respected locally before calling; 401/403/404 stop at once (setup problem).
 */
export const ROUTINE_SECRET = "claude_routine";
export const ROUTINE_BETA = "experimental-cc-routine-2026-04-01";
const HOURLY_CAP = 28; // the provider allows 30 per hour per scheduled task: keep a margin for "Run now" by hand
const BACKOFF_MIN = [1, 5, 15];
const NOT_CLAIMED_MIN = 20; // fired but nobody took the task: one more start, then say so

type RoutineConfig = { url: string; token: string };
const FIRE_URL = /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9]+\/fire$/;

export async function routineConfig(db: Db): Promise<RoutineConfig | null> {
  const raw = await openSecret(db, ROUTINE_SECRET);
  if (!raw) return null;
  try { const c = JSON.parse(raw) as RoutineConfig; return FIRE_URL.test(c.url) && c.token ? c : null; } catch { return null; }
}
/** The owner pastes the Fire URL and the token in the NOMAD app: sealed on the server, never shown again. */
export async function saveRoutineConfig(db: Db, url: string, token: string, by = "user") {
  const u = url.trim(), t = token.trim();
  if (!FIRE_URL.test(u)) throw new Error("Fire URL inválida: copie a URL da tarefa agendada (…/v1/claude_code/routines/trig_…/fire).");
  if (!/^sk-ant-[a-z0-9]+-[A-Za-z0-9_-]{20,}$/.test(t)) throw new Error("Token inválido: copie o token gerado no gatilho de API.");
  await sealSecret(db, ROUTINE_SECRET, JSON.stringify({ url: u, token: t }));
  await db.update(agents).set({ mode: "routine", supportsExternalTrigger: true }).where(eq(agents.slug, "claude-cloud"));
  await audit(db, by, "routine.configure", "ok", "claude-cloud", u.replace(/trig_[A-Za-z0-9]+/, "trig_…"));
}
export async function clearRoutineConfig(db: Db, by = "user") {
  await sealSecret(db, ROUTINE_SECRET, "");
  await audit(db, by, "routine.configure", "ok", "claude-cloud", "removido");
}

async function event(db: Db, type: string, taskId: string, payload: Record<string, unknown>) {
  await db.insert(events).values({ type, actor: "engine", taskId, payload }).catch(() => {});
}

/** Agents started by a routine trigger (today: claude-cloud). */
export async function routineAgents(db: Db) {
  return (await db.select({ slug: agents.slug }).from(agents).where(and(eq(agents.mode, "routine"), isNull(agents.revokedAt), eq(agents.paused, false)))).map((a) => a.slug);
}

/**
 * Called right after a task is assigned (and again by the upkeep for retries). Never throws: a failure is written
 * on the dispatch row and, when final, on the task, so the brain tells the owner instead of the task sitting there.
 */
export async function dispatchRoutine(db: Db, taskId: string, opts: { fetchImpl?: typeof fetch } = {}) {
  const [t] = await db.select({ id: tasks.id, status: tasks.status, agent: tasks.assignedAgent }).from(tasks).where(eq(tasks.id, taskId));
  if (!t?.agent || t.status !== "assigned") return { fired: false, why: "a tarefa não está atribuída" };
  const [a] = await db.select({ mode: agents.mode, paused: agents.paused }).from(agents).where(eq(agents.slug, t.agent));
  if (a?.mode !== "routine" || a.paused) return { fired: false, why: "o agente não é acionado por gatilho" };
  const cfg = await routineConfig(db);
  if (!cfg) return { fired: false, why: "gatilho do Claude Code na nuvem não configurado (Ajustes → Agentes)" };

  await db.insert(agentDispatches).values({ taskId, agent: t.agent }).onConflictDoNothing();
  // only one caller passes this line for a given attempt
  const [mine] = await db.update(agentDispatches).set({ status: "firing", attempts: sql`${agentDispatches.attempts} + 1`, updatedAt: new Date() })
    .where(and(eq(agentDispatches.taskId, taskId), inArray(agentDispatches.status, ["queued", "retry"]),
      or(isNull(agentDispatches.nextAttemptAt), lte(agentDispatches.nextAttemptAt, new Date())))).returning();
  if (!mine) return { fired: false, why: "já disparado ou aguardando nova tentativa" };

  // the provider's hourly limit, counted here before calling
  const hourAgo = new Date(Date.now() - 3600_000);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(agentDispatches).where(and(gte(agentDispatches.firedAt, hourAgo)));
  if (n >= HOURLY_CAP) {
    const next = new Date(Date.now() + 10 * 60_000);
    await db.update(agentDispatches).set({ status: "retry", attempts: sql`${agentDispatches.attempts} - 1`, nextAttemptAt: next, error: `limite do provedor (30 disparos/h): nova tentativa às ${next.toISOString()}`, updatedAt: new Date() }).where(eq(agentDispatches.id, mine.id));
    return { fired: false, why: "limite por hora do provedor" };
  }

  let status = 0, body: any = null, err = "";
  try {
    const r = await (opts.fetchImpl ?? fetch)(cfg.url, {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${cfg.token}`, "anthropic-beta": ROUTINE_BETA, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ text: `NOMAD task_id=${taskId}` }),
    });
    status = r.status;
    body = await r.json().catch(() => null);
    if (!r.ok) err = String(body?.error?.message ?? body?.error?.type ?? r.statusText ?? "erro").slice(0, 300);
    if (r.status === 429) { const ra = Number(r.headers.get("retry-after")); if (ra > 0) body = { ...body, retryAfter: ra }; }
  } catch (e) { err = (e as Error).name === "TimeoutError" ? "sem resposta em 15 s" : (e as Error).message.slice(0, 300); }

  if (status >= 200 && status < 300 && body?.claude_code_session_id) {
    await db.update(agentDispatches).set({ status: "fired", httpStatus: status, firedAt: new Date(), sessionId: String(body.claude_code_session_id), sessionUrl: String(body.claude_code_session_url ?? ""), error: null, updatedAt: new Date() }).where(eq(agentDispatches.id, mine.id));
    await event(db, "task.triggered", taskId, { agent: t.agent, session_id: body.claude_code_session_id, attempt: mine.attempts });
    return { fired: true, session_id: body.claude_code_session_id as string };
  }
  // setup problems do not get better by retrying; the provider's limits and hiccups do
  const final = [400, 401, 403, 404].includes(status) || mine.attempts >= BACKOFF_MIN.length;
  const why = status ? `HTTP ${status}${err ? `: ${err}` : ""}` : err || "falha de rede";
  const wait = (body?.retryAfter ? Number(body.retryAfter) / 60 : BACKOFF_MIN[Math.min(mine.attempts, BACKOFF_MIN.length - 1)]!) * 60_000;
  await db.update(agentDispatches).set({ status: final ? "failed" : "retry", httpStatus: status || null, error: why, nextAttemptAt: final ? null : new Date(Date.now() + wait), updatedAt: new Date() }).where(eq(agentDispatches.id, mine.id));
  if (final) {
    const msg = [401, 403].includes(status) ? "o token do gatilho foi recusado (gere outro na tarefa agendada e salve no NOMAD)" : status === 404 ? "a tarefa agendada não existe mais (confira a Fire URL)" : why;
    const [b] = await db.update(tasks).set({ status: "blocked", error: `Não consegui iniciar o Claude Code na nuvem: ${msg}.`, updatedAt: new Date() })
      .where(and(eq(tasks.id, taskId), eq(tasks.status, "assigned"))).returning({ id: tasks.id });
    if (b) await event(db, "task.blocked", taskId, { reason: "trigger_failed", http_status: status });
  }
  return { fired: false, why };
}

/** The life of a dispatch, as the agent really goes through it (called from the MCP tools). */
export async function markDispatch(db: Db, taskId: string, step: "started" | "claimed" | "delivered") {
  const col = step === "started" ? agentDispatches.startedAt : step === "claimed" ? agentDispatches.claimedAt : agentDispatches.deliveredAt;
  const set: Record<string, unknown> = { updatedAt: new Date() };
  set[step === "started" ? "startedAt" : step === "claimed" ? "claimedAt" : "deliveredAt"] = new Date();
  if (step === "claimed") set.startedAt = sql`coalesce(${agentDispatches.startedAt}, now())`;
  if (step === "delivered") set.status = "delivered";
  await db.update(agentDispatches).set(set).where(and(eq(agentDispatches.taskId, taskId), isNull(col))).catch(() => {});
}
/** The first call of a routine agent after a fire proves its session started (before it even claims). */
export async function markAgentStarted(db: Db, agent: string) {
  await db.update(agentDispatches).set({ startedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(agentDispatches.agent, agent), eq(agentDispatches.status, "fired"), isNull(agentDispatches.startedAt))).catch(() => {});
}

/**
 * Upkeep (cloud, every minute of traffic): fires what was assigned and never fired, retries what is due, and
 * starts a session again ONCE for a task fired 20 min ago that nobody took (a claimed task is never re-fired).
 */
export async function routineUpkeep(db: Db) {
  const slugs = await routineAgents(db);
  if (!slugs.length || !(await routineConfig(db))) return 0;
  let n = 0;
  const assigned = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.status, "assigned"), inArray(tasks.assignedAgent, slugs))).limit(10);
  for (const t of assigned) {
    const [d] = await db.select().from(agentDispatches).where(eq(agentDispatches.taskId, t.id));
    if (d && d.status === "fired" && !d.claimedAt && d.firedAt && Date.now() - d.firedAt.getTime() > NOT_CLAIMED_MIN * 60_000 && d.attempts < BACKOFF_MIN.length) {
      await db.update(agentDispatches).set({ status: "retry", nextAttemptAt: new Date(), error: `sessão ${d.sessionId} não assumiu a tarefa em ${NOT_CLAIMED_MIN} min`, updatedAt: new Date() }).where(and(eq(agentDispatches.id, d.id), eq(agentDispatches.status, "fired")));
    }
    if (!d || ["queued", "retry"].includes(d.status) || (d.status === "fired" && !d.claimedAt)) { const r = await dispatchRoutine(db, t.id); if (r.fired) n++; }
  }
  return n;
}

/** For the panel and the brain: assigned → trigger → session → claimed → delivered, with the real times. */
export async function dispatchTimeline(db: Db, limit = 10) {
  const rows = await db.select({ d: agentDispatches, objective: tasks.objective, taskStatus: tasks.status, assignedAt: tasks.createdAt })
    .from(agentDispatches).innerJoin(tasks, eq(tasks.id, agentDispatches.taskId)).orderBy(sql`${agentDispatches.createdAt} desc`).limit(limit);
  return rows.map(({ d, objective, taskStatus, assignedAt }) => ({ task_id: d.taskId, agent: d.agent, objective: objective.slice(0, 120), task_status: taskStatus, dispatch_status: d.status, attempts: d.attempts,
    assigned_at: assignedAt, fired_at: d.firedAt, started_at: d.startedAt, claimed_at: d.claimedAt, delivered_at: d.deliveredAt, session_url: d.sessionUrl, error: d.error }));
}
