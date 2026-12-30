import { describe, expect, it } from "vitest";
import { findCadence, agentState, coreState } from "../apps/web/lib/agent-state";

const now = Date.parse("2026-12-10T12:00:00Z");
const base = { mode: "local_cli", revokedAt: null, paused: false, integrationLevel: "not_configured", lastHeartbeatAt: null, localOk: null, localDetail: "", localCheckedAt: null,
  activeTokens: 0, lastMcpAt: null, engineOnline: true, running: 0, waiting: 0, blocked: 0, lastFailed: false };
const ago = (min: number) => new Date(now - min * 60_000);

describe("estados mostrados na interface", () => {
  it("um login MCP não faz o programa do Mac parecer pronto", () => {
    expect(agentState({ ...base, lastMcpAt: ago(1), activeTokens: 3 }, now)).toMatchObject({ connection: "Não configurado", work: "Indisponível" });
  });
  it("motor desligado derruba a disponibilidade", () => {
    expect(agentState({ ...base, localOk: true, localCheckedAt: ago(1), engineOnline: false }, now)).toMatchObject({ connection: "Sem comunicação recente", work: "Indisponível" });
  });
  it("motor em descanso: o teste do programa continua valendo até ele olhar de novo", () => {
    const checked = { ...base, localOk: true, localCheckedAt: ago(11) };
    expect(agentState(checked, now).connection).toBe("Sem comunicação recente");
    expect(agentState({ ...checked, localWindowMs: 19 * 60_000 }, now).connection).toBe("Autenticado");
  });
  it("agente MCP: conexão antiga não é presença", () => {
    const mcp = { ...base, mode: "mcp_pull" };
    // validated before, quiet now: available on demand, never shown as working
    expect(agentState({ ...mcp, lastMcpAt: ago(60) }, now)).toMatchObject({ connection: "Disponível sob demanda", work: "Aguardando tarefa" });
    expect(agentState({ ...mcp, activeTokens: 1 }, now).connection).toBe("Aguardando autenticação");
    expect(agentState({ ...mcp, lastMcpAt: ago(2) }, now)).toMatchObject({ connection: "Conectado e testado", work: "Disponível" });
    expect(agentState({ ...mcp, lastMcpAt: ago(2), revokedAt: ago(1) }, now).connection).toBe("Desconectado");
  });
  it("rotina periódica não é desconexão; atraso de verdade é", () => {
    const mcp = { ...base, mode: "mcp_pull" };
    // calls every hour (two calls per run), last run 40 min ago
    const times = [5, 4, 3, 2, 1].flatMap((h) => [ago(h * 60 - 20), ago(h * 60 - 21)]);
    const cadence = findCadence(times)!;
    expect(Math.round(cadence.everyMs / 60_000)).toBe(60);
    const s = agentState({ ...mcp, lastMcpAt: ago(40), cadence }, now);
    expect(s.connection).toBe("Execução periódica");
    expect(s.nextAt!.getTime() - cadence.lastAt.getTime()).toBe(cadence.everyMs);
    expect(agentState({ ...mcp, lastMcpAt: ago(200), cadence: { ...cadence, lastAt: ago(200) } }, now).connection).toBe("Sem comunicação recente");
    expect(findCadence([ago(3), ago(2), ago(1)])).toBeNull(); // someone working, not a routine
  });
  it("o núcleo só mostra atividade que existe", () => {
    const s = { speaking: false, listening: false, requests: [], tasks: [], approvals: 0, failedRecently: false };
    expect(coreState(s)).toBe("idle");
    expect(coreState({ ...s, requests: ["thinking"] })).toBe("thinking");
    expect(coreState({ ...s, tasks: ["running"], approvals: 1 })).toBe("executing");
    expect(coreState({ ...s, tasks: ["waiting_approval"], approvals: 1 })).toBe("waiting_approval");
  });
});

describe("conexão, disponibilidade e operação separadas", () => {
  const muse = { mode: "mcp_pull", revokedAt: null, paused: false, integrationLevel: "execution_validated", lastHeartbeatAt: new Date(Date.now() - 40 * 60_000),
    localOk: null, localDetail: "", localCheckedAt: null, activeTokens: 2, lastMcpAt: new Date(Date.now() - 40 * 60_000), engineOnline: false, running: 0, waiting: 0, blocked: 1, lastFailed: false,
    blockedTask: { id: "t1", objective: "Relatório semanal no WhatsApp", error: "Bloqueada pela Muse: faltou aprovação" } };
  it("uma tarefa bloqueada antiga não deixa o Muse inteiro bloqueado", () => {
    const s = agentState(muse);
    expect(s.link).toBe("Validado");
    expect(s.availability).toBe("Aguardando próxima consulta");
    expect(s.operation).toBe("Tarefa bloqueada");
    expect(s.operationWhy).toContain("Relatório semanal no WhatsApp");
    expect(s.operationWhy).toContain("faltou aprovação");
    expect(s.work).not.toBe("Pausado por você");
  });
  it("aguardando aprovação não é indisponível", () => {
    const s = agentState({ ...muse, blocked: 0, blockedTask: null, waiting: 1 });
    expect(s.availability).not.toBe("Indisponível");
    expect(s.operation).toBe("Aguardando aprovação");
  });
  it("visto há 2 min: disponível sob demanda; revogado: revogado", () => {
    expect(agentState({ ...muse, blocked: 0, lastHeartbeatAt: new Date(), lastMcpAt: new Date() }).availability).toBe("Disponível sob demanda");
    expect(agentState({ ...muse, revokedAt: new Date() }).link).toBe("Revogado");
  });
  it("executor do GitHub: disponível só com repositório e token salvos", () => {
    const base = { ...muse, slug: "codex-cloud", mode: "github", blocked: 0, blockedTask: null, lastHeartbeatAt: null, lastMcpAt: null, integrationLevel: "not_configured" };
    expect(agentState(base).availability).toBe("Indisponível");
    expect(agentState({ ...base, githubReady: true }).availability).toBe("Disponível sob demanda");
  });
});

describe("núcleo: Concluído só depois de um evento real", () => {
  const base = { speaking: false, listening: true, requests: [] as string[], tasks: [] as string[], approvals: 0, failedRecently: false };
  it("um instante de Concluído quando algo terminou; trabalho real e fala têm prioridade", () => {
    expect(coreState({ ...base, doneRecently: true })).toBe("done");
    expect(coreState({ ...base })).toBe("listening");
    expect(coreState({ ...base, doneRecently: true, speaking: true })).toBe("speaking");
    expect(coreState({ ...base, doneRecently: true, tasks: ["running"] })).toBe("executing");
    expect(coreState({ ...base, doneRecently: true, requests: ["thinking"] })).toBe("thinking");
  });
});
