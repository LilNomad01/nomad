import "server-only";
import { and, desc, eq, gt, isNull, like, sql } from "drizzle-orm";
import { agentMessages, obsidianNotes, agents, approvals, artifacts, auditLogs, events, memories, memoryVersions, operations, projects, runtime, schedules, tasks } from "@nomad/database";
import { db } from "./server";

export type NodeType = "note" | "agent" | "task" | "project" | "memory" | "conversation" | "file" | "automation" | "decision" | "approval" | "result" | "tag" | "message";
export type EdgeType = "CREATED" | "BELONGS_TO" | "EXECUTED_BY" | "RELATED_TO" | "GENERATED" | "DEPENDS_ON" | "STORED_IN" | "UPDATED_BY" | "CONNECTED_TO" | "RESPONDED_TO";
export type GNode = { id: string; type: NodeType; label: string; at: string; state?: string; project?: string | null; meta: Record<string, unknown> };
export type GEdge = { s: string; t: string; type: EdgeType; at?: string };
export type GActivity = { id: string; at: string; kind: string; from: string; to: string; label: string };

const cut = (s: string | null | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const CORE = "agent:nomad-core";
const KIND_PT: Record<string, string> = { project: "projeto", operational: "operacional", decision: "decisão", preference: "preferência", fact: "fato", owner: "pessoal", person: "pessoa" };

/**
 * The whole NOMAD as a graph, rebuilt from the real tables every time: no graph table that could drift.
 * Limits keep the payload small; the newest items win.
 */
export async function buildGraph(since?: Date) {
  const d = db();
  const [agentRows, taskRows, projectRows, memRows, versionRows, opRows, fileRows, scheduleRows, approvalRows, [engine], noteRows, msgRows] = await Promise.all([
    d.select({ slug: agents.slug, name: agents.name, mode: agents.mode, capabilities: agents.capabilities, lastHeartbeatAt: agents.lastHeartbeatAt, localOk: agents.localOk, localCheckedAt: agents.localCheckedAt, integrationLevel: agents.integrationLevel, limitations: agents.limitations })
      .from(agents).where(isNull(agents.revokedAt)),
    d.select({ id: tasks.id, objective: tasks.objective, status: tasks.status, assignedAgent: tasks.assignedAgent, createdBy: tasks.createdBy, projectId: tasks.projectId, correlationId: tasks.correlationId,
      dependencies: tasks.dependencies, priority: tasks.priority, result: sql<string | null>`left(${tasks.result}, 400)`, error: sql<string | null>`left(${tasks.error}, 300)`,
      createdAt: tasks.createdAt, startedAt: tasks.startedAt, finishedAt: tasks.finishedAt, updatedAt: tasks.updatedAt }).from(tasks).orderBy(desc(tasks.createdAt)).limit(400),
    d.select({ id: projects.id, name: projects.name, createdAt: projects.createdAt }).from(projects),
    d.select({ id: memories.id, kind: memories.kind, projectId: memories.projectId, content: sql<string>`left(${memories.content}, 400)`, source: memories.source, createdBy: memories.createdBy,
      trusted: memories.trusted, createdAt: memories.createdAt, updatedAt: memories.updatedAt }).from(memories).where(isNull(memories.deletedAt)).orderBy(desc(memories.createdAt)).limit(400),
    d.select({ memoryId: memoryVersions.memoryId, changedBy: memoryVersions.changedBy }).from(memoryVersions).limit(800),
    d.select({ correlationId: operations.correlationId, request: sql<string>`left(${operations.request}, 300)`, projectId: operations.projectId, status: operations.status, answer: sql<string | null>`left(${operations.answer}, 300)`, createdAt: operations.createdAt })
      .from(operations).orderBy(desc(operations.createdAt)).limit(200),
    d.select({ id: artifacts.id, name: artifacts.name, mime: artifacts.mime, createdBy: artifacts.createdBy, projectId: artifacts.projectId, taskId: artifacts.taskId, createdAt: artifacts.createdAt })
      .from(artifacts).orderBy(desc(artifacts.createdAt)).limit(200),
    d.select().from(schedules),
    d.select({ id: approvals.id, summary: approvals.summary, status: approvals.status, taskId: approvals.taskId, requestedBy: approvals.requestedBy, decidedBy: approvals.decidedBy, createdAt: approvals.createdAt })
      .from(approvals).orderBy(desc(approvals.createdAt)).limit(150),
    d.select().from(runtime).where(eq(runtime.id, "local")),
    d.select({ path: obsidianNotes.path, title: obsidianNotes.title, links: obsidianNotes.links, tags: obsidianNotes.tags, updatedAt: obsidianNotes.updatedAt, excerpt: sql<string>`left(${obsidianNotes.content}, 600)` })
      .from(obsidianNotes).orderBy(desc(obsidianNotes.updatedAt)).limit(1500),
    // what agents sent the coordinator on their own, with the decision
    d.select({ id: agentMessages.id, from: agentMessages.fromAgent, to: agentMessages.toAgent, kind: agentMessages.kind, status: agentMessages.status, priority: agentMessages.priority,
      body: sql<string>`left(${agentMessages.body}, 600)`, reply: agentMessages.coordinatorReply, projectId: agentMessages.projectId, taskId: agentMessages.generatedTaskId,
      createdAt: agentMessages.createdAt, processedAt: agentMessages.processedAt }).from(agentMessages).where(sql`${agentMessages.status} <> ''`).orderBy(desc(agentMessages.createdAt)).limit(120),
  ]);

  const nodes = new Map<string, GNode>();
  const edges: GEdge[] = [];
  const add = (n: GNode) => { if (!nodes.has(n.id)) nodes.set(n.id, n); };
  const link = (s: string, t: string, type: EdgeType, at?: Date | string | null) => { if (s !== t) edges.push({ s, t, type, at: at ? new Date(at).toISOString() : undefined }); };
  const agentId = (slug: string | null | undefined) => (slug && agentRows.some((a) => a.slug === slug) ? `agent:${slug}` : slug === "orchestrator" || slug === "nomad-core" || slug === "nomad" ? CORE : null);

  add({ id: CORE, type: "agent", label: "NOMAD (GPT)", at: (engine?.lastSeenAt ?? new Date()).toISOString(), state: engine?.brainOk ? "ok" : "off",
    meta: { papel: "Coordenador: lê os pedidos, delega, valida e responde", cerebro: engine?.brain ?? "", detalhe: engine?.brainDetail ?? "", ultimoSinal: engine?.lastSeenAt ?? null } });
  for (const a of agentRows) {
    const at = [a.lastHeartbeatAt, a.localCheckedAt].filter(Boolean).sort((x, y) => +y! - +x!)[0];
    add({ id: `agent:${a.slug}`, type: "agent", label: a.name, at: (at ?? new Date(0)).toISOString(), state: a.integrationLevel,
      meta: { slug: a.slug, modo: a.mode === "local_cli" ? "programa no Mac" : "conector MCP", capacidades: a.capabilities, ultimoHeartbeat: a.lastHeartbeatAt, testeLocal: a.localCheckedAt, limitacoes: a.limitations } });
    link(`agent:${a.slug}`, CORE, "CONNECTED_TO");
  }
  for (const p of projectRows) add({ id: `project:${p.id}`, type: "project", label: p.name, at: p.createdAt.toISOString(), meta: {} });
  const project = (id: string | null) => (id && nodes.has(`project:${id}`) ? `project:${id}` : null);

  for (const o of opRows) {
    const id = `conversation:${o.correlationId}`;
    add({ id, type: "conversation", label: cut(o.request, 70), at: o.createdAt.toISOString(), state: o.status, project: o.projectId, meta: { pedido: o.request, resposta: o.answer, estado: o.status } });
    const p = project(o.projectId); if (p) link(id, p, "BELONGS_TO");
  }
  for (const t of taskRows) {
    const id = `task:${t.id}`;
    add({ id, type: "task", label: cut(t.objective, 70), at: t.updatedAt.toISOString(), state: t.status, project: t.projectId,
      meta: { objetivo: t.objective, estado: t.status, prioridade: t.priority, agente: t.assignedAgent, criadaPor: t.createdBy, criada: t.createdAt, inicio: t.startedAt, fim: t.finishedAt, erro: t.error, dependencias: t.dependencies.length } });
    const by = agentId(t.createdBy); if (by) link(by, id, "CREATED", t.createdAt);
    const exe = agentId(t.assignedAgent); if (exe) link(id, exe, "EXECUTED_BY", t.startedAt ?? t.updatedAt);
    const p = project(t.projectId); if (p) link(id, p, "BELONGS_TO");
    if (t.correlationId && nodes.has(`conversation:${t.correlationId}`)) link(`conversation:${t.correlationId}`, id, "GENERATED", t.createdAt);
    for (const dep of t.dependencies) link(id, `task:${dep}`, "DEPENDS_ON");
    if (t.status === "completed" && t.result) {
      add({ id: `result:${t.id}`, type: "result", label: cut(t.result, 60), at: (t.finishedAt ?? t.updatedAt).toISOString(), project: t.projectId, meta: { resultado: t.result, agente: t.assignedAgent, entregue: t.finishedAt } });
      link(id, `result:${t.id}`, "GENERATED", t.finishedAt);
      if (t.correlationId && nodes.has(`conversation:${t.correlationId}`)) link(`result:${t.id}`, `conversation:${t.correlationId}`, "RESPONDED_TO", t.finishedAt);
    }
  }
  const tags = new Set<string>();
  for (const m of memRows) {
    const id = `memory:${m.id}`;
    add({ id, type: "memory", label: cut(m.content, 60), at: m.updatedAt.toISOString(), project: m.projectId, state: m.trusted ? "trusted" : "external",
      meta: { conteudo: m.content, tipo: m.kind, origem: m.source, registradaPor: m.createdBy, confiavel: m.trusted, criada: m.createdAt } });
    const by = m.createdBy === "owner" || m.createdBy === "user" ? null : agentId(m.createdBy); if (by) link(by, id, "CREATED", m.createdAt);
    const p = project(m.projectId); if (p) link(id, p, "BELONGS_TO");
    const tag = `tag:${m.kind}`;
    if (!tags.has(tag)) { tags.add(tag); add({ id: tag, type: "tag", label: KIND_PT[m.kind] ?? m.kind, at: m.createdAt.toISOString(), meta: { contexto: `memórias do tipo ${m.kind}` } }); }
    link(id, tag, "STORED_IN");
    const op = m.source.match(/^operacao:([0-9a-f-]{36})/)?.[1];
    if (op && nodes.has(`conversation:${op}`)) link(id, `conversation:${op}`, "RELATED_TO");
  }
  for (const v of versionRows) { const by = agentId(v.changedBy); if (by && nodes.has(`memory:${v.memoryId}`)) link(`memory:${v.memoryId}`, by, "UPDATED_BY"); }
  for (const f of fileRows) {
    const id = `file:${f.id}`;
    add({ id, type: "file", label: f.name, at: f.createdAt.toISOString(), project: f.projectId, meta: { nome: f.name, tipo: f.mime, criadoPor: f.createdBy } });
    if (f.taskId && nodes.has(`task:${f.taskId}`)) link(`task:${f.taskId}`, id, "GENERATED", f.createdAt);
    else { const by = agentId(f.createdBy); if (by) link(by, id, "CREATED", f.createdAt); }
    const p = project(f.projectId); if (p) link(id, p, "BELONGS_TO");
  }
  for (const s of scheduleRows) {
    const id = `automation:${s.id}`;
    const tpl = s.taskTemplate as { projectId?: string } | null;
    add({ id, type: "automation", label: s.name, at: (s.lastRunAt ?? s.createdAt).toISOString(), state: s.status, project: tpl?.projectId ?? null,
      meta: { nome: s.name, estado: s.status, proxima: s.nextRunAt, ultima: s.lastRunAt, intervaloSeg: s.intervalSeconds, diarioUtc: s.dailyAtUtc } });
    link(id, CORE, "CONNECTED_TO");
    const p = project(tpl?.projectId ?? null); if (p) link(id, p, "BELONGS_TO");
  }
  for (const a of approvalRows) {
    const decided = a.status !== "pending";
    const id = decided ? `decision:${a.id}` : `approval:${a.id}`;
    add({ id, type: decided ? "decision" : "approval", label: cut(a.summary, 60), at: a.createdAt.toISOString(), state: a.status, meta: { resumo: a.summary, estado: a.status, pedidaPor: a.requestedBy, decididaPor: a.decidedBy } });
    if (a.taskId && nodes.has(`task:${a.taskId}`)) link(`task:${a.taskId}`, id, "DEPENDS_ON");
  }
  // the Obsidian vault: notes, their [[links]] and #tags, like the Graph View
  const byTitle = new Map(noteRows.map((n) => [n.title.toLowerCase(), `note:${n.path}`]));
  for (const n of noteRows) add({ id: `note:${n.path}`, type: "note", label: n.title, at: n.updatedAt.toISOString(), meta: { caminho: n.path, tags: n.tags, trecho: n.excerpt } });
  for (const n of noteRows) {
    for (const l of n.links) { const t = byTitle.get(l.toLowerCase()); if (t) link(`note:${n.path}`, t, "RELATED_TO"); }
    for (const tag of n.tags.slice(0, 8)) { const id = `tag:#${tag}`; add({ id, type: "tag", label: `#${tag}`, at: n.updatedAt.toISOString(), meta: { contexto: `notas com #${tag}` } }); link(`note:${n.path}`, id, "STORED_IN"); }
  }
  const STATUS_PT: Record<string, string> = { received: "Recebido", analyzing: "Em análise", analyzed: "Analisado", accepted: "Aceito", deferred: "Adiado", declined: "Recusado", converted: "Convertido em tarefa", done: "Concluído" };
  for (const m of msgRows) {
    const id = `message:${m.id}`;
    add({ id, type: "message", label: cut(m.body.replace(/^Pensamento proativo d[ao] [^:]+:\s*/i, ""), 64), at: m.createdAt.toISOString(), state: m.status, project: m.projectId,
      meta: { conteudo: m.body, estado: STATUS_PT[m.status] ?? m.status, tipo: m.kind, prioridade: m.priority, resposta: m.reply, criada: m.createdAt, decidida: m.processedAt } });
    const by = agentId(m.from); if (by) link(by, id, "CREATED", m.createdAt);
    link(id, CORE, "CONNECTED_TO", m.createdAt);
    if (m.reply) link(CORE, id, "RESPONDED_TO", m.processedAt);
    const p = project(m.projectId); if (p) link(id, p, "BELONGS_TO");
    if (m.taskId && nodes.has(`task:${m.taskId}`)) link(id, `task:${m.taskId}`, "GENERATED", m.processedAt);
  }
  const valid = edges.filter((e) => nodes.has(e.s) && nodes.has(e.t));

  // what happened since the client last looked: system events and MCP calls by the agents, as from → to
  const after = since ?? new Date(Date.now() - 20_000);
  const [ev, calls] = await Promise.all([
    d.select().from(events).where(gt(events.createdAt, after)).orderBy(events.createdAt).limit(80),
    d.select().from(auditLogs).where(and(gt(auditLogs.createdAt, after), like(auditLogs.action, "mcp.%"))).orderBy(auditLogs.createdAt).limit(80),
  ]);
  const activity: GActivity[] = [];
  for (const e of ev) {
    const task = e.taskId ? `task:${e.taskId}` : null;
    const t = e.taskId ? taskRows.find((x) => x.id === e.taskId) : null;
    const agent = agentId(t?.assignedAgent ?? e.actor) ?? CORE;
    const payload = (e.payload ?? {}) as Record<string, unknown>;
    // a proactive analysis travels agent → message → GPT; the decision comes back GPT → agent (and → task when one is born)
    if (e.type === "agent.message" && payload.review) { const from = agentId(e.actor); if (from) activity.push({ id: `e${e.id}`, at: e.createdAt.toISOString(), kind: e.type, from, to: CORE, label: "análise enviada" }); continue; }
    if (e.type === "agent.decision") {
      const to = agentId(String(payload.from ?? "")); if (to) activity.push({ id: `e${e.id}`, at: e.createdAt.toISOString(), kind: e.type, from: CORE, to, label: `decisão: ${payload.decision}` });
      if (payload.task_id) activity.push({ id: `e${e.id}t`, at: e.createdAt.toISOString(), kind: "task.created", from: CORE, to: `task:${payload.task_id}`, label: "tarefa criada" });
      continue;
    }
    const pair: [string, string] | null = !task ? (e.type === "brain.fallback" || e.type === "brain.claimed" ? [CORE, CORE] : null)
      : e.type === "task.created" ? [agentId(e.actor) ?? CORE, task]
      : e.type === "task.assigned" || e.type === "brain.delegated" ? [CORE, agent]
      : e.type === "task.completed" ? [task, CORE]
      : e.type === "approval.requested" ? [task, CORE] : [agent, task];
    if (pair) activity.push({ id: `e${e.id}`, at: e.createdAt.toISOString(), kind: e.type, from: pair[0], to: pair[1], label: e.type });
  }
  for (const c of calls) {
    const from = agentId(c.actor); if (!from) continue;
    activity.push({ id: `a${c.id}`, at: c.createdAt.toISOString(), kind: c.action, from, to: CORE, label: c.action.slice(4) });
  }
  return { at: new Date().toISOString(), nodes: [...nodes.values()], edges: valid, activity };
}
