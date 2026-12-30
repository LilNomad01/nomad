import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { events, queuePolls, tasks } from "@nomad/database";
import { claimTask, completeTask, failTask, recoverStale, watcherStats } from "@nomad/orchestrator";
import { freshDb, makeAgent } from "./helpers";
let c: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => { c = await freshDb(); await makeAgent(c.db, "meta-muse", { capabilities: ["social-media"] }); });
afterAll(async () => { await c.close(); });
const muse = { slug: "meta-muse", capabilities: ["social-media"], allProjects: true, projectIds: [] };
const newTask = async (extra: Partial<typeof tasks.$inferInsert> = {}) =>
  (await c.db.insert(tasks).values({ objective: "Ler os seguidores de @gulloxv (somente leitura)", correlationId: crypto.randomUUID(), createdBy: "chatgpt", assignedAgent: "meta-muse", status: "assigned", requiredCapabilities: ["social-media"], ...extra }).returning())[0]!;

describe("vigia da fila do Muse", () => {
  it("duas sessões disputando: só uma pega, e a outra não consegue entregar nem renovar", async () => {
    const t = await newTask();
    const [a, b] = await Promise.all([claimTask(c.db, muse, { taskId: t.id, onlyAssigned: true, session: "A" }), claimTask(c.db, muse, { taskId: t.id, onlyAssigned: true, session: "B" })]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const winner = a ? "A" : "B", loser = a ? "B" : "A";
    await expect(completeTask(c.db, t.id, "meta-muse", "999", { session: loser })).rejects.toThrow(/Outra sessão/);
    const done = await completeTask(c.db, t.id, "meta-muse", "1.234 seguidores", { session: winner, evidence: "instagram.com/gulloxv às 05:50" });
    expect(done.status).toBe("completed");
    expect(done.evidence).toContain("instagram.com");
    expect(done.seenAt).not.toBeNull();
  });
  it("envio externo já confirmado nunca é repetido por um retry", async () => {
    const t = await newTask({ permissions: ["send_external"] });
    await claimTask(c.db, muse, { taskId: t.id, onlyAssigned: true, session: "A" });
    await c.db.insert(events).values({ type: "task.delivery", actor: "meta-muse", taskId: t.id, payload: { status: "sent" } });
    const after = await failTask(c.db, t.id, "meta-muse", "caiu a conexão", true, "A");
    expect(after.status).toBe("blocked");
  });
  it("lease vencido de tarefa que podia enviar mensagem para para conferência, não reexecuta", async () => {
    const t = await newTask({ permissions: ["send_external"] });
    await claimTask(c.db, muse, { taskId: t.id, onlyAssigned: true, session: "A", leaseSeconds: 1 });
    await c.db.update(tasks).set({ leaseExpiresAt: new Date(Date.now() - 1000) }).where(eq(tasks.id, t.id));
    await recoverStale(c.db);
    const [row] = await c.db.select().from(tasks).where(eq(tasks.id, t.id));
    expect(row!.status).toBe("blocked");
  });
  it("monitoramento ativo só com consultas reais e intervalo medido", async () => {
    expect((await watcherStats(c.db)).active).toBe(false);
    const now = Date.now();
    for (const ago of [60, 45, 30, 15]) await c.db.insert(queuePolls).values({ agentSlug: "meta-muse", sessionKey: "A", tool: "list_tasks", at: new Date(now - ago * 1000) });
    const w = await watcherStats(c.db);
    expect(w.active).toBe(true);
    expect(Math.round(w.intervalS!)).toBe(15);
    expect(w.polls24h).toBe(4);
  });
});

import { createMcpApp } from "../apps/mcp-server/src/server";
import { settings } from "@nomad/database";
import { heartbeat, watchPending, watchRequest } from "@nomad/orchestrator";
describe("rota pública sim/não e lease por execução", () => {
  it("pending só com tarefa executável, sem expor nada e sem alterar tarefas", async () => {
    await c.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.assignedAgent, "meta-muse"));
    await new Promise((r) => setTimeout(r, 2100)); // past the 2 s cache
    expect(await watchPending(c.db, "meta-muse")).toBe(false);
    const t = await newTask();
    await new Promise((r) => setTimeout(r, 2100));
    const before = (await c.db.select().from(tasks).where(eq(tasks.id, t.id)))[0]!;
    expect(await watchPending(c.db, "meta-muse")).toBe(true);
    const after = (await c.db.select().from(tasks).where(eq(tasks.id, t.id)))[0]!;
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
  });
  it("12 por minuto por origem; a 13ª é recusada com 429", async () => {
    const outs = [];
    for (let i = 0; i < 13; i++) outs.push((await watchRequest(c.db, "meta-muse", "203.0.113.9")).status);
    expect(outs.filter((s) => s === 200)).toHaveLength(12);
    expect(outs.at(-1)).toBe(429);
    expect((await watchRequest(c.db, "meta-muse", "203.0.113.10")).status).toBe(200); // another origin is not punished
  });
  it("execução antiga não entrega depois que outra assumiu; repetir o mesmo resultado não duplica", async () => {
    const t = await newTask();
    const first = (await claimTask(c.db, muse, { taskId: t.id, onlyAssigned: true, session: "A" }))!;
    await failTask(c.db, t.id, "meta-muse", "caiu", true, "A", first.leaseId!); // back to the queue
    await c.db.update(tasks).set({ availableAt: new Date() }).where(eq(tasks.id, t.id));
    const second = (await claimTask(c.db, muse, { taskId: t.id, onlyAssigned: true, session: "A" }))!;
    expect(second.leaseId).not.toBe(first.leaseId);
    expect((await heartbeat(c.db, t.id, "meta-muse", 300, "A", first.leaseId!)).alive).toBe(false);
    await expect(completeTask(c.db, t.id, "meta-muse", "velho", { session: "A", leaseId: first.leaseId! })).rejects.toMatchObject({ reason: "lease_expired" });
    const a = await completeTask(c.db, t.id, "meta-muse", "1.234", { session: "A", leaseId: second.leaseId! });
    const b = await completeTask(c.db, t.id, "meta-muse", "1.234", { session: "A", leaseId: second.leaseId! });
    expect(b.finishedAt!.getTime()).toBe(a.finishedAt!.getTime());
  });
  it("rota desligada responde 503, nunca pending=false", async () => {
    const app = createMcpApp({ db: c.db, publicUrl: "http://localhost" } as any);
    await c.db.insert(settings).values({ key: "watch", value: { enabled: false } });
    const res = await app.handle(new Request("http://localhost/api/watch/meta-muse"), "198.51.100.1");
    expect(res.status).toBe(503);
    expect(await res.json()).not.toHaveProperty("pending");
    const other = await app.handle(new Request("http://localhost/api/watch/chatgpt"), "198.51.100.1");
    expect(other.status).toBe(404);
  });
});
