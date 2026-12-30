import { describe, expect, it } from "vitest";
import { briefing, diagnose, spokenBriefing } from "../apps/web/lib/insights";

const now = Date.parse("2026-12-12T15:00:00Z");
const h = (n: number) => new Date(now - n * 3_600_000).toISOString();
const base = {
  agents: [{ slug: "meta-muse", name: "Meta Muse", mode: "mcp_pull", connection: "Execução periódica", why: "", cadence: { everyMs: 3_600_000 } }],
  tasks: [
    { id: "t1", objective: "Checar página de preços.", status: "waiting_approval", createdAt: h(30), updatedAt: h(30) },
    { id: "t2", objective: "Publicar o site.", status: "completed", createdAt: h(5), updatedAt: h(2), assignedAgent: "meta-muse" },
    { id: "t3", objective: "Abrir o painel.", status: "queued", createdAt: h(8), updatedAt: h(8) },
  ],
  approvals: [], requests: [], events: [], schedules: [], projects: [],
  proactive: [{ id: "m1", fromAgent: "meta-muse", kind: "problem", priority: "high", status: "received", body: "Pensamento proativo da Meta Muse: o checkout está fora do ar. Detalhes depois.", createdAt: h(1) }],
  engine: { online: true, cloudBrain: null, subscriptions: [] },
  obsidian: { configured: true, lastError: "GitHub respondeu 401 ao abrir o repositório x (token inválido ou expirado)" },
  limits: { executions: 80, conversations: 400, autonomous: 120 }, usage: { executions: 80, conversations: 3, autonomous: 1 },
};

describe("briefing e autodiagnóstico a partir do estado real", () => {
  it("monta as seções só com o que existe", () => {
    const b = Object.fromEntries(briefing(base, undefined, now).map((s) => [s.key, s]));
    expect(b.decisions!.items[0]!.text).toContain("Checar página de preços");
    expect(b.problems!.items.some((i) => i.text.includes("checkout está fora do ar"))).toBe(true);
    expect(b.priorities!.items).toHaveLength(1);
    expect(b.done!.items[0]!.text).toContain("Publicar o site");
    expect(b.agenda!.items).toHaveLength(0);
    expect(b.agenda!.empty).toMatch(/Calendário não conectado/);
    expect(spokenBriefing(briefing(base, ["decisions"], now), 9)).toMatch(/^Bom dia, chefe\. Decisões que dependem de você: 1\./);
  });
  it("diagnostica token inválido, limite atingido, tarefa parada e aprovação velha", () => {
    const d = diagnose(base, now).map((x) => x.key);
    expect(d).toEqual(expect.arrayContaining(["obsidian", "budget:executions", "stuck", "approvals", "cloud"]));
    expect(diagnose(base, now)[0]!.severity).toBe("error");
  });
  it("sem Mac e sem dot: diz que não há cérebro", () => {
    expect(diagnose({ ...base, engine: { online: false, cloudBrain: null, subscriptions: [] } }, now)[0]).toMatchObject({ key: "brain", severity: "error" });
  });
});
