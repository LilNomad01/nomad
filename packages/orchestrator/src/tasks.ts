import { publish } from "./webhooks";
import { resumeBrainAfter } from "./grants";
import { desktopApprovalDecided } from "./desktop";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { agents, approvals, chatMessages, events, tasks, type Db } from "@nomad/database";
import { approvalCode, ABILITIES, PERMISSION_ABILITY, NomadError, SENSITIVE_PERMISSIONS, TERMINAL_STATUSES, redact, taskInput, type TaskInput, type TaskPermission, type TaskStatus } from "@nomad/shared";
import { createApproval, expireApprovals } from "@nomad/security";
import { dispatchRoutine, markDispatch } from "./routine";

export type Task = typeof tasks.$inferSelect;
export const MAX_DEPTH = 3;
export const MAX_TASKS_PER_CORRELATION = 25;
/** Executors whose own sandbox we cannot confine to the workspace: every run needs the owner's yes. */
export const ALWAYS_APPROVE = ["codex"];
const TRUSTED_CREATORS = ["user", "orchestrator", "scheduler"];

export async function emit(db: Db, type: string, actor: string, task: Pick<Task, "id" | "projectId"> | null, payload: Record<string, unknown> = {}) {
  await db.insert(events).values({ type, actor, taskId: task?.id ?? null, projectId: task?.projectId ?? null, payload });
  // the cloud coordinator hears about finished work and pending approvals without polling
  // blocked and cancelled too: a stuck task is reported to the owner instead of waiting in silence
  if (task && (type === "task.completed" || type === "task.failed" || type === "task.blocked" || type === "task.cancelled")) {
    const [t] = await db.select({ status: tasks.status, agent: tasks.assignedAgent, correlationId: tasks.correlationId }).from(tasks).where(eq(tasks.id, task.id));
    // tells the coordinator when the last task of an operation ended: then it consolidates with post_result
    const open = t?.correlationId ? await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.correlationId, t.correlationId), inArray(tasks.status, ["queued", "assigned", "running", "waiting_approval"]))) : [];
    const [req] = t?.correlationId ? await db.execute(sql`select id from requests where correlation_id = ${t.correlationId} limit 1`).then((r) => r.rows as { id: string }[]) : [];
    await publish(db, "nomad.task.finished", { task_id: task.id, status: t?.status ?? type.slice(5), agent: t?.agent ?? "", request_correlation_id: t?.correlationId ?? "", request_id: req?.id ?? "", operation_complete: open.length === 0 });
  }
}

const OUTWARD: string[] = ["send_external", "publish", "payment"];
const urls = (t: string) => [...t.matchAll(/https?:\/\/[^\s)"'”»]+/g)].map((m) => m[0].replace(/[.,;:!?]+$/, "").replace(/\/$/, "").toLowerCase());
const words = (s: string) => new Set(s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length > 2));
/** Word overlap (Jaccard) between two objectives: 1 = same words. */
export function similar(a: string, b: string) {
  const x = words(a), y = words(b);
  if (!x.size || !y.size) return 0;
  let both = 0; for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

/** Numbers and quoted text must match too: "reunião às 15h" and "reunião às 16h" are two different messages. */
export function sameSpecifics(a: string, b: string) {
  const pick = (s: string) => [...(s.match(/\d+|"[^"]+"|“[^”]+”|'[^']+'|:\s*.+$/g) ?? [])].map((x) => x.toLowerCase().trim()).sort().join("|");
  return pick(a) === pick(b);
}

/** Work for the Mac created outside the web app (the MCP): ring the web app's wake bell so a resting engine looks now. */
export function ringRemoteWake(): void {
  const base = (process.env.NOMAD_WEB_URL || "").replace(/\/$/, "");
  if (!base || !process.env.DATABASE_URL) return;
  void import("@nomad/shared/wake").then(({ wakeKey }) => fetch(`${base}/api/engine/wake`, { method: "POST", headers: { "x-nomad-wake": wakeKey() }, signal: AbortSignal.timeout(4000) })).catch(() => null);
}

/** Wakes the assigned agent if it listens for nomad.task.assigned (no need to wait for its next poll). Only that agent's subscriptions receive it. */
export async function notifyAssigned(db: Db, t: Pick<Task, "id" | "assignedAgent" | "priority" | "status"> & { correlationId?: string | null }) {
  if (t.status !== "assigned" || !t.assignedAgent) return;
  const agent = t.assignedAgent;
  await publish(db, "nomad.task.assigned", { task_id: t.id, agent, assigned_agent: agent, assigned_at: new Date().toISOString(), correlation_id: t.correlationId ?? null, priority: String(t.priority ?? "") }, (slug) => slug === agent);
  // an agent started by its official trigger (Claude Code in the cloud): start its session now, not on the next look
  await dispatchRoutine(db, t.id).catch((e) => console.error("[routine]", (e as Error).message));
}

export async function getTask(db: Db, id: string): Promise<Task> {
  const [t] = await db.select().from(tasks).where(eq(tasks.id, id));
  if (!t) throw new NomadError("not_found", "Tarefa não encontrada.", "task_not_found");
  return t;
}

/**
 * Why an execution step (claim, heartbeat, result, error) cannot go on, as one fixed reason code:
 * task_not_found, wrong_identity, already_completed, cancelled, already_claimed, lease_expired, not_ready.
 */
export function taskProblem(t: Task, agent: string, o: { leaseId?: string; session?: string; claiming?: boolean } = {}): NomadError | null {
  if (t.assignedAgent && t.assignedAgent !== agent) return new NomadError("forbidden", "Esta tarefa é de outro agente.", "wrong_identity");
  if (t.status === "completed") return new NomadError("conflict", "Tarefa já concluída.", "already_completed");
  if (t.status === "cancelled") return new NomadError("conflict", "Tarefa cancelada.", "cancelled");
  if (o.claiming) {
    if (t.status === "running") return new NomadError("conflict", "Tarefa já assumida por outra execução. Não execute.", "already_claimed");
    if (!["queued", "assigned"].includes(t.status)) return new NomadError("conflict", `Tarefa não está disponível (estado: ${t.status}).`, "not_ready");
    return null;
  }
  if (t.status !== "running" || t.leaseOwner !== agent) return new NomadError("conflict", `Você não detém o lease desta tarefa (estado: ${t.status}).`, "lease_expired");
  if (o.leaseId && t.leaseId && o.leaseId !== t.leaseId) return new NomadError("conflict", "Este lease é de uma execução antiga: a tarefa foi assumida de novo. Não entregue.", "lease_expired");
  if (o.session && t.leaseSession && t.leaseSession !== o.session) return new NomadError("conflict", "Outra sessão sua já está executando esta tarefa. Não execute de novo.", "already_claimed");
  // a late result whose lease ran out but that nobody took over is still accepted: the work was done once
  return null;
}

/**
 * The single door for creating work. Enforces idempotency, delegation depth, cycle prevention,
 * fan-out limits and the approval policy — regardless of who (user, GPT or agent) is asking.
 */
export async function createTask(db: Db, raw: TaskInput, createdBy: string, opts: { requireApproval?: boolean } = {}): Promise<{ task: Task; duplicate: boolean }> {
  const input = taskInput.parse(raw);
  // the same outside action asked again within minutes (a retry, a second brain, a repeated message) joins the open one
  if (input.assignedAgent && input.permissions.some((p) => OUTWARD.includes(p))) {
    const open = await db.select().from(tasks).where(and(eq(tasks.assignedAgent, input.assignedAgent), inArray(tasks.status, ["queued", "assigned", "waiting_approval", "running", "blocked"]),
      sql`${tasks.createdAt} > now() - interval '20 minutes'`, sql`${tasks.permissions} ?| array['send_external','publish','payment']`));
    const twin = open.find((t) => similar(t.objective, input.objective) >= 0.5 && sameSpecifics(t.objective, input.objective));
    if (twin) { await emit(db, "task.duplicate_blocked", createdBy, twin, { objective: redact(input.objective).slice(0, 300) }); return { task: twin, duplicate: true }; }
  }
  // the same notice/link to the owner within 30 min is the same delivery, even if the first one already finished:
  // a second send is never made from a guess (uncertain deliveries are reconciled, not repeated)
  if (input.assignedAgent && input.permissions.includes("notify_owner")) {
    const recent = await db.select().from(tasks).where(and(eq(tasks.assignedAgent, input.assignedAgent), sql`${tasks.permissions} ? 'notify_owner'`,
      sql`${tasks.createdAt} > now() - interval '30 minutes'`, inArray(tasks.status, ["queued", "assigned", "waiting_approval", "running", "blocked", "completed"])));
    const body = `${input.objective} ${input.context}`;
    const mine = urls(body);
    const twin = recent.find((t) => { const other = `${t.objective} ${t.context}`;
      return (mine.length > 0 && mine.some((u) => urls(other).includes(u))) || (sameSpecifics(other, body) && similar(t.objective, input.objective) >= 0.5); });
    if (twin) { await emit(db, "task.duplicate_blocked", createdBy, twin, { objective: redact(input.objective).slice(0, 300), reason: "owner_delivery" }); return { task: twin, duplicate: true }; }
  }
  if (input.idempotencyKey) {
    const [existing] = await db.select().from(tasks).where(eq(tasks.idempotencyKey, input.idempotencyKey));
    if (existing) return { task: existing, duplicate: true };
  }
  let depth = 0;
  let correlationId = input.correlationId ?? randomUUID();
  let projectId = input.projectId ?? null;
  let inherited: string[] | null = null;
  if (input.parentTaskId) {
    const parent = await getTask(db, input.parentTaskId);
    if (TERMINAL_STATUSES.includes(parent.status as TaskStatus)) throw new NomadError("conflict", "Tarefa pai já encerrada.");
    depth = parent.depth + 1;
    if (depth > MAX_DEPTH) throw new NomadError("conflict", `Profundidade máxima de delegação (${MAX_DEPTH}) excedida.`);
    correlationId = parent.correlationId;
    projectId = parent.projectId;
    inherited = parent.permissions;
    // circular delegation: nobody in the ancestor chain may receive the work again
    let cursor: Task | null = parent;
    while (cursor) {
      if (input.assignedAgent && cursor.assignedAgent === input.assignedAgent) throw new NomadError("conflict", `Delegação circular: ${input.assignedAgent} já está na cadeia desta tarefa.`);
      cursor = cursor.parentTaskId ? await getTask(db, cursor.parentTaskId) : null;
    }
  }
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(tasks).where(eq(tasks.correlationId, correlationId)) as [{ n: number }];
  if (n >= MAX_TASKS_PER_CORRELATION) throw new NomadError("conflict", "Limite de tarefas por operação atingido.");
  if (input.dependencies.length) {
    const deps = await db.select({ id: tasks.id, c: tasks.correlationId }).from(tasks).where(inArray(tasks.id, input.dependencies));
    if (deps.length !== new Set(input.dependencies).size) throw new NomadError("invalid", "Dependência inexistente.");
    if (deps.some((d) => d.c !== correlationId)) throw new NomadError("invalid", "Dependências precisam pertencer à mesma operação.");
  }
  if (inherited && input.permissions.some((p) => !inherited.includes(p))) throw new NomadError("forbidden", "Subtarefa não pode ampliar as permissões da tarefa pai.");

  let executorMode: string | undefined;
  if (input.assignedAgent) {
    const [a] = await db.select().from(agents).where(eq(agents.slug, input.assignedAgent));
    if (!a || a.revokedAt) throw new NomadError("not_found", `Agente desconhecido ou revogado: ${input.assignedAgent}`);
    executorMode = a.mode;
  }
  const sensitive = input.permissions.filter((p) => SENSITIVE_PERMISSIONS.includes(p as TaskPermission));
  // Work requested by an external agent never runs on the owner's machine without a human saying yes.
  const agentToLocal = !TRUSTED_CREATORS.includes(createdBy) && (executorMode === "local_cli" || !input.assignedAgent);
  const needsApproval = !!opts.requireApproval || sensitive.length > 0 || agentToLocal || ALWAYS_APPROVE.includes(input.assignedAgent ?? "");

  const [task] = await db.insert(tasks).values({
    objective: redact(input.objective), context: redact(input.context), assignedAgent: input.assignedAgent ?? null, createdBy,
    requiredCapabilities: input.requiredCapabilities, priority: input.priority, dependencies: input.dependencies,
    deadline: input.deadline ? new Date(input.deadline) : null, executionBudgetUsd: input.executionBudgetUsd, permissions: input.permissions,
    expectedOutput: input.expectedOutput, parentTaskId: input.parentTaskId ?? null, correlationId, projectId, depth,
    workspace: input.workspace ?? null, idempotencyKey: input.idempotencyKey ?? null, maxAttempts: input.maxAttempts, timeoutSeconds: input.timeoutSeconds,
    status: needsApproval ? "waiting_approval" : input.assignedAgent ? "assigned" : "queued",
  }).onConflictDoNothing({ target: tasks.idempotencyKey }).returning();
  if (!task) {
    const [existing] = await db.select().from(tasks).where(eq(tasks.idempotencyKey, input.idempotencyKey!));
    return { task: existing!, duplicate: true };
  }
  if (needsApproval) await requestExecution(db, task, createdBy);
  await emit(db, "task.created", createdBy, task, { status: task.status });
  await notifyAssigned(db, task);
  if (!needsApproval && (executorMode === "local_cli" || !input.assignedAgent)) ringRemoteWake();
  return { task, duplicate: false };
}

export async function requestExecution(db: Db, task: Task, requestedBy: string) {
  let who = "";
  if (task.permissions.includes("send_external") && task.assignedAgent) {
    const [a] = await db.select({ recipients: agents.recipients }).from(agents).where(eq(agents.slug, task.assignedAgent));
    who = a?.recipients.length ? `\nDestinatários autorizados para ${task.assignedAgent}: ${a.recipients.join(", ")}.` : `\nSem lista de destinatários: confira no objetivo para quem vai a mensagem.`;
  }
  const row = await createApproval(db, { action: "task.execute", taskId: task.id, requestedBy,
    summary: `Executar com ${task.assignedAgent ?? "agente a definir"}. Permissões: ${task.permissions.join(", ") || "nenhuma"}${task.workspace ? `. Workspace: ${task.workspace}` : ""}.\nObjetivo: ${task.objective}${who}${task.assignedAgent === "publisher" ? `\nO que será publicado: ${task.context.slice(0, 400)}` : ""}` });
  await publish(db, "nomad.approval.requested", { approval_id: row.id, summary_length: row.summary.length });
}

/** Routing a waiting task. If the chosen executor always needs consent and none was given, ask first. */
export async function assignTask(db: Db, task: Task, agent: string) {
  const approved = await db.select({ id: approvals.id }).from(approvals).where(and(eq(approvals.taskId, task.id), eq(approvals.status, "approved")));
  const ask = ALWAYS_APPROVE.includes(agent) && !approved.length;
  const [row] = await db.update(tasks).set({ assignedAgent: agent, status: ask ? "waiting_approval" : "assigned", updatedAt: new Date() })
    .where(and(eq(tasks.id, task.id), eq(tasks.status, "queued"))).returning();
  if (row && ask) await requestExecution(db, row, "engine");
  else if (row) await notifyAssigned(db, row);
}

export async function decideApproval(db: Db, approvalId: string, approve: boolean, decidedBy: string) {
  await expireApprovals(db);
  const [a] = await db.update(approvals).set({ status: approve ? "approved" : "rejected", decidedBy, decidedAt: new Date() })
    .where(and(eq(approvals.id, approvalId), eq(approvals.status, "pending"))).returning();
  if (!a) throw new NomadError("conflict", "Aprovação inexistente, expirada ou já decidida.");
  if (a.taskId && a.action === "task.execute") {
    const t = await getTask(db, a.taskId);
    if (t.status === "waiting_approval") {
      if (approve) { const [r] = await db.update(tasks).set({ status: t.assignedAgent ? "assigned" : "queued", updatedAt: new Date() }).where(eq(tasks.id, t.id)).returning(); if (r) await notifyAssigned(db, r); }
      else await finish(db, t, "cancelled", { error: "Aprovação recusada." }, decidedBy);
    }
  }
  // decided before the WhatsApp notice went out: it is not asked there any more
  const stale = await db.update(chatMessages).set({ deliveredAt: new Date() }).where(and(eq(chatMessages.role, "nomad"), ne(chatMessages.channel, "app"), isNull(chatMessages.deliveredAt),
    sql`${chatMessages.content} like ${`*Preciso do seu sim* (${approvalCode(a.id)})%`}`)).returning({ id: chatMessages.id });
  for (const m of stale) await db.update(tasks).set({ status: "cancelled", error: "Você já decidiu isto.", finishedAt: new Date(), updatedAt: new Date() }).where(and(eq(tasks.idempotencyKey, `owner_msg:${m.id}`), inArray(tasks.status, ["queued", "assigned"])));
  if (a.action.startsWith("desktop.")) await desktopApprovalDecided(db, a.id, approve);
  // the brain's own operation (no task): wake it in the same conversation so it carries on by itself
  await resumeBrainAfter(db, a).catch((e) => console.error("[approval] resume", (e as Error).message));
  return a;
}

async function finish(db: Db, t: Task, status: "completed" | "failed" | "cancelled", data: { result?: string; error?: string; evidence?: string }, actor: string) {
  const [row] = await db.update(tasks).set({ status, ...data, leaseOwner: null, leaseExpiresAt: null, leaseSession: null, finishedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(tasks.id, t.id), eq(tasks.status, t.status))).returning();
  if (!row) throw new NomadError("conflict", "A tarefa mudou de estado durante a operação.");
  await emit(db, `task.${status}`, actor, row);
  if (status !== "completed") {
    const dependents = await db.select().from(tasks).where(and(eq(tasks.correlationId, t.correlationId), sql`${tasks.dependencies} ? ${t.id}`, inArray(tasks.status, ["queued", "assigned", "waiting_approval"])));
    for (const d of dependents) {
      await db.update(tasks).set({ status: "blocked", error: `Dependência ${t.id} terminou como ${status}.`, updatedAt: new Date() }).where(eq(tasks.id, d.id));
      await emit(db, "task.blocked", "engine", d);
    }
  }
  return row;
}

/**
 * Atomic claim. FOR UPDATE SKIP LOCKED + lease means two workers never run the same task.
 * `onlyAssigned` restricts the claim to work explicitly routed to this agent.
 */
export async function claimTask(db: Db, who: { slug: string; capabilities: string[]; allProjects: boolean; projectIds: string[] },
  opts: { leaseSeconds?: number; taskId?: string; onlyAssigned?: boolean; session?: string } = {}): Promise<Task | null> {
  const [paused] = await db.select({ p: agents.paused, mode: agents.mode }).from(agents).where(eq(agents.slug, who.slug));
  if (paused?.p) return null;
  // a routine identity (claude-cloud) reaches the server through a connector every Claude surface shares (chats, Duet):
  // it only takes a task the NOMAD itself fired a session for, never one picked from the queue
  const fired = paused?.mode === "routine"
    ? sql`and exists (select 1 from agent_dispatches d where d.task_id = t.id and d.agent = ${who.slug} and d.status in ('firing','fired'))` : sql``;
  return db.transaction(async (tx) => {
    const pool = opts.onlyAssigned ? sql`assigned_agent = ${who.slug}` : sql`(assigned_agent = ${who.slug} or assigned_agent is null)`;
    const projects = who.allProjects ? sql`true` : who.projectIds.length
      ? sql`(project_id is null or project_id in (${sql.join(who.projectIds.map((p) => sql`${p}::uuid`), sql`, `)}))` : sql`project_id is null`;
    const res = await tx.execute(sql`
      select id from tasks t
      where status in ('queued','assigned') and ${pool} and ${projects}
        and available_at <= now() and (deadline is null or deadline > now())
        and required_capabilities <@ ${JSON.stringify(who.capabilities)}::jsonb
        ${opts.taskId ? sql`and id = ${opts.taskId}::uuid` : sql``}
        ${fired}
        and not exists (select 1 from jsonb_array_elements_text(t.dependencies) d
                        where not exists (select 1 from tasks p where p.id = d::uuid and p.status = 'completed'))
      order by priority desc, created_at asc
      limit 1 for update skip locked`);
    const found = res.rows[0] as { id: string } | undefined;
    if (!found) return null;
    const [row] = await tx.update(tasks).set({
      status: "running", assignedAgent: who.slug, leaseOwner: who.slug, leaseSession: opts.session ?? null, leaseId: crypto.randomUUID(), executionStartedAt: null, seenAt: sql`coalesce(${tasks.seenAt}, now())`, attempts: sql`${tasks.attempts} + 1`, startedAt: new Date(), updatedAt: new Date(),
      leaseExpiresAt: new Date(Date.now() + (opts.leaseSeconds ?? 120) * 1000),
    }).where(eq(tasks.id, found.id)).returning();
    await emit(tx as unknown as Db, "task.running", who.slug, row!);
    await markDispatch(tx as unknown as Db, row!.id, "claimed");
    return row!;
  });
}

function assertLease(t: Task, agent: string, session?: string, leaseId?: string) {
  const p = taskProblem(t, agent, { session, leaseId });
  if (p) throw p;
}

export async function heartbeat(db: Db, taskId: string, agent: string, leaseSeconds = 120, session?: string, leaseId?: string) {
  const [row] = await db.update(tasks).set({ leaseExpiresAt: new Date(Date.now() + leaseSeconds * 1000), executionStartedAt: sql`coalesce(${tasks.executionStartedAt}, now())`, updatedAt: new Date() })
    .where(and(eq(tasks.id, taskId), eq(tasks.leaseOwner, agent), eq(tasks.status, "running"),
      session ? sql`(${tasks.leaseSession} is null or ${tasks.leaseSession} = ${session})` : undefined,
      leaseId ? sql`(${tasks.leaseId} is null or ${tasks.leaseId} = ${leaseId}::uuid)` : undefined)).returning();
  return { alive: !!row };
}

export async function completeTask(db: Db, taskId: string, agent: string, result: string, opts: { session?: string; evidence?: string; leaseId?: string } = {}) {
  const t = await getTask(db, taskId);
  // the same execution sending its result again gets the stored one back: never a second result
  if (t.status === "completed" && t.assignedAgent === agent && (!opts.leaseId || !t.leaseId || opts.leaseId === t.leaseId)) return t;
  assertLease(t, agent, opts.session, opts.leaseId);
  const done = await finish(db, t, "completed", { result: redact(result).slice(0, 100_000), ...(opts.evidence ? { evidence: redact(opts.evidence).slice(0, 2000) } : {}) }, agent);
  await markDispatch(db, taskId, "delivered");
  // a real finished task that needed an ability is the proof that this agent has it
  const proved = t.requiredCapabilities.filter((c) => (ABILITIES as readonly string[]).includes(c));
  if (proved.length) {
    const [a] = await db.select({ abilities: agents.abilities }).from(agents).where(eq(agents.slug, agent));
    if (a) await db.update(agents).set({ abilities: { ...a.abilities, ...Object.fromEntries(proved.map((c) => [c, "verified" as const])) } }).where(eq(agents.slug, agent));
  }
  return done;
}

/** What an executor's failure says it lacks. Only clear signals count; anything else is an ordinary failure. */
export function missingCapability(error: string): string | null {
  const refused = error.match(/não concede: ([^.]+)\./);
  if (refused) for (const p of refused[1]!.split(/,\s*/)) { const a = PERMISSION_ABILITY[p.trim()]; if (a && a !== "files") return a; }
  return /sem (acesso [àa] )?(rede|internet)|no network|network (is )?(disabled|unavailable|access)|without network|offline|ENOTFOUND|EAI_AGAIN|getaddrinfo|could not resolve host|sandbox.{0,40}(network|rede)/i.test(error) ? "internet" : null;
}

/**
 * The executor failed because it lacks a capability (no network, say): instead of retrying it there,
 * the task goes back to the queue requiring that capability, so only an eligible agent can take it. Once per capability.
 */
export async function rerouteForCapability(db: Db, taskId: string, agent: string, capability: string, error: string) {
  const t = await getTask(db, taskId);
  assertLease(t, agent);
  if (t.requiredCapabilities.includes(capability)) return null;
  const [row] = await db.update(tasks).set({
    status: "queued", assignedAgent: null, leaseOwner: null, leaseExpiresAt: null, updatedAt: new Date(), availableAt: new Date(),
    requiredCapabilities: [...t.requiredCapabilities, capability], error: redact(`${agent} não tem ${capability}: ${error}`).slice(0, 4000),
  }).where(and(eq(tasks.id, t.id), eq(tasks.status, "running"))).returning();
  if (row) await emit(db, "task.rerouted", agent, row, { from: agent, missing: capability });
  return row ?? null;
}

export async function failTask(db: Db, taskId: string, agent: string, error: string, retryable = true, session?: string, leaseId?: string) {
  const t = await getTask(db, taskId);
  assertLease(t, agent, session, leaseId);
  const clean = redact(error).slice(0, 4000);
  // an external send already confirmed is never repeated by a retry: the task stops for the owner to look
  const [sent] = retryable ? await db.select({ id: events.id }).from(events).where(and(eq(events.taskId, t.id), eq(events.type, "task.delivery"), sql`${events.payload}->>'status' in ('sent','delivered','read')`)).limit(1) : [];
  if (sent) {
    const [row] = await db.update(tasks).set({ status: "blocked", error: `${clean} (a mensagem externa já foi confirmada: não será repetida)`, leaseOwner: null, leaseExpiresAt: null, leaseSession: null, updatedAt: new Date() })
      .where(and(eq(tasks.id, t.id), eq(tasks.status, "running"))).returning();
    await emit(db, "task.blocked", agent, row!);
    return row!;
  }
  if (retryable && t.attempts < t.maxAttempts) {
    const [row] = await db.update(tasks).set({
      status: "assigned", error: clean, leaseOwner: null, leaseExpiresAt: null, leaseSession: null, updatedAt: new Date(),
      availableAt: new Date(Date.now() + 5000 * 2 ** (t.attempts - 1)),
    }).where(and(eq(tasks.id, t.id), eq(tasks.status, "running"))).returning();
    await emit(db, "task.retry", agent, row!, { attempt: t.attempts });
    return row!;
  }
  return finish(db, t, "failed", { error: clean }, agent);
}

export async function cancelTask(db: Db, taskId: string, actor: string): Promise<Task> {
  const t = await getTask(db, taskId);
  if (TERMINAL_STATUSES.includes(t.status as TaskStatus)) return t;
  const row = await finish(db, t, "cancelled", { error: "Cancelada." }, actor);
  await db.update(approvals).set({ status: "expired" }).where(and(eq(approvals.taskId, taskId), eq(approvals.status, "pending")));
  for (const child of await db.select().from(tasks).where(eq(tasks.parentTaskId, taskId))) await cancelTask(db, child.id, actor);
  return row;
}

/** Housekeeping run by the worker: recovers crashed executions and enforces deadlines. */
export async function recoverStale(db: Db) {
  let recovered = 0;
  const dead = await db.select().from(tasks).where(and(eq(tasks.status, "running"), lt(tasks.leaseExpiresAt, new Date())));
  for (const t of dead) {
    // a task that may have sent something outside cannot be blindly rerun: nobody knows if the send happened
    if ((t.permissions as string[]).includes("send_external")) {
      const [row] = await db.update(tasks).set({ status: "blocked", error: "O agente parou no meio (lease expirado) e a tarefa podia enviar mensagem externa: confira antes de repetir.", leaseOwner: null, leaseExpiresAt: null, leaseSession: null, updatedAt: new Date() })
        .where(and(eq(tasks.id, t.id), eq(tasks.status, "running"))).returning();
      if (row) { await emit(db, "task.blocked", "engine", row); recovered++; }
      continue;
    }
    await failTask(db, t.id, t.leaseOwner!, "Lease expirado (worker reiniciado ou agente sem heartbeat).").catch(() => {});
    recovered++;
  }
  const late = await db.select().from(tasks).where(and(inArray(tasks.status, ["queued", "assigned", "waiting_approval", "running"]), lt(tasks.deadline, new Date())));
  for (const t of late) await finish(db, t, "failed", { error: "Prazo expirado." }, "engine").catch(() => {});
  for (const a of await expireApprovals(db)) if (a.taskId) await cancelTask(db, a.taskId, "engine");
  return { recovered, expired: late.length };
}

export async function listTasks(db: Db, f: { status?: TaskStatus; assignedAgent?: string; correlationId?: string; limit?: number } = {}) {
  return db.select().from(tasks).where(and(
    f.status ? eq(tasks.status, f.status) : undefined, f.assignedAgent ? eq(tasks.assignedAgent, f.assignedAgent) : undefined,
    f.correlationId ? eq(tasks.correlationId, f.correlationId) : undefined,
  )).orderBy(f.correlationId ? asc(tasks.createdAt) : desc(tasks.createdAt)).limit(Math.min(f.limit ?? 50, 200));
}

// ---------- owner controls ----------
/** A new attempt is a new task: the failed one stays in history untouched. */
export async function retryTask(db: Db, taskId: string) {
  const t = await getTask(db, taskId);
  if (!["failed", "cancelled", "blocked"].includes(t.status)) throw new NomadError("conflict", "Só dá para tentar de novo o que falhou, foi cancelado ou bloqueado.");
  const { task } = await createTask(db, {
    objective: t.objective, context: t.context, expectedOutput: t.expectedOutput, requiredCapabilities: t.requiredCapabilities, assignedAgent: t.assignedAgent,
    permissions: t.permissions as TaskPermission[], projectId: t.projectId, workspace: t.workspace, priority: t.priority, timeoutSeconds: t.timeoutSeconds,
  }, "user");
  return task;
}
export async function reassignTask(db: Db, taskId: string, agent: string) {
  const t = await getTask(db, taskId);
  if (!["queued", "assigned", "waiting_approval"].includes(t.status)) throw new NomadError("conflict", "Só dá para reatribuir tarefa que ainda não começou.");
  const [a] = await db.select().from(agents).where(eq(agents.slug, agent));
  if (!a || a.revokedAt || a.paused) throw new NomadError("invalid", "Agente indisponível para delegação.");
  // consent was given for the previous agent: it does not carry over
  await db.update(approvals).set({ status: "expired" }).where(and(eq(approvals.taskId, taskId), inArray(approvals.status, ["pending", "approved"])));
  const ask = ALWAYS_APPROVE.includes(agent) || t.permissions.some((p) => SENSITIVE_PERMISSIONS.includes(p as TaskPermission)) || (!TRUSTED_CREATORS.includes(t.createdBy) && a.mode === "local_cli");
  const [row] = await db.update(tasks).set({ assignedAgent: agent, status: ask ? "waiting_approval" : "assigned", updatedAt: new Date() }).where(and(eq(tasks.id, t.id), eq(tasks.status, t.status))).returning();
  if (!row) throw new NomadError("conflict", "A tarefa mudou de estado durante a operação.");
  if (ask) await requestExecution(db, row, "user");
  await emit(db, "task.reassigned", "user", row, { from: t.assignedAgent, to: agent });
  return row;
}
export async function setPriority(db: Db, taskId: string, priority: number) {
  await db.update(tasks).set({ priority, updatedAt: new Date() }).where(eq(tasks.id, taskId));
}
