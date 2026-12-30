/**
 * The NOMAD without the Mac: nothing here starts a worker or a local brain. A coordinator identity (as the dot uses)
 * and a Muse identity talk to the real MCP; the database is real. No GPT runs here: the coordinator's words are
 * typed by the test, so these prove the plumbing in the cloud, not the quality of a real GPT.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentMessages, chatMessages, connect, operations, requests, schedules, tasks } from "@nomad/database";
import { MemoryService } from "@nomad/memory";
import { cloudUpkeep, createSchedule, createTask, deliverableAgents, proactiveDue, routeQueued, sendAgentMessage, urgencyOf } from "@nomad/orchestrator";
import { DEFAULT_SCOPES } from "@nomad/security";
import { Nomad, type LLM } from "@nomad/core";
import { createMcpApp, listen } from "../apps/mcp-server/src/server";
import { Worker } from "../apps/worker/src/worker";
import { freshDb, makeAgent } from "./helpers";

let c: Awaited<ReturnType<typeof freshDb>>, app: ReturnType<typeof createMcpApp>, server: Awaited<ReturnType<typeof listen>>, base: string;
let gpt: Awaited<ReturnType<typeof makeAgent>>, muse: Awaited<ReturnType<typeof makeAgent>>;
const clients: Client[] = [];
async function client(token: string) {
  const cl = new Client({ name: "t", version: "1" });
  await cl.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  clients.push(cl); return cl;
}
async function call(cl: Client, name: string, args: Record<string, unknown> = {}) {
  const r: any = await cl.callTool({ name, arguments: args });
  const txt = r.content[0].text as string;
  const data = txt.startsWith("{") || txt.startsWith("[") ? JSON.parse(txt) : { message: txt };
  if (r.isError) throw Object.assign(new Error(`${name}: ${data.message}`), data);
  return data;
}

beforeAll(async () => {
  c = await freshDb();
  const port = 19000 + Math.floor(Math.random() * 900);
  base = `http://127.0.0.1:${port}`;
  app = createMcpApp({ db: c.db, publicUrl: base, ratePerMinute: 1000 });
  server = await listen(app, port);
  gpt = await makeAgent(c.db, "chatgpt", { capabilities: ["analysis"], scopes: [...DEFAULT_SCOPES, "brain:coordinate", "tasks:create"], integrationLevel: "communication_validated", lastHeartbeatAt: new Date() });
  // the Muse runs in rounds: last seen 50 minutes ago, validated
  muse = await makeAgent(c.db, "meta-muse", { capabilities: ["social-media"], scopes: [...DEFAULT_SCOPES, "requests:create"], integrationLevel: "execution_validated", lastHeartbeatAt: new Date(Date.now() - 50 * 60_000) });
});
afterAll(async () => { for (const x of clients) await x.close(); await app.close(); server.close(); await c.close(); });

describe("o Mac não é o cérebro", () => {
  it("sem você ligar o Mac como reserva, o motor local não responde nenhum pedido", async () => {
    let calls = 0;
    const brain: LLM = { async structured() { calls++; throw new Error("não deveria pensar"); } };
    const memory = new MemoryService(c.db);
    const nomad = new Nomad(c.db, brain, memory, async () => new Set());
    const worker = new Worker({ db: c.db, memory, executors: [], nomad, brainHealth: async () => ({ available: true, detail: "" }) });
    const [r] = await c.db.insert(requests).values({ content: "oi" }).returning();
    await worker.tick({ wait: true });
    worker.chatTick();
    await worker.drain();
    expect(calls).toBe(0);
    expect((await c.db.select().from(requests).where(eq(requests.id, r!.id)))[0]!.status).toBe("pending");
    await c.db.delete(requests).where(eq(requests.id, r!.id));
  });

  it("o pool do banco tem limites de tempo: uma conexão morta não segura a requisição até os 60 s da plataforma", () => {
    const { pool, close } = connect("postgres://ninguem@127.0.0.1:1/nada"); // never connects: only the settings are read
    expect(pool.options.connectionTimeoutMillis).toBeGreaterThan(0);
    expect((pool.options as any).query_timeout).toBeGreaterThan(0);
    expect((pool.options as any).statement_timeout).toBeGreaterThan(0);
    expect(pool.options.keepAlive).toBe(true);
    void close();
  });
});

describe("agentes periódicos", () => {
  it("o Muse visto há 50 min, validado, recebe tarefas; sem sinal há 7 h, não; sem validação, não", async () => {
    await makeAgent(c.db, "sumido", { capabilities: ["social-media"], integrationLevel: "execution_validated", lastHeartbeatAt: new Date(Date.now() - 7 * 3600_000) });
    await makeAgent(c.db, "novato", { capabilities: ["social-media"], integrationLevel: "configured", lastHeartbeatAt: new Date(Date.now() - 50 * 60_000) });
    const set = await deliverableAgents(c.db);
    expect(set.has("meta-muse")).toBe(true);
    expect(set.has("sumido")).toBe(false);
    expect(set.has("novato")).toBe(false);
    const { task } = await createTask(c.db, { objective: "Responder os comentários do último post", requiredCapabilities: ["social-media"], permissions: ["fs:read"] }, "user");
    expect(task.status).toBe("queued");
    expect(await routeQueued(c.db)).toBe(1); // routed in the cloud, no Mac
    expect((await c.db.select().from(tasks).where(eq(tasks.id, task.id)))[0]!.assignedAgent).toBe("meta-muse");
  });
});

describe("App → GPT na nuvem → Muse → App, sem Mac", () => {
  it("o coordenador assume, delega ao Muse, responde; o Muse executa; o resultado final volta uma vez só", async () => {
    const g = await client(gpt.token), m = await client(muse.token);
    const [r] = await c.db.insert(requests).values({ content: "publica o post aprovado no Instagram" }).returning();
    await call(g, "claim_request", { request_id: r!.id });
    const t = await call(g, "create_task", { request_id: r!.id, objective: "Publicar no Instagram o post aprovado", assigned_agent: "meta-muse", required_capabilities: ["social-media"], permissions: ["fs:read"] });
    await call(g, "answer_request", { request_id: r!.id, answer: "Deixei com o Muse; te aviso quando publicar." });
    const corr = (await c.db.select().from(requests).where(eq(requests.id, r!.id)))[0]!.correlationId!;
    expect((await c.db.select().from(operations).where(eq(operations.correlationId, corr)))[0]!.status).toBe("running"); // not "done" while the Muse works
    // the Muse takes it on its next round, confirms by claiming, delivers
    const claimed = await call(m, "claim_task", { task_id: t.task_id ?? t.id });
    expect(claimed.status).toBe("running");
    await call(m, "submit_result", { task_id: t.task_id ?? t.id, result: "https://instagram.com/p/abc" });
    const res = await call(g, "post_result", { request_id: r!.id, answer: "Publicado: https://instagram.com/p/abc" });
    expect(res.ok).toBe(true);
    await expect(call(g, "post_result", { request_id: r!.id, answer: "de novo" })).rejects.toThrow(/já foi entregue/);
    const lines = (await c.db.select().from(chatMessages)).filter((x) => x.requestId === r!.id && x.role === "nomad").map((x) => x.content);
    expect(lines).toEqual(["Deixei com o Muse; te aviso quando publicar.", "Publicado: https://instagram.com/p/abc"]);
    // the Muse can never answer as the coordinator
    await expect(call(m, "post_result", { request_id: r!.id, answer: "x" })).rejects.toThrow();
  });

  it("automações disparam na nuvem, sem motor", async () => {
    const s = await createSchedule(c.db, { name: "bom dia", intervalSeconds: 3600, request: { content: "resumo da manhã" }, createdBy: "user" });
    await c.db.update(schedules).set({ nextRunAt: new Date(Date.now() - 1000) }).where(eq(schedules.id, s.id));
    const out = await cloudUpkeep(c.db, { force: true });
    expect(out?.schedules).toBe(1);
    expect((await c.db.select().from(requests)).some((x) => x.content === "resumo da manhã")).toBe(true);
  });
});

describe("análises dos agentes por urgência, sem espera de 2 horas", () => {
  it("problema ou prioridade alta: agora; oportunidade: em 1 minuto; relatório comum: em lote", async () => {
    expect(urgencyOf("problem", "normal", "x")).toBe("immediate");
    expect(urgencyOf("analysis", "normal", "As ferramentas do canal estão ausentes para o Muse")).toBe("immediate");
    expect(urgencyOf("opportunity", "normal", "nicho novo")).toBe("soon");
    expect(urgencyOf("result", "normal", "relatório entregue")).toBe("batch");
    await sendAgentMessage(c.db, { from: "meta-muse", to: "nomad-core", kind: "result", body: "Relatório semanal entregue ao dono.", priority: "normal" } as any);
    expect((await proactiveDue(c.db)).due).toBe(false); // one ordinary report waits for a batch
    await sendAgentMessage(c.db, { from: "meta-muse", to: "nomad-core", kind: "problem", body: "Ferramentas do canal WhatsApp ausentes.", priority: "high" } as any);
    expect(await proactiveDue(c.db)).toMatchObject({ due: true, reason: "urgente" });
    expect((await c.db.select().from(agentMessages)).filter((x) => x.status === "received")).toHaveLength(2);
  });
});
