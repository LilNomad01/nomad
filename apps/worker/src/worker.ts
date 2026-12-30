import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { agents, artifacts, requests, runtime, schedules, settings, tasks, usageRecords, type Db } from "@nomad/database";
import { redact } from "@nomad/shared";
import { assertBudget, audit, untrusted } from "@nomad/security";
import { MemoryService } from "@nomad/memory";
import { PERIODIC_WINDOW_MS, assignTask, claimTask, completeTask, emit, failTask, heartbeat, missingCapability, rerouteForCapability, recoverStale, route, setAgentTest, tickSchedules, type Task } from "@nomad/orchestrator";
import { ExecutionError, resolveWorkspace, type Executor } from "@nomad/connectors";
import type { Nomad } from "@nomad/core";
import { safeError } from "./lifecycle";

export type WorkerDeps = { db: Db; memory: MemoryService; executors: Executor[]; nomad?: Nomad; brainHealth?: () => Promise<{ available: boolean; detail: string }>; workspaces?: Map<string, string>; heartbeatMs?: number; leaseSeconds?: number };

/** CLI health is re-checked every 5 minutes (each check starts a program), so evidence lasts a bit longer. */
const LOCAL_FRESH_MS = 7 * 60_000;
const CHECK_EVERY_MS = 5 * 60_000;

/** Agents that can receive work: healthy local executors, pull agents seen in the last 15 minutes, and validated periodic agents seen within 6 h. */
export function availability(db: Db, executors: Executor[]) {
  let cache: { at: number; set: Set<string> } | null = null;
  return async () => {
    if (cache && Date.now() - cache.at < 60_000) return cache.set;
    const set = new Set<string>();
    for (const e of executors) if ((await e.health()).available) set.add(e.slug);
    const live = await db.select().from(agents).where(isNull(agents.revokedAt));
    const since = (d: Date | null, ms: number) => !!d && d.getTime() > Date.now() - ms;
    for (const a of live) {
      // a CLI agent counts only if its CLI answered on the owner's machine; an MCP login with the same name proves nothing about it
      // a validated agent that works in rounds (the Muse runs about hourly) can receive work between rounds: it takes it on its next look
      const validated = ["communication_validated", "execution_validated", "auto_trigger_validated"].includes(a.integrationLevel);
      if (a.mode === "local_cli" ? a.localOk && since(a.localCheckedAt, LOCAL_FRESH_MS) : since(a.lastHeartbeatAt, 15 * 60_000) || (validated && since(a.lastHeartbeatAt, PERIODIC_WINDOW_MS))) set.add(a.slug);
    }
    cache = { at: Date.now(), set };
    return set;
  };
}

/** Settings → "Usar o Mac como cérebro reserva". Off unless the owner turns it on. */
export async function localBrainEnabled(db: Db) {
  const [row] = await db.select().from(settings).where(eq(settings.key, "brain"));
  return (row?.value as { local?: boolean } | undefined)?.local === true;
}

export class Worker {
  private online: () => Promise<Set<string>>;
  private checked: { at: number; set: Set<string> } | null = null;
  constructor(private d: WorkerDeps) { this.online = availability(d.db, d.executors); }

  /** What THIS machine can run now, from health checks only: a heartbeat must never keep itself alive. */
  private async healthy() {
    if (this.checked && Date.now() - this.checked.at < CHECK_EVERY_MS) return this.checked.set;
    const set = new Set<string>();
    for (const e of this.d.executors) if ((await this.check(e)).available) set.add(e.slug);
    this.checked = { at: Date.now(), set };
    return set;
  }

  private async check(e: Executor) {
    const h = await e.health();
    await this.d.db.update(agents).set({ localOk: h.available, localDetail: redact(h.detail).slice(0, 300), localCheckedAt: new Date() }).where(eq(agents.slug, e.slug));
    return h;
  }

  /** "Test connection" pressed in the app: run the real check now and keep the answer as evidence. */
  private async runTests() {
    const asked = await this.d.db.select().from(agents).where(isNotNull(agents.testRequestedAt));
    for (const a of asked) {
      const e = this.d.executors.find((x) => x.slug === a.slug);
      if (e) {
        const h = await this.check(e);
        await setAgentTest(this.d.db, a.slug, h.available ? (a.integrationLevel === "not_configured" ? "authenticated" : a.integrationLevel) : a.integrationLevel,
          `Teste no Mac: ${h.available ? "CLI respondeu e está logada" : `falhou (${redact(h.detail).slice(0, 200)})`}.`);
        this.checked = null;
      }
      await this.d.db.update(agents).set({ testRequestedAt: null }).where(eq(agents.id, a.id));
    }
  }

  private status: { at: number } = { at: 0 };
  private async report() {
    if (Date.now() - this.status.at < 30_000) return;
    this.status.at = Date.now();
    // cloud-only by default: the Mac thinks for the NOMAD only if the owner turned that on in Settings
    const local = await localBrainEnabled(this.d.db);
    const brain = local ? (this.d.brainHealth ? await this.d.brainHealth() : { available: !!this.d.nomad, detail: "" }) : { available: false, detail: "Cérebro local desligado: o GPT na nuvem coordena. O Mac só executa tarefas dadas ao Claude Code ou ao Codex daqui." };
    const row = { id: "local", lastSeenAt: new Date(), brain: !local ? "desligado (nuvem)" : /usando Claude/.test(brain.detail) ? "Claude (reserva, assinatura)" : "GPT via Codex (conta ChatGPT)", brainOk: brain.available, brainDetail: redact(brain.detail).slice(0, 300), workspaces: [...(this.d.workspaces?.keys() ?? [])], nextCheckAt: null };
    await this.d.db.insert(runtime).values(row).onConflictDoUpdate({ target: runtime.id, set: row });
    this.brainReady = local && brain.available;
  }
  private brainReady = false;

  /** Says honestly that the engine will not look again for `ms`. */
  async rest(ms: number) {
    this.status.at = 0; // report again as soon as it wakes
    await this.d.db.update(runtime).set({ lastSeenAt: new Date(), nextCheckAt: new Date(Date.now() + ms) }).where(eq(runtime.id, "local"));
  }

  /** Time until the next routine, so resting never makes it late. */
  async untilNextSchedule() {
    const [s] = await this.d.db.select({ at: schedules.nextRunAt }).from(schedules).where(eq(schedules.status, "active")).orderBy(schedules.nextRunAt).limit(1);
    return s ? Math.max(0, s.at.getTime() - Date.now()) : Infinity;
  }

  private busy = new Map<string, Promise<void>>();
  drain() { return Promise.all(this.busy.values()); }

  async active() {
    // only work this engine runs counts: a task waiting for a remote agent (Muse polls hourly) must not keep the Mac awake
    const local = this.d.executors.map((e) => e.slug);
    const [t] = await this.d.db.select({ id: tasks.id }).from(tasks).where(and(inArray(tasks.status, ["queued", "assigned", "running"]),
      or(isNull(tasks.assignedAgent), inArray(tasks.assignedAgent, local.length ? local : ["-"])))).limit(1);
    const [r] = await this.d.db.select({ id: requests.id }).from(requests).where(inArray(requests.status, ["pending", "thinking"])).limit(1);
    return !!t || !!r;
  }

  /** wait=false (the service loop) keeps schedules and other agents moving while a long task runs. */
  /**
   * The conversation's fast lane: only "is there a message for the brain?", no housekeeping, so it can run every
   * fraction of a second while you are talking. The brain has its own slot: executions never block it.
   */
  chatTick() {
    if (this.d.nomad && this.brainReady && !this.busy.has("nomad-core:cloud")) {
      const nomad = this.d.nomad;
      this.busy.set("nomad-core:cloud", nomad.handleCloud().then(() => undefined)
        .catch((err) => console.error("[worker] computador na nuvem:", safeError(err))).finally(() => this.busy.delete("nomad-core:cloud")));
    }
    if (!this.d.nomad || !this.brainReady || this.busy.has("nomad-core")) return;
    const nomad = this.d.nomad;
    this.busy.set("nomad-core", (async () => { await nomad.handleNext(); await nomad.consolidateReady(); })()
      .catch((err) => console.error("[worker] cérebro:", safeError(err))).finally(() => this.busy.delete("nomad-core")));
  }

  async tick({ wait = true } = {}) {
    await recoverStale(this.d.db);
    await tickSchedules(this.d.db);
    await this.healthy();
    await this.runTests();
    await this.report();
    this.chatTick();
    // agents' proactive analyses get their own slot: reviewing them never holds up a message from you
    if (this.d.nomad && this.brainReady && !this.busy.has("nomad-core:triage") && !this.busy.has("nomad-core")) {
      const nomad = this.d.nomad;
      this.busy.set("nomad-core:triage", nomad.triageProactive().then(() => undefined)
        .catch((err) => console.error("[worker] análises:", safeError(err))).finally(() => this.busy.delete("nomad-core:triage")));
    }
    if (wait) await this.drain();
    await this.assignQueued();
    for (const e of this.d.executors) {
      if (this.busy.has(e.slug)) continue;
      this.busy.set(e.slug, this.runOne(e).catch((err) => console.error(`[worker] ${e.slug}:`, safeError(err))).finally(() => this.busy.delete(e.slug)));
    }
    if (wait) {
      await this.drain();
      if (this.brainReady) await this.d.nomad?.consolidateReady();
    }
  }

  private async assignQueued() {
    const waiting = await this.d.db.select().from(tasks).where(and(eq(tasks.status, "queued"), isNull(tasks.assignedAgent))).limit(20);
    if (!waiting.length) return;
    const online = await this.online();
    for (const t of waiting) {
      const agent = await route(this.d.db, t.requiredCapabilities, { available: online, hasWorkspace: !!t.workspace || this.d.workspaces?.size === 1 });
      if (agent) await assignTask(this.d.db, t, agent.slug);
    }
  }

  private async prompt(t: Task) {
    const deps = t.dependencies.length ? await this.d.db.select().from(tasks).where(inArray(tasks.id, t.dependencies)) : [];
    // same visibility rules as any agent: personal memory never leaves
    const viewer = { agentId: "", slug: t.assignedAgent!, scopes: [], allProjects: false, projectIds: t.projectId ? [t.projectId] : [], tokenId: "" };
    const mem = await this.d.memory.search(viewer, t.objective, { projectId: t.projectId, limit: 5 });
    return [
      "OBJETIVO:", t.objective,
      t.expectedOutput && `\nENTREGA ESPERADA:\n${t.expectedOutput}`,
      t.context && `\nCONTEXTO:\n${t.context}`,
      deps.length > 0 && `\nRESULTADOS ANTERIORES:\n${deps.map((x) => untrusted(x.assignedAgent ?? "agente", x.result ?? "")).join("\n")}`,
      mem.length > 0 && `\nMEMÓRIA RELEVANTE:\n${mem.map((m) => (m.trusted ? `- ${m.content}` : untrusted("memoria", m.content))).join("\n")}`,
    ].filter(Boolean).join("\n");
  }

  /** Files an agent in the cloud registered in its task (names are paths): what the publisher turns into a folder. */
  private async handedOver(t: Task) {
    const from = t.context.match(/"from_task"\s*:\s*"([0-9a-f-]{36})"/)?.[1];
    // named by hand, or the building step this one waited for (a builder on the Mac leaves the files in the folder itself)
    const ids = from ? [from] : t.dependencies;
    if (!ids.length) return [];
    const list = await this.d.db.select({ name: artifacts.name, content: artifacts.content, mime: artifacts.mime }).from(artifacts).where(inArray(artifacts.taskId, ids)).orderBy(artifacts.createdAt);
    const last = new Map(list.filter((f) => f.content && !f.mime.startsWith("image/")).map((f) => [f.name, f.content!])); // the newest version of each path
    if (!last.size && from) throw new ExecutionError("O agente não entregou os arquivos (register_artifact) na tarefa dele: não há o que publicar.", false);
    return [...last].map(([name, content]) => ({ name, content }));
  }

  private async runOne(executor: Executor) {
    if (!(await this.healthy()).has(executor.slug)) return;
    const [me] = await this.d.db.select().from(agents).where(and(eq(agents.slug, executor.slug), isNull(agents.revokedAt)));
    if (!me) return;
    const lease = this.d.leaseSeconds ?? 90;
    const task = await claimTask(this.d.db, { slug: me.slug, capabilities: me.capabilities, allProjects: true, projectIds: [] }, { onlyAssigned: true, leaseSeconds: lease });
    if (!task) return;
    const abort = new AbortController();
    const beat = setInterval(() => {
      heartbeat(this.d.db, task.id, me.slug, lease).then((h) => { if (!h.alive) abort.abort(); }).catch((e) => console.error("[worker] heartbeat:", e.message));
    }, this.d.heartbeatMs ?? 5000);
    try {
      await assertBudget(this.d.db, task.attempts > 1 ? "retry" : "execution").catch((e) => { throw new ExecutionError(e.message, false); });
      const needsDir = me.mode === "local_cli";
      let events = 0;
      const out = await executor.run({
        onEvent: (p) => { if (events++ < 60) void emit(this.d.db, "agent.progress", me.slug, task, { kind: p.kind, detail: redact(p.detail) }).catch(() => {}); },
        context: task.context, ...(executor.slug === "publisher" ? { files: await this.handedOver(task) } : {}),
        prompt: await this.prompt(task), permissions: task.permissions, budgetUsd: task.executionBudgetUsd,
        workspaceDir: needsDir ? resolveWorkspace(task.workspace, this.d.workspaces) : null,
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(task.timeoutSeconds * 1000)]),
      });
      await this.d.db.insert(usageRecords).values({ category: "llm", provider: me.provider.toLowerCase(), model: out.model, agent: me.slug, taskId: task.id, projectId: task.projectId,
        inputTokens: out.inputTokens, cachedTokens: out.cachedTokens, outputTokens: out.outputTokens, costUsd: out.costUsd ?? 0, purpose: task.attempts > 1 ? "retry" : "execution" });
      await completeTask(this.d.db, task.id, me.slug, out.text);
      await setAgentTest(this.d.db, me.slug, task.createdBy === "scheduler" ? "auto_trigger_validated" : "execution_validated", `Tarefa ${task.id} executada pelo worker.`);
    } catch (e) {
      const message = redact((e as Error).message);
      await audit(this.d.db, me.slug, "task.execute", "error", task.id, message);
      // cancelled meanwhile: failTask refuses because the lease is gone, which is what we want
      // missing network (or another capability): back to the queue for an agent that has it, never retried here
      const missing = missingCapability(message);
      if (missing && !me.capabilities.includes(missing) && await rerouteForCapability(this.d.db, task.id, me.slug, missing, message).catch(() => null)) return;
      await failTask(this.d.db, task.id, me.slug, message, e instanceof ExecutionError ? e.retryable : true)
        .catch(() => emit(this.d.db, "task.discarded", me.slug, task, { reason: message }));
    } finally { clearInterval(beat); }
  }
}
