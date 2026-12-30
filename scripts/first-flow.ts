/**
 * First REAL functional test (spec §21). Uses the real GPT (Codex signed in with ChatGPT) and a real local agent; it spends subscription limits, not money.
 * Creates a throwaway workspace, asks for a read-only analysis, waits for the worker pipeline and
 * checks that the agent's answer contains a code that only exists in that file.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { connect, operations, usageRecords, tasks } from "@nomad/database";
import { MemoryService } from "@nomad/memory";
import { ClaudeCodeExecutor, CodexExecutor } from "@nomad/connectors";
import { seedAgents } from "@nomad/orchestrator";
import { CodexBrain, Nomad } from "@nomad/core";
import { Worker, availability } from "../apps/worker/src/worker";

const { db, close } = connect();
await seedAgents(db);
const all = [new ClaudeCodeExecutor(), new CodexExecutor()];
const executors = [];
for (const e of all) { const h = await e.health(); console.log(`${e.slug}: ${h.available ? "disponível" : `indisponível (${h.detail.slice(0, 120)})`}`); if (h.available) executors.push(e); }
if (!executors.length) throw new Error("Instale e faça login no Claude Code ou no Codex antes.");

const dir = mkdtempSync(join(tmpdir(), "nomad-first-flow-"));
mkdirSync(join(dir, "docs"));
const secret = `NMD-${randomBytes(4).toString("hex").toUpperCase()}`;
writeFileSync(join(dir, "docs", "status.md"), `# Projeto de teste\nCódigo de verificação: ${secret}\nPendência: escrever o README.\n`);

const brain = new CodexBrain(db);
const ready = await brain.health();
if (!ready.available) throw new Error(`O cérebro (Codex) não está pronto: ${ready.detail}`);
const memory = new MemoryService(db);
const worker0 = new Worker({ db, memory, executors, workspaces: new Map() });
await worker0.tick(); // records which CLIs answer, so routing can count on them
const nomad = new Nomad(db, brain, memory, availability(db, executors));
const worker = new Worker({ db, memory, executors, nomad, workspaces: new Map([["first-flow", dir]]) });

const step = (n: number, t: string) => console.log(`\n[${n}] ${t}`);
step(1, "Solicitação do usuário");
const r = await nomad.handle("Delegue a um agente de código: leia os arquivos da pasta autorizada e me diga o código de verificação e a pendência do projeto.", { workspace: "first-flow" });
step(2, `Interpretação do GPT: ${r.reply}`);
if (!r.correlationId) throw new Error("O GPT respondeu direto e não delegou.");
step(3, `Tarefas criadas: ${r.tasks.map((t) => t.id).join(", ")}`);
step(4, `Delegadas para: ${r.tasks.map((t) => t.assignedAgent).join(", ")}`);

let op;
for (let i = 0; i < 200; i++) {
  await worker.tick();
  [op] = await db.select().from(operations).where(eq(operations.correlationId, r.correlationId));
  if (op && ["done", "failed"].includes(op.status)) break;
  await new Promise((res) => setTimeout(res, 3000));
}
const done = await db.select().from(tasks).where(eq(tasks.correlationId, r.correlationId));
step(5, `Execução: ${done.map((t) => `${t.assignedAgent}=${t.status}${t.error ? ` (${t.error})` : ""}`).join(", ")}`);
step(6, `Resultado: ${done.map((t) => t.result).join("\n")}`);
const usage = (await Promise.all(done.map((t) => db.select().from(usageRecords).where(eq(usageRecords.taskId, t.id))))).flat();
step(7, `Registrado no banco: ${done.length} tarefa(s), ${usage.length} registro(s) de uso`);
step(8, `Validação do GPT: operação ${op?.status}`);
step(9, `Resposta consolidada: ${op?.answer}`);
const recalled = await memory.search("owner", "código de verificação do projeto de teste");
// codex tasks wait for the owner: approve in the app (or `pnpm nomad approvals`) while this runs
step(10, `Recuperado pela memória: ${recalled.some((m) => m.content.includes(secret)) ? "sim" : "NÃO"}`);
const passed = op?.status === "done" && done.some((t) => t.result?.includes(secret)) && recalled.some((m) => m.content.includes(secret));
console.log(`\n${passed ? "APROVADO" : "REPROVADO"} (workspace descartável: ${dir})`);
await close();
process.exit(passed ? 0 : 1);
