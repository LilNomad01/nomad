import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "smol-toml";
import { approvals, schedules, tasks } from "@nomad/database";
import { MemoryService } from "@nomad/memory";
import { assignTask, cancelTask, claimTask, completeTask, createSchedule, createTask, decideApproval, failTask, getTask, heartbeat, recoverStale, tickSchedules } from "@nomad/orchestrator";
import { redact } from "@nomad/shared";
import { resolveWorkspace } from "@nomad/connectors";
import { addCodexServer } from "../scripts/codex-config";
import { login } from "@nomad/security";
import { OWNER, freshDb, makeAgent } from "./helpers";

let c: Awaited<ReturnType<typeof freshDb>>;
const who = (slug: string) => ({ slug, capabilities: ["code"], allProjects: true, projectIds: [] });
beforeAll(async () => { c = await freshDb(); for (const s of ["a", "b", "d", "e"].map((x) => `agente-${x}`)) await makeAgent(c.db, s); });
afterAll(() => c.close());
const mk = async (over: Record<string, unknown> = {}, by = "user") => (await createTask(c.db, { objective: "tarefa de teste", assignedAgent: "agente-a", ...over }, by)).task;
const clear = () => c.db.delete(tasks);
const later = (id: string) => c.db.update(tasks).set({ availableAt: new Date(0) }).where(eq(tasks.id, id));

describe("motor de tarefas", () => {
  it("duplicidade: mesma chave cria uma só tarefa, mesmo em paralelo", async () => {
    const r = await Promise.all([1, 2, 3, 4].map(() => createTask(c.db, { objective: "única", idempotencyKey: "x" }, "user")));
    expect(new Set(r.map((x) => x.task.id)).size).toBe(1);
    await clear();
  });
  it("concorrência: 5 claims simultâneos, um só vence", async () => {
    await mk();
    const r = await Promise.all([1, 2, 3, 4, 5].map(() => claimTask(c.db, who("agente-a"))));
    expect(r.filter(Boolean)).toHaveLength(1);
    await clear();
  });
  it("impede delegação circular, excesso de profundidade e ampliação de permissões", async () => {
    const root = await mk();
    const child = await mk({ assignedAgent: "agente-b", parentTaskId: root.id });
    await expect(mk({ assignedAgent: "agente-a", parentTaskId: child.id })).rejects.toThrow(/circular/);
    await expect(mk({ assignedAgent: "agente-d", parentTaskId: child.id, permissions: ["fs:write"] })).rejects.toThrow(/ampliar/);
    const g = await mk({ assignedAgent: "agente-d", parentTaskId: child.id });
    const gg = await mk({ assignedAgent: "agente-e", parentTaskId: g.id });
    await expect(mk({ assignedAgent: null, parentTaskId: gg.id })).rejects.toThrow(/Profundidade/);
    await clear();
  });
  it("aprovação obrigatória: não executa antes, executa depois; recusa cancela", async () => {
    const t = await mk({ permissions: ["fs:write"] });
    expect(t.status).toBe("waiting_approval");
    expect(await claimTask(c.db, who("agente-a"))).toBeNull();
    const [ap] = await c.db.select().from(approvals).where(eq(approvals.taskId, t.id));
    await decideApproval(c.db, ap!.id, true, "user");
    await expect(decideApproval(c.db, ap!.id, true, "user")).rejects.toThrow();
    expect((await claimTask(c.db, who("agente-a")))?.id).toBe(t.id);
    const u = await mk({ permissions: ["payment"] });
    const [ap2] = await c.db.select().from(approvals).where(eq(approvals.taskId, u.id));
    await decideApproval(c.db, ap2!.id, false, "user");
    expect((await getTask(c.db, u.id)).status).toBe("cancelled");
    await clear();
  });
  it("Codex sempre pede aprovação, inclusive quando é escolhido pelo roteador", async () => {
    await makeAgent(c.db, "codex", { mode: "local_cli" });
    expect((await mk({ assignedAgent: "codex" })).status).toBe("waiting_approval");
    const q = await mk({ assignedAgent: null });
    await assignTask(c.db, q, "codex");
    expect((await getTask(c.db, q.id)).status).toBe("waiting_approval");
    expect(await c.db.select().from(approvals).where(eq(approvals.taskId, q.id))).toHaveLength(1);
    await clear();
  });
  it("retries limitados e bloqueio de dependentes", async () => {
    const t = await mk({ maxAttempts: 2 });
    const dep = await mk({ correlationId: t.correlationId, dependencies: [t.id], priority: 10 });
    expect((await claimTask(c.db, who("agente-a")))?.id).toBe(t.id); // dependency not ready despite priority
    expect((await failTask(c.db, t.id, "agente-a", "boom")).status).toBe("assigned");
    await later(t.id);
    await claimTask(c.db, who("agente-a"));
    expect((await failTask(c.db, t.id, "agente-a", "boom")).status).toBe("failed");
    expect((await getTask(c.db, dep.id)).status).toBe("blocked");
    await clear();
  });
  it("reinício do worker: lease expirado é recuperado e o worker antigo não grava", async () => {
    const t = await mk();
    await claimTask(c.db, who("agente-a"), { leaseSeconds: -1 });
    expect((await recoverStale(c.db)).recovered).toBe(1);
    expect((await getTask(c.db, t.id)).status).toBe("assigned");
    await expect(completeTask(c.db, t.id, "agente-a", "tarde demais")).rejects.toThrow(/lease/);
    await clear();
  });
  it("cancelamento cascateia e o executor percebe pelo heartbeat", async () => {
    const t = await mk();
    await claimTask(c.db, who("agente-a"));
    const child = await mk({ assignedAgent: "agente-b", parentTaskId: t.id });
    await cancelTask(c.db, t.id, "user");
    expect((await heartbeat(c.db, t.id, "agente-a")).alive).toBe(false);
    expect((await getTask(c.db, child.id)).status).toBe("cancelled");
    await expect(completeTask(c.db, t.id, "agente-a", "x")).rejects.toThrow();
    await clear();
  });
  it("agendamento dispara uma única vez por janela", async () => {
    const s = await createSchedule(c.db, { name: "briefing", intervalSeconds: 3600, createdBy: "user", task: { objective: "Gerar briefing", assignedAgent: "agente-a" } });
    await c.db.update(schedules).set({ nextRunAt: new Date(Date.now() - 1000) }).where(eq(schedules.id, s.id));
    await Promise.all([tickSchedules(c.db), tickSchedules(c.db)]);
    expect(await c.db.select().from(tasks)).toHaveLength(1);
    await clear();
  });
});

describe("memória", () => {
  it("deduplica, versiona, busca por texto e vetor, e apaga de verdade", async () => {
    const vec = (t: string) => Array.from({ length: 1536 }, (_, i) => (i === (/carro|veículo|automóvel/.test(t) ? 0 : 1) ? 1 : 0));
    const m = new MemoryService(c.db, { embed: async (t) => vec(t) });
    const a = await m.store({ kind: "semantic", content: "O cliente prefere veículo elétrico", source: "t", createdBy: "user" });
    expect((await m.store({ kind: "semantic", content: "o cliente  prefere VEÍCULO elétrico", source: "t", createdBy: "user" })).deduplicated).toBe(true);
    expect((await m.search("owner", "carro"))[0]!.id).toBe(a.id); // no shared word: found by vector
    expect((await m.update(a.id, "O cliente prefere veículo híbrido", "owner")).version).toBe(2);
    await m.forget(a.id);
    expect(await m.search("owner", "híbrido")).toHaveLength(0);
  });
});

describe("proteções", () => {
  it("bloqueia o login após 10 senhas erradas, mesmo que a 11ª esteja certa", async () => {
    for (let i = 0; i < 10; i++) await expect(login(c.db, OWNER.email, "errada")).rejects.toThrow(/inválidas/);
    await expect(login(c.db, OWNER.email, OWNER.password)).rejects.toThrow(/Muitas tentativas/);
  });
  it("remove segredos antes de persistir", () => {
    expect(redact("chave sk-abcdefghijklmnopqrstuv e postgres://u:p@h/db")).toBe("chave [REDACTED] e [REDACTED]");
  });
  it("workspace: só o autorizado, nunca raiz nem projetos proibidos", () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "nomad-ws-")));
    const spaces = new Map([["ok", dir], ["raiz", "/"]]);
    expect(resolveWorkspace("ok", spaces)).toBe(dir);
    expect(() => resolveWorkspace("outro", spaces)).toThrow(/não autorizado/);
    expect(() => resolveWorkspace("raiz", spaces)).toThrow(/proibido/);
  });
  it("config.toml do Codex: preserva o existente e recusa TOML quebrado", () => {
    const original = `model = "x" # comentário\n\n[mcp_servers.crosswalk]\nurl = "https://mcp.crosswalk.to"\n`;
    const next = addCodexServer(original, "https://nomad.example.test/mcp", parse);
    expect(next.startsWith(original)).toBe(true);
    expect((parse(next) as any).mcp_servers.nomad.bearer_token_env_var).toBe("NOMAD_CODEX_TOKEN");
    expect(addCodexServer(next, "https://nomad.example.test/mcp", parse)).toBe(next);
    expect(() => addCodexServer(`model = "sem fechar\n`, "https://a.test/mcp", parse)).toThrow(/inválido/);
    expect(() => addCodexServer(original, "http://publico.test/mcp", parse)).toThrow(/https/);
  });
});
