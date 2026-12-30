/** Owner-only administration from the terminal. */
import { createInterface } from "node:readline/promises";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { parse as parseToml } from "smol-toml";
import { agents, approvals, connect, projects, sessions, users } from "@nomad/database";
import { AGENT_SCOPES, hashPassword, issueToken, revokeAgentTokens } from "@nomad/security";
import { decideApproval, seedAgents } from "@nomad/orchestrator";
import { defaultExecutors } from "@nomad/connectors";
import { addCodexServer } from "./codex-config";

const [cmd, a, b] = process.argv.slice(2);
const usage = `Uso: pnpm nomad <comando>
  init <email>               cria o usuário dono e o catálogo de agentes (senha via NOMAD_PASSWORD ou pergunta)
  senha                      troca a senha de entrada no app e encerra as sessões abertas
  token <agente> [dias]      emite token estático para o agente
  revoke <agente>            revoga todos os tokens do agente
  grant|ungrant <agente> <escopo>   ajusta permissões (ex.: tasks:create, memory:write)
  agents                     lista agentes e nível de integração
  doctor                     testa os executores locais
  approvals                  lista aprovações pendentes
  approve|reject <id>        decide uma aprovação
  project <slug> <nome>      cria um projeto
  codex-config <url>         adiciona o NOMAD ao ~/.codex/config.toml com backup e validação`;

if (cmd === "codex-config") {
  if (!a) throw new Error("Informe a URL do MCP.");
  const path = join(process.env.CODEX_HOME || join(homedir(), ".codex"), "config.toml");
  const before = existsSync(path) ? readFileSync(path, "utf8") : "";
  const after = addCodexServer(before, a, parseToml);
  if (after === before) console.log("Já configurado; nada alterado.");
  else {
    if (before) { const bak = `${path}.nomad-backup-${Date.now()}`; copyFileSync(path, bak); console.log(`Backup: ${bak}`); }
    writeFileSync(path, after);
    console.log(`Atualizado: ${path}\nExporte o token antes de abrir o Codex: export NOMAD_CODEX_TOKEN="..."`);
  }
  process.exit(0);
}
if (!cmd) { console.log(usage); process.exit(0); }

const { db, close } = connect();
const agentBySlug = async (slug?: string) => {
  const [row] = await db.select().from(agents).where(eq(agents.slug, slug ?? ""));
  if (!row) throw new Error(`Agente não encontrado: ${slug}`);
  return row;
};
switch (cmd) {
  case "init": {
    if (!a) throw new Error("Informe o e-mail.");
    let password = process.env.NOMAD_PASSWORD;
    if (!password) { const rl = createInterface({ input: process.stdin, output: process.stdout }); password = await rl.question("Senha (mín. 12 caracteres, ficará visível): "); rl.close(); }
    const [existing] = await db.select().from(users);
    if (existing) console.log(`Usuário já existe (${existing.email}); mantido.`);
    else await db.insert(users).values({ email: a.toLowerCase(), passwordHash: await hashPassword(password) });
    await seedAgents(db);
    console.log("NOMAD inicializado.");
    break;
  }
  case "senha": {
    const [owner] = await db.select().from(users);
    if (!owner) throw new Error("Nenhum usuário. Rode o instalador primeiro.");
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const password = (await rl.question(`Nova senha para ${owner.email} (mín. 12 caracteres, ficará visível): `)).trim(); rl.close();
    if (password.length < 12) throw new Error("A senha precisa de pelo menos 12 caracteres.");
    await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, owner.id));
    await db.delete(sessions).where(eq(sessions.userId, owner.id));
    console.log(`Senha trocada. Entre com ${owner.email} e a senha nova.`);
    break;
  }
  case "token": console.log(await issueToken(db, (await agentBySlug(a)).id, { ttlSeconds: Number(b || 90) * 86400, label: "cli" })); break;
  case "revoke": await revokeAgentTokens(db, (await agentBySlug(a)).id); console.log("Tokens revogados."); break;
  case "grant": case "ungrant": {
    const x = await agentBySlug(a);
    if (!(AGENT_SCOPES as readonly string[]).includes(b ?? "")) throw new Error(`Escopos válidos: ${AGENT_SCOPES.join(", ")}`);
    const scopes = cmd === "grant" ? [...new Set([...x.scopes, b!])] : x.scopes.filter((s) => s !== b);
    await db.update(agents).set({ scopes }).where(eq(agents.id, x.id));
    // existing tokens keep their original scope list; a new token is needed to receive a new scope
    console.log(cmd === "grant" ? "Concedido. Emita um token novo (ou reconecte via OAuth)." : "Removido. Vale imediatamente.");
    break;
  }
  case "agents": for (const x of await db.select().from(agents)) console.log(`${x.slug.padEnd(14)} ${x.integrationLevel.padEnd(24)} ${x.lastTestAt?.toISOString() ?? "nunca testado"}`); break;
  case "doctor": for (const e of defaultExecutors()) { const h = await e.health(); console.log(`${h.available ? "OK " : "-- "} ${e.slug}: ${h.detail.replace(/\s+/g, " ").slice(0, 160)}`); } break;
  case "approvals": for (const x of await db.select().from(approvals).where(eq(approvals.status, "pending"))) console.log(`\n${x.id}  [pedido por ${x.requestedBy}]\n${x.summary}`); break;
  case "approve": case "reject": await decideApproval(db, a!, cmd === "approve", "user"); console.log("Decisão registrada."); break;
  case "project": { const [p] = await db.insert(projects).values({ slug: a!, name: b || a! }).returning(); console.log(p!.id); break; }
  default: console.log(usage);
}
await close();
