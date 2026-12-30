import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { events, requests, tasks } from "@nomad/database";
import { assessDepth, isSmallTalk } from "@nomad/core";
import { bottleneck, createTask, perfStats, recordPerf, sameSpecifics, similar } from "@nomad/orchestrator";
import { wakeKey } from "@nomad/shared/wake";
import { freshDb, makeAgent } from "./helpers";

let c: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => { c = await freshDb(); });
afterAll(async () => { await c.close(); });

describe("raciocínio proporcional, sem chamada extra de modelo", () => {
  it("cumprimento é rápido e não busca memória; estratégia pensa mais; ligação é rápida", () => {
    expect(assessDepth("oi")).toBe("quick");
    expect(isSmallTalk("bom dia!")).toBe(true);
    expect(isSmallTalk("oi, qual é meu projeto principal?")).toBe(false); // a question needs memory
    expect(assessDepth("monte uma estratégia de funil para a LandingPro e compare com a DRB")).toBe("deep");
    expect(assessDepth("cria uma tarefa pro Muse mandar o relatório")).toBe("normal");
    expect(assessDepth("e aí, tudo certo?", { voice: true })).toBe("quick");
    expect(assessDepth("o que acha disso", { images: true })).toBe("normal");
  });
});

describe("tarefas externas duplicadas", () => {
  it("o mesmo envio pedido de novo em minutos entra na tarefa aberta; mensagens diferentes não", async () => {
    await makeAgent(c.db, "muse", { capabilities: ["social-media"], scopes: ["tasks:execute", "tasks:read"] });
    const base = { assignedAgent: "muse", requiredCapabilities: ["social-media"], permissions: ["send_external" as const] };
    const a = await createTask(c.db, { ...base, objective: "Preparar e enviar ao WhatsApp do Gullo um relatório semanal das conversas, estratégias e decisões da semana" }, "orchestrator");
    const b = await createTask(c.db, { ...base, objective: "Reunir as conversas e estratégias da semana e enviar um relatório ao WhatsApp do Gullo, com decisões" }, "orchestrator");
    expect(b.duplicate).toBe(true);
    expect(b.task.id).toBe(a.task.id);
    const x = await createTask(c.db, { ...base, objective: "Enviar ao WhatsApp do Gullo a mensagem: reunião às 15h" }, "orchestrator");
    const y = await createTask(c.db, { ...base, objective: "Enviar ao WhatsApp do Gullo a mensagem: reunião às 16h" }, "orchestrator");
    expect(y.duplicate).toBe(false);
    expect(y.task.id).not.toBe(x.task.id);
    expect((await c.db.select().from(tasks)).length).toBe(3);
    expect(similar("a b c", "x y z")).toBe(0);
    expect(sameSpecifics('mande "oi"', 'mande "olá"')).toBe(false);
  });
});

describe("diagnóstico de latência com números reais", () => {
  it("calcula mediana e p95 por etapa e aponta o gargalo", async () => {
    for (const ms of [100, 120, 130, 140, 4000]) await recordPerf(c.db, "mcp", ms);
    for (const ms of [20, 25, 30]) await recordPerf(c.db, "db", ms);
    const now = Date.now();
    for (const s of [3, 4, 30]) await c.db.insert(requests).values({ content: "x", status: "answered", createdAt: new Date(now - 60_000), claimedAt: new Date(now - 59_000), updatedAt: new Date(now - 59_000 + s * 1000) });
    await c.db.insert(events).values({ type: "voice.turn", actor: "owner", payload: { tts_first_byte_ms: 400, total_ms: 2500, end_of_speech_ms: 850 } });
    const stats = await perfStats(c.db);
    const get = (k: string) => stats.find((s) => s.component === k)!;
    expect(get("mcp").n).toBe(5);
    expect(get("mcp").p50).toBe(130);
    expect(get("db").p95).toBeGreaterThanOrEqual(29);
    expect(get("gpt").n).toBe(3);
    expect(get("tts").p50).toBe(400);
    const worst = bottleneck(stats);
    expect(worst?.component).toBe("gpt"); // 30 s at p95 against a 6 s budget beats the MCP's 4 s against 1.5 s
  });
  it("o sinal de acordar usa uma chave derivada, nunca a URL do banco", () => {
    const k = wakeKey("postgres://u:senha@host/db");
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(k).not.toContain("senha");
    expect(wakeKey("")).toBe("");
  });
});
