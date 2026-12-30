import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentMessages, agents, tasks } from "@nomad/database";
import { MemoryService } from "@nomad/memory";
import { claimTask, createTask, decideProactive, getTask, missingCapability, proactiveFeed, rerouteForCapability, sendAgentMessage } from "@nomad/orchestrator";
import { Nomad, type LLM, type StructuredRequest } from "@nomad/core";
import { freshDb, makeAgent } from "./helpers";

/** A brain double that answers the triage with whatever the test sets. */
class TriageLLM implements LLM {
  calls: StructuredRequest<unknown>[] = [];
  decide: (ids: string[]) => unknown = (ids) => ({ items: ids.map((id) => ({ message_id: id, decision: "analyzed", reply: "Ok.", task: null })) });
  async structured<T>(r: StructuredRequest<T>) {
    this.calls.push(r);
    const ids = [...r.input.matchAll(/message_id=([0-9a-f-]{36})/g)].map((m) => m[1]!);
    return r.schema.parse(this.decide(ids)) as T;
  }
}

let c: Awaited<ReturnType<typeof freshDb>>, llm: TriageLLM, nomad: Nomad;
beforeAll(async () => {
  c = await freshDb();
  await makeAgent(c.db, "chatgpt", { capabilities: ["analysis"] });
  await makeAgent(c.db, "meta-muse", { capabilities: ["research", "internet"] });
  await makeAgent(c.db, "codex", { mode: "local_cli", capabilities: ["code", "files"] });
  llm = new TriageLLM();
  nomad = new Nomad(c.db, llm, new MemoryService(c.db), async () => new Set(["meta-muse", "codex"]));
});
afterAll(async () => { await c.close(); });

describe("análises espontâneas dos agentes", () => {
  it("chega como Recebido, sem duplicar o mesmo texto e sem esconder o histórico depois de lido", async () => {
    const a = await sendAgentMessage(c.db, { from: "meta-muse", to: "chatgpt", body: "Verificação das 10:50: funil do Amor Revelado com 12 visitas." });
    const again = await sendAgentMessage(c.db, { from: "meta-muse", to: "chatgpt", body: "Verificação das 11:50: funil do Amor Revelado com 12 visitas." });
    expect(again).toEqual({ id: a.id, duplicate: true }); // só o horário mudou
    const [m] = await c.db.select().from(agentMessages).where(eq(agentMessages.id, a.id));
    expect(m).toMatchObject({ status: "received", kind: "analysis", priority: "normal" });
    // the coordinator reads its mailbox: the history must stay
    await c.db.update(agentMessages).set({ readAt: new Date() }).where(eq(agentMessages.toAgent, "chatgpt"));
    expect((await proactiveFeed(c.db)).some((x) => x.id === a.id)).toBe(true);
  });

  it("mensagem entre agentes comuns não entra na fila do coordenador", async () => {
    const m = await sendAgentMessage(c.db, { from: "meta-muse", to: "codex", body: "oi codex" });
    const [row] = await c.db.select().from(agentMessages).where(eq(agentMessages.id, m.id));
    expect(row!.status).toBe("");
  });

  it("revisa em lote só quando vale a pena e não responde \"sem novidades\" de volta", async () => {
    process.env.NOMAD_TRIAGE_BATCH = "3";
    expect(await nomad.triageProactive()).toBe(0); // 1 relatório comum, recente: espera juntar (um bloqueio seria revisado na hora)
    await sendAgentMessage(c.db, { from: "meta-muse", to: "chatgpt", body: "Rodada concluída; vale revisar o registro antigo de tarefas." });
    await sendAgentMessage(c.db, { from: "meta-muse", to: "chatgpt", body: "O registro de agentes mistura identidades." });
    const before = (await c.db.select().from(agentMessages).where(eq(agentMessages.kind, "coordinator_reply"))).length;
    expect(await nomad.triageProactive()).toBe(3);
    expect(llm.calls.at(-1)!.purpose).toBe("triage");
    const rows = await c.db.select().from(agentMessages).where(eq(agentMessages.fromAgent, "meta-muse"));
    expect(rows.filter((r) => r.status === "analyzed")).toHaveLength(3);
    expect((await c.db.select().from(agentMessages).where(eq(agentMessages.kind, "coordinator_reply"))).length).toBe(before);
  });

  it("converte em tarefa só com agente capaz, e a tarefa espera a aprovação do dono", async () => {
    const ok = await sendAgentMessage(c.db, { from: "meta-muse", to: "chatgpt", body: "Vale checar a página pública de preços.", priority: "high", kind: "opportunity" });
    llm.decide = (ids) => ({ items: ids.map((id) => ({ message_id: id, decision: "converted", reply: "Vou pedir a checagem.", task: { objective: "Checar a página pública de preços", capabilities: ["internet"], agent: null } })) });
    expect(await nomad.triageProactive()).toBe(1);
    const [m] = await c.db.select().from(agentMessages).where(eq(agentMessages.id, ok.id));
    expect(m!.status).toBe("converted");
    const t = await getTask(c.db, m!.generatedTaskId!);
    expect(t.status).toBe("waiting_approval");
    expect(t.requiredCapabilities).toEqual(["internet"]);
    // the sender hears back, and that reply is never reviewed again (no ping-pong)
    const [reply] = await c.db.select().from(agentMessages).where(eq(agentMessages.kind, "coordinator_reply"));
    expect(reply).toMatchObject({ fromAgent: "nomad-core", toAgent: "meta-muse", status: "" });

    const nobody = await sendAgentMessage(c.db, { from: "meta-muse", to: "chatgpt", body: "Alguém precisa editar o vídeo de lançamento.", priority: "high" });
    llm.decide = (ids) => ({ items: ids.map((id) => ({ message_id: id, decision: "converted", reply: "Precisa de vídeo.", task: { objective: "Editar o vídeo", capabilities: ["audiovisual"], agent: null } })) });
    await nomad.triageProactive();
    const [n] = await c.db.select().from(agentMessages).where(eq(agentMessages.id, nobody.id));
    expect(n).toMatchObject({ status: "deferred", generatedTaskId: null });
    expect(n!.coordinatorReply).toMatch(/Sem agente com: audiovisual/);
  });

  it("falha do cérebro devolve os itens para a fila, intactos", async () => {
    const m = await sendAgentMessage(c.db, { from: "meta-muse", to: "chatgpt", body: "Problema urgente no checkout.", priority: "high", kind: "problem" });
    llm.decide = () => { throw new Error("limite"); };
    await expect(nomad.triageProactive()).rejects.toThrow("limite");
    const [row] = await c.db.select().from(agentMessages).where(eq(agentMessages.id, m.id));
    expect(row).toMatchObject({ status: "received", processedBy: null });
  });

  it("uma decisão não é registrada duas vezes", async () => {
    const [row] = await c.db.select().from(agentMessages).where(eq(agentMessages.status, "analyzed")).limit(1);
    await expect(decideProactive(c.db, "chatgpt", { id: row!.id, decision: "declined", reply: "não" })).rejects.toThrow(/já foi decidida/);
  });

  it("limite por hora impede um agente de inundar o coordenador", async () => {
    await makeAgent(c.db, "falante", { capabilities: [] });
    let refused = false;
    for (let i = 0; i < 40 && !refused; i++) await sendAgentMessage(c.db, { from: "falante", to: "chatgpt", body: `assunto ${i} ${"x".repeat(i)}` }).catch(() => { refused = true; });
    expect(refused).toBe(true);
  });
});

describe("roteamento por capacidade", () => {
  it("lê o motivo da falha: sem rede vira internet", () => {
    expect(missingCapability("Este executor não concede: network.")).toBe("internet");
    expect(missingCapability("Este executor não concede: shell, network.")).toBe("code-execution");
    expect(missingCapability("getaddrinfo ENOTFOUND painel.exemplo.com")).toBe("internet");
    expect(missingCapability("erro de sintaxe")).toBeNull();
  });

  it("executor sem rede devolve a tarefa à fila exigindo internet, uma vez só, e só um agente com rede a pega", async () => {
    const { task } = await createTask(c.db, { objective: "Abrir o painel", assignedAgent: "codex", requiredCapabilities: ["code"] }, "user");
    await c.db.update(tasks).set({ status: "assigned" }).where(eq(tasks.id, task.id));
    const codex = (await c.db.select().from(agents).where(eq(agents.slug, "codex")))[0]!;
    const got = await claimTask(c.db, { slug: "codex", capabilities: codex.capabilities, allProjects: true, projectIds: [] }, { onlyAssigned: true });
    expect(got!.id).toBe(task.id);
    const back = await rerouteForCapability(c.db, task.id, "codex", "internet", "sem rede");
    expect(back).toMatchObject({ status: "queued", assignedAgent: null, requiredCapabilities: ["code", "internet"] });
    expect(await claimTask(c.db, { slug: "codex", capabilities: codex.capabilities, allProjects: true, projectIds: [] })).toBeNull();
    await c.db.update(agents).set({ capabilities: ["code", "internet"] }).where(eq(agents.slug, "meta-muse"));
    const muse = await claimTask(c.db, { slug: "meta-muse", capabilities: ["code", "internet"], allProjects: true, projectIds: [] });
    expect(muse!.id).toBe(task.id);
  });
});
