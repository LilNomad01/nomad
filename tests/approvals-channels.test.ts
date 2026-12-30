import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { approvals, chatMessages, ownerChannels, settings, tasks } from "@nomad/database";
import { createApproval } from "@nomad/security";
import { createChannelRequest } from "@nomad/orchestrator";
import { approvalCode } from "@nomad/shared";
import { freshDb, makeAgent } from "./helpers";
let c: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => {
  c = await freshDb();
  await makeAgent(c.db, "meta-muse", { capabilities: ["social-media"] });
  await makeAgent(c.db, "chatgpt");
  await c.db.insert(ownerChannels).values({ channel: "whatsapp", address: "5511999999999", relayAgent: "meta-muse" });
});
afterAll(async () => { await c.close(); });
beforeEach(async () => { await c.db.update(approvals).set({ status: "expired" }).where(eq(approvals.status, "pending")); });

let n = 0;
const say = (message: string, sender = "+55 11 99999-9999", agent = "meta-muse") => createChannelRequest(c.db, agent, { channel: "whatsapp", sender, message, message_id: `m${++n}` } as any);
const waiting = async (agent: string, summary: string) => {
  const [t] = await c.db.insert(tasks).values({ objective: summary, correlationId: crypto.randomUUID(), createdBy: "chatgpt", assignedAgent: agent, status: "waiting_approval", requiredCapabilities: [] }).returning();
  const a = await createApproval(c.db, { action: "task.execute", summary, requestedBy: "chatgpt", taskId: t!.id });
  return { t: t!, a };
};
const answer = async (requestId: string) => (await c.db.select().from(chatMessages).where(eq(chatMessages.requestId, requestId))).find((m) => m.role === "nomad")?.content ?? "";

describe("aprovações pelo WhatsApp, registradas pelo servidor", () => {
  it("'pode publicar' aprova a única pendente, libera a tarefa e registra o canal, sem passar pelo GPT", async () => {
    const { t, a } = await waiting("codex-cloud", "Publicar o preview da landing na Vercel");
    const { request } = await say("pode publicar");
    expect(request.status).toBe("answered");
    expect(await answer(request.id)).toMatch(/Aprovado: Publicar o preview/);
    const [row] = await c.db.select().from(approvals).where(eq(approvals.id, a.id));
    expect(row).toMatchObject({ status: "approved", decidedBy: "user:whatsapp" });
    expect((await c.db.select().from(tasks).where(eq(tasks.id, t.id)))[0]!.status).toBe("assigned");
  });
  it("'cancela isso' recusa e cancela a tarefa", async () => {
    const { t } = await waiting("codex-cloud", "Apagar o projeto antigo");
    await say("cancela isso");
    expect((await c.db.select().from(tasks).where(eq(tasks.id, t.id)))[0]!.status).toBe("cancelled");
  });
  it("com duas pendentes pergunta qual; o código escolhe exatamente uma", async () => {
    const x = await waiting("codex-cloud", "Publicar preview A");
    const y = await waiting("codex-cloud", "Publicar preview B");
    expect(await answer((await say("pode publicar")).request.id)).toMatch(/Tem 2 aprovações pendentes/);
    await say(`aprovo ${approvalCode(y.a.id)}`);
    expect((await c.db.select().from(approvals).where(eq(approvals.id, y.a.id)))[0]!.status).toBe("approved");
    expect((await c.db.select().from(approvals).where(eq(approvals.id, x.a.id)))[0]!.status).toBe("pending");
  });
  it("o Muse não aprova pelo WhatsApp o que ele mesmo vai executar (a não ser que o dono libere), e um envio liberado vai direto pra ele", async () => {
    const { a, t } = await waiting("meta-muse", "Enviar DM 'oi' para @vorcarrinho");
    expect(await answer((await say("pode enviar")).request.id)).toMatch(/mesmo agente/);
    expect((await c.db.select().from(approvals).where(eq(approvals.id, a.id)))[0]!.status).toBe("pending");
    await c.db.insert(settings).values({ key: "approvals", value: { relay_self: true } });
    const msg = await answer((await say("pode enviar")).request.id);
    expect(msg).toMatch(/Aprovado/);
    expect(msg).toContain(`claim_task com task_id ${t.id}`);
    await c.db.delete(settings).where(eq(settings.key, "approvals"));
  });
  it("terceiro (não pareado) não aprova nada, e decisão repetida não vale de novo", async () => {
    const { a } = await waiting("codex-cloud", "Publicar preview C");
    await expect(say("pode publicar", "+55 11 98888-0000")).rejects.toThrow(/não está pareado/);
    await say("pode publicar");
    const again = await answer((await say("pode publicar")).request.id);
    expect(again).toMatch(/Não tem nada esperando|^$/);
    expect((await c.db.select().from(approvals).where(eq(approvals.id, a.id)))[0]!.status).toBe("approved");
  });
  it("mensagem normal segue para o GPT como pedido", async () => {
    await waiting("codex-cloud", "Publicar preview D");
    const { request } = await say("me fala o resumo das vendas de ontem");
    expect(request.status).toBe("pending");
  });
});
