/**
 * The five checks asked for nomad.request.created and nomad.proactive.received, run against a real Postgres
 * with the real queue, claims, approvals and executor subprocess. The GPT is a scripted double here: these tests
 * prove the mechanics (one answer, one task, blocked until approval), not the quality of a real GPT answer.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentMessages, chatMessages, eventDeliveries, operations, requests, tasks, settings } from "@nomad/database";
import { MemoryService } from "@nomad/memory";
import { createTask, decideApproval, getTask, sendAgentMessage, ROUTINE_RULE } from "@nomad/orchestrator";
import { ClaudeCodeExecutor } from "@nomad/connectors";
import { Nomad, claimRequest, type LLM, type StructuredRequest } from "@nomad/core";
import { Worker, availability } from "../apps/worker/src/worker";
import { isImportantProactive } from "../apps/web/lib/insights";
import { freshDb, makeAgent } from "./helpers";

class Brain implements LLM {
  calls = 0; plan: any = { reply: "Oi, chefe. Tudo certo por aqui.", tasks: [], remember: [] }; delayMs = 0;
  async structured<T>(r: StructuredRequest<T>) {
    this.calls++;
    if (this.delayMs) await new Promise((res) => setTimeout(res, this.delayMs));
    if (r.name === "nomad_plan") return r.schema.parse({ routine: null, cloud_goal: null, ...this.plan }) as T;
    const ids = [...r.input.matchAll(/Tarefa ([0-9a-f-]{36})/g)].map((m) => m[1]);
    return r.schema.parse({ verdicts: ids.map((task_id) => ({ task_id, acceptable: true, quality: 4, issue: "" })), rework: [], answer: `Pronto: ${r.input.match(/Conteúdo lido: [^.]+/)?.[0] ?? "feito"}` }) as T;
  }
}
const step = (over: Record<string, unknown> = {}) => ({ key: "t1", objective: "Ler dados.txt e informar o conteúdo", context: "", capabilities: ["code"], preferred_agent: "claude-code", depends_on: [], expected_output: "o conteúdo", permissions: ["fs:read"], ...over });

let c: Awaited<ReturnType<typeof freshDb>>, brain: Brain, nomad: Nomad, worker: Worker, dir: string;
const ask = async (content: string, origin = "user") => (await c.db.insert(requests).values({ content, origin, workspace: "sandbox" }).returning())[0]!;
const replies = async () => (await c.db.select().from(chatMessages)).filter((m) => m.role === "nomad");

beforeAll(async () => {
  c = await freshDb();
  await c.db.insert(settings).values({ key: "brain", value: { local: true } }); // these tests exercise the optional Mac brain
  await makeAgent(c.db, "claude-code", { mode: "local_cli" });
  await makeAgent(c.db, "chatgpt", { capabilities: ["analysis"] });
  await makeAgent(c.db, "meta-muse", { capabilities: ["social-media"] });
  dir = mkdtempSync(join(tmpdir(), "nomad-ev-"));
  writeFileSync(join(dir, "dados.txt"), "faturamento-de-exemplo\n");
  brain = new Brain();
  const memory = new MemoryService(c.db);
  const executors = [new ClaudeCodeExecutor(fileURLToPath(new URL("./fake-cli.mjs", import.meta.url)))];
  nomad = new Nomad(c.db, brain, memory, availability(c.db, executors));
  worker = new Worker({ db: c.db, memory, executors, nomad, workspaces: new Map([["sandbox", dir]]), heartbeatMs: 100 });
  await (worker as any).report(); // reads the "brain local" setting, as the service loop does every 30 s
});
afterAll(() => c.close());

describe("nomad.request.created", () => {
  it("conversa simples com o executor ocupado: texto real na hora e zero tarefas", async () => {
    // an executor is in the middle of a long job
    const { task } = await createTask(c.db, { objective: "trabalho longo", assignedAgent: "claude-code", workspace: "sandbox" }, "user");
    await c.db.update(tasks).set({ status: "running", leaseOwner: "claude-code", leaseExpiresAt: new Date(Date.now() + 600_000) }).where(eq(tasks.id, task.id));
    const before = (await c.db.select().from(tasks)).length;
    const r = await ask("oi, tudo bem?");
    worker.chatTick(); // the conversation lane: independent of the executor's slot
    await new Promise((res) => setTimeout(res, 300));
    await (worker as any).busy.get("nomad-core");
    const [row] = await c.db.select().from(requests).where(eq(requests.id, r.id));
    expect(row!.status).toBe("answered");
    expect((await replies()).at(-1)!.content).toBe("Oi, chefe. Tudo certo por aqui.");
    expect((await c.db.select().from(tasks)).length).toBe(before);
    await c.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, task.id));
  });

  it("evento repetido: dois processadores ao mesmo tempo geram uma única resposta", async () => {
    const r = await ask("qual o status?");
    const n = (await replies()).length;
    brain.delayMs = 150;
    const [a, b] = await Promise.all([nomad.handleNext("nomad-core"), nomad.handleNext("chatgpt")]);
    brain.delayMs = 0;
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect((await replies()).length).toBe(n + 1);
    // the same event arriving after the answer finds nothing to claim
    expect(await claimRequest(c.db, "chatgpt", r.id)).toBeNull();
    expect(await nomad.handleNext()).toBe(false);
    expect((await replies()).length).toBe(n + 1);
  });

  it("pedido operacional: uma tarefa só, resultado correlacionado e entregue no pedido original", async () => {
    brain.plan = { reply: "Vou ler o arquivo e já te digo.", tasks: [step()], remember: [] };
    const r = await ask("leia o dados.txt do sandbox");
    await nomad.handleNext();
    const mine = await c.db.select().from(tasks).where(eq(tasks.idempotencyKey, `req:${r.id}:t1`));
    expect(mine).toHaveLength(1);
    // the reply came first, and the task is not "running" before the agent actually takes it
    expect(mine[0]!.status).toBe("assigned");
    const [req] = await c.db.select().from(requests).where(eq(requests.id, r.id));
    expect(req!.status).toBe("answered");
    // a redelivered event for the same request creates nothing new
    await c.db.update(requests).set({ status: "pending", claimedBy: null }).where(eq(requests.id, r.id));
    await nomad.handleNext();
    expect(await c.db.select().from(tasks).where(eq(tasks.idempotencyKey, `req:${r.id}:t1`))).toHaveLength(1);
    await worker.tick();
    expect((await getTask(c.db, mine[0]!.id)).status).toBe("completed");
    const [op] = await c.db.select().from(operations).where(eq(operations.correlationId, req!.correlationId!));
    expect(op!.status).toBe("done");
    expect((await replies()).at(-1)).toMatchObject({ correlationId: req!.correlationId, content: expect.stringContaining("faturamento-de-exemplo") });
    brain.plan = { reply: "Oi, chefe. Tudo certo por aqui.", tasks: [], remember: [] };
  });

  it("ação sensível fica bloqueada no backend até a aprovação do dono", async () => {
    brain.plan = { reply: "Vou publicar.", tasks: [step({ key: "pub", objective: "Publicar o site", permissions: ["publish"], capabilities: ["code"] })], remember: [] };
    await c.db.update((await import("@nomad/database")).agents).set({ capabilities: ["code", "cloud-ops"] }).where(eq((await import("@nomad/database")).agents.slug, "claude-code"));
    const r = await ask("publica o site");
    await nomad.handleNext();
    const [t] = await c.db.select().from(tasks).where(eq(tasks.idempotencyKey, `req:${r.id}:pub`));
    expect(t!.status).toBe("waiting_approval");
    await worker.tick(); // the executor must not touch it
    expect((await getTask(c.db, t!.id)).status).toBe("waiting_approval");
    const { approvals } = await import("@nomad/database");
    const [ap] = await c.db.select().from(approvals).where(eq(approvals.taskId, t!.id));
    await decideApproval(c.db, ap!.id, true, "user:voz");
    expect(["assigned", "queued"]).toContain((await getTask(c.db, t!.id)).status);
    await c.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, t!.id));
    brain.plan = { reply: "Oi, chefe. Tudo certo por aqui.", tasks: [], remember: [] };
  });
});

describe("nomad.proactive.received", () => {
  it("rotina sem novidade: marcada como analisada por regra, sem GPT, sem evento e sem aviso", async () => {
    const calls = brain.calls;
    const m = await sendAgentMessage(c.db, { from: "meta-muse", to: "chatgpt", body: "Verificação das 03:50: heartbeat ok, sem tarefas pendentes, sem mensagens não lidas, nada novo." });
    const [row] = await c.db.select().from(agentMessages).where(eq(agentMessages.id, m.id));
    expect(row).toMatchObject({ status: "analyzed", processedBy: ROUTINE_RULE, coordinatorReply: null });
    expect(brain.calls).toBe(calls);
    expect(await c.db.select().from(eventDeliveries)).toHaveLength(0);
    expect(isImportantProactive(row)).toBe(false);
    // a check-in that carries a finding still goes to the GPT
    const f = await sendAgentMessage(c.db, { from: "meta-muse", to: "chatgpt", body: "Heartbeat ok, sem tarefas pendentes. Um ângulo novo: o checkout está com erro no PIX." });
    expect((await c.db.select().from(agentMessages).where(eq(agentMessages.id, f.id)))[0]!.status).toBe("received");
  });
});
