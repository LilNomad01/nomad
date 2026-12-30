import { and, eq } from "drizzle-orm";
import { agents, type Db } from "@nomad/database";
import { DEFAULT_SCOPES, type Scope } from "@nomad/security";

type Def = Omit<typeof agents.$inferInsert, "scopes"> & { scopes?: Scope[] };

/** Catalogue of known agents. Everything starts as "not_configured": only a real test raises the level. */
export const CATALOG: Def[] = [
  { slug: "claude-code", name: "Claude Code", provider: "Anthropic", mode: "local_cli", capabilities: ["code","architecture","debugging","refactoring","code-analysis","integrations","testing"],
    authMethod: "Login do Claude Code no seu Mac (assinatura Claude)", supportsDirect: true, supportsExternalTrigger: true,
    limitations: "Roda só onde o worker está. Executado em modo restrito: sem Bash e sem rede.", knownCosts: "Usa o limite da assinatura Claude." },
  { slug: "codex", name: "Codex", provider: "OpenAI", mode: "local_cli", capabilities: ["code","debugging","code-review","testing","validation","technical-execution"],
    authMethod: "Login do Codex no seu Mac com a conta ChatGPT", supportsDirect: true, supportsExternalTrigger: true,
    limitations: "Cada execução pede aprovação: não há confirmação de que o sandbox limite a leitura à pasta autorizada.", knownCosts: "Usa o limite da assinatura ChatGPT." },
  { slug: "publisher", name: "Publicador", provider: "NOMAD", mode: "local_cli", capabilities: ["publicar","github","vercel","cloud-ops","internet"],
    authMethod: "Logins do GitHub (gh) e da Vercel que já existem no seu Mac", supportsDirect: true,
    limitations: "Sem IA: só publica uma pasta de ~/NOMAD-projetos no GitHub (repositório privado novo, ou branch nova) e na Vercel (preview; produção só se pedida). Sempre com a sua aprovação. Precisa do Mac ligado.", knownCosts: "Nenhum: usa os planos que você já tem." },
  { slug: "claude-app", name: "Claude (app)", provider: "Anthropic", mode: "mcp_pull", capabilities: ["writing","analysis","strategy"], authMethod: "Conector MCP da sua conta Claude (OAuth)",
    limitations: "É o conector NOMAD comum da conta Claude: qualquer conversa do Claude usa esta identidade. O Duet tem a dele pelo conector NOMAD Duet. Só age quando você pede numa conversa." },
  { slug: "claude-duet", name: "Claude Duet", provider: "Anthropic", mode: "mcp_pull", capabilities: ["errands","follow-up","monitoring"], authMethod: "Conector \"NOMAD Duet\" na conta Claude (…/mcp/duet, OAuth, identidade claude-duet)",
    limitations: "Age nos check-ins do próprio Duet (a cada poucas horas) ou quando você fala com ele: o NOMAD não tem como acordá-lo de fora (não há gatilho oficial). Os conectores da conta são compartilhados por todo o Claude, então a identidade vem do conector NOMAD Duet, não de uma prova de que é o app Duet." },
  { slug: "chatgpt", name: "ChatGPT", provider: "OpenAI", mode: "mcp_pull", capabilities: ["strategy","writing","analysis","research"], authMethod: "Servidor MCP customizado no ChatGPT web (OAuth)",
    limitations: "Não é acionável de fora. Segundo a OpenAI, no plano Pro o MCP customizado é só leitura; escrita exige Business ou Enterprise." },
  { slug: "openai-dots", name: "OpenAI Dots (N.O.M.A.D.)", provider: "OpenAI", mode: "mcp_pull", capabilities: ["errands","follow-up","monitoring","research"], authMethod: "Plugin MCP customizado do ChatGPT (OAuth)",
    limitations: "Usa os plugins da sua conta ChatGPT; escrever no NOMAD depende do plano permitir. Não há como acioná-lo de fora." },
  { slug: "codex-cloud", name: "Codex na nuvem", provider: "OpenAI", mode: "github", capabilities: ["code","code-review","testing","debugging","validation","github"],
    authMethod: "Codex cloud ligado ao GitHub na sua conta ChatGPT; o NOMAD chama @codex numa issue com o seu token do GitHub", supportsAsync: true,
    limitations: "Só funciona no repositório escolhido, ligado ao Codex (chatgpt.com/codex → ambiente). Entrega por pull request; o NOMAD lê a resposta na issue.", knownCosts: "Usa o limite do Codex do seu plano ChatGPT." },
  { slug: "claude-cloud", name: "Claude Code na nuvem", provider: "Anthropic", mode: "routine", capabilities: ["code","architecture","integrations","refactoring","testing","github","research"],
    authMethod: "Tarefa agendada do Claude Code na nuvem só com gatilho de API (/fire, token guardado selado no servidor) + conector \"NOMAD Cloud\" (OAuth, identidade claude-cloud)", supportsAsync: true, supportsExternalTrigger: true,
    limitations: "Recurso em research preview da Anthropic: 30 disparos por hora por tarefa agendada e 100 por conta; cada disparo abre uma sessão nova na nuvem, que assume a tarefa pelo MCP. Precisa da tarefa agendada e do conector NOMAD Cloud criados na sua conta Claude.",
    knownCosts: "Usa o limite da sua assinatura Claude, como uma sessão do Claude Code na nuvem. Sem API de inferência." },
  { slug: "meta-muse", name: "Meta Muse", provider: "Meta", mode: "mcp_pull", capabilities: ["social-media","errands","research"], authMethod: "Custom Connector (OAuth)",
    limitations: "Conector customizado é criado pelo próprio Muse; Meta não revisa. Sem API de acionamento documentada para o app." },
];

/**
 * What each agent can really do. "declared" = the provider documents it but no task here proved it yet;
 * "verified" = a finished task needed it; "none" = blocked (the local CLIs run without network on purpose).
 * Signing in to a page that needs the owner's password is "none" for everyone: no agent holds those sessions.
 */
const N = "none" as const, D = "declared" as const, V = "verified" as const;
export const ABILITY_SEED: Record<string, Record<string, "verified" | "declared" | "none">> = {
  "claude-code": { internet: N, web: N, "authenticated-web": N, "code-execution": N, files: V, github: N, vercel: N, database: N, audiovisual: N, "local-ops": N, "cloud-ops": N },
  codex: { internet: N, web: N, "authenticated-web": N, "code-execution": N, files: V, github: D, vercel: N, database: N, audiovisual: N, "local-ops": N, "cloud-ops": N },
  "claude-app": { internet: D, web: N, "authenticated-web": N, "code-execution": D, files: N, github: N, vercel: N, database: N, audiovisual: N, "local-ops": N, "cloud-ops": N },
  "claude-duet": { internet: D, web: N, "authenticated-web": N, "code-execution": N, files: N, github: N, vercel: N, database: N, audiovisual: N, "local-ops": N, "cloud-ops": N },
  chatgpt: { internet: D, web: D, "authenticated-web": N, "code-execution": D, files: N, github: N, vercel: N, database: N, audiovisual: N, "local-ops": N, "cloud-ops": N },
  "openai-dots": { internet: D, web: D, "authenticated-web": N, "code-execution": N, files: N, github: N, vercel: N, database: N, audiovisual: N, "local-ops": N, "cloud-ops": N },
  "meta-muse": { internet: D, web: N, "authenticated-web": N, "code-execution": N, files: N, github: N, vercel: N, database: N, audiovisual: D, "local-ops": N, "cloud-ops": N },
};

export async function seedAgents(db: Db) {
  for (const def of CATALOG) await db.insert(agents).values({ ...def, scopes: def.scopes ?? DEFAULT_SCOPES, supportsAsync: true })
    // descriptive text follows the current version; permissions, capabilities and evidence are never overwritten
    .onConflictDoUpdate({ target: agents.slug, set: { name: def.name, authMethod: def.authMethod ?? "", limitations: def.limitations ?? "", knownCosts: def.knownCosts ?? "" } });
  // claude-cloud is started by its official trigger now (was: @claude on a GitHub issue). Mode is a fact of the
  // integration, so it follows the catalog here; nothing else of the agent (scopes, evidence) is touched.
  await db.update(agents).set({ mode: "routine", supportsExternalTrigger: true }).where(and(eq(agents.slug, "claude-cloud"), eq(agents.mode, "github")));
  // abilities: filled once (never overwrites a proof), and the usable ones join the capabilities used for routing
  for (const [slug, seed] of Object.entries(ABILITY_SEED)) {
    const [a] = await db.select({ abilities: agents.abilities, capabilities: agents.capabilities }).from(agents).where(eq(agents.slug, slug));
    if (!a) continue;
    const abilities = { ...seed, ...a.abilities };
    const usable = Object.entries(abilities).filter(([, v]) => v !== "none").map(([k]) => k);
    await db.update(agents).set({ abilities, capabilities: [...new Set([...a.capabilities, ...usable])] }).where(eq(agents.slug, slug));
  }
}
export async function getAgent(db: Db, slug: string) {
  const [a] = await db.select().from(agents).where(eq(agents.slug, slug));
  return a ?? null;
}
