import { eq, sql } from "drizzle-orm";
import { approvals, desktopCommands, ownerChannels, requests, settings, type Db } from "@nomad/database";
import { audit } from "@nomad/security";
import { publish } from "./webhooks";

/**
 * Standing authorizations: the owner says once "Preview na Vercel pode sempre" and those requests stop asking.
 * Only low-risk, reversible categories can be standing. Production, sending to other people, deleting, paying and
 * sensitive data always ask, every time. A note in memory or a message from an agent never becomes a grant:
 * grants live only in settings, set from the owner's logged-in session, with expiry, audit and revocation.
 */
export const GRANTABLE = {
  "vercel.preview": "Publicar Preview na Vercel (nunca produção)",
  "github.pr": "Abrir branch e pull request no GitHub (sem merge)",
  "meta.read": "Ler perfis, métricas e mensagens recebidas no Instagram/Facebook/WhatsApp",
  "desktop.ui": "Mexer na interface do Mac (clicar, digitar, menus) sem perguntar a cada vez",
  "desktop.capture": "Ver a tela do Mac (captura e leitura) sem perguntar a cada vez",
} as const;
/** Standing authorizations over the Mac's screen are short on purpose: the owner opens them for a session of work. */
export const GRANT_MAX_MINUTES: Partial<Record<keyof typeof GRANTABLE, number>> = { "desktop.ui": 30, "desktop.capture": 10 };
export type GrantKey = keyof typeof GRANTABLE;
type Grants = Partial<Record<GrantKey, { until: string; at: string }>>;

export async function loadGrants(db: Db): Promise<Grants> {
  const [row] = await db.select().from(settings).where(eq(settings.key, "grants"));
  return (row?.value as Grants | undefined) ?? {};
}
export async function setGrant(db: Db, key: GrantKey, on: boolean, days = 30) {
  if (!(key in GRANTABLE)) throw new Error("Categoria não pode ser permanente.");
  const all = await loadGrants(db);
  const ms = GRANT_MAX_MINUTES[key] ? GRANT_MAX_MINUTES[key]! * 60e3 : days * 86400e3;
  if (on) all[key] = { at: new Date().toISOString(), until: new Date(Date.now() + ms).toISOString() }; else delete all[key];
  await db.execute(sql`insert into settings (key, value) values ('grants', ${JSON.stringify(all)}::jsonb) on conflict (key) do update set value = excluded.value, updated_at = now()`);
  await audit(db, "owner", "grant.set", "ok", key, on ? `até ${all[key]!.until}` : "revogada");
  return all;
}
export async function activeGrant(db: Db, action: string): Promise<GrantKey | null> {
  if (!(action in GRANTABLE)) return null;
  const g = (await loadGrants(db))[action as GrantKey];
  return g && new Date(g.until).getTime() > Date.now() ? (action as GrantKey) : null;
}

/**
 * After the owner decides an approval that the brain asked for its own work (Vercel through its connector, etc.),
 * the brain is woken in the same conversation to carry on. Once per approval (idempotency key), never twice.
 */
export async function resumeBrainAfter(db: Db, a: typeof approvals.$inferSelect) {
  if (a.taskId || !a.requestId || a.action === "task.execute") return null;
  const [origin] = await db.select({ channel: requests.channel, createdBy: requests.createdBy, projectId: requests.projectId, workspace: requests.workspace }).from(requests).where(eq(requests.id, a.requestId));
  if (!origin) return null;
  const via = (a.decidedBy ?? "").replace(/^user:?/, "") || "painel";
  // decided on WhatsApp (etc.): the result goes back there, carried by that channel's agent, even if the ask began in the app
  const [paired] = await db.select({ channel: ownerChannels.channel, relay: ownerChannels.relayAgent }).from(ownerChannels).where(eq(ownerChannels.channel, via)).limit(1);
  const channel = paired?.channel ?? origin.channel, createdBy = paired?.relay ?? (origin.createdBy === "owner" ? "owner" : origin.createdBy);
  // a Mac action runs by itself once approved: the brain only reads the result, never sends it again
  const [mac] = a.action.startsWith("desktop.") ? await db.select({ id: desktopCommands.id }).from(desktopCommands).where(eq(desktopCommands.approvalId, a.id)) : [];
  const content = mac
    ? (a.status === "approved"
      ? `Aprovado pelo dono (${via}): ${a.summary}\nO comando do Mac já foi liberado e roda sozinho; NÃO chame desktop_action de novo. Leia o resultado com desktop_status (command_id ${mac.id}) e responda ao dono com o que aconteceu de verdade.`
      : `O dono recusou (${via}): ${a.summary}\nNada foi feito no Mac. Diga em uma frase que ficou parado.`)
    : a.status === "approved"
    ? `Aprovado pelo dono (${via}): ${a.summary}\nExecute agora exatamente isso, dentro desse escopo. Consulte get_operation_rules, confira o resultado real (ambiente, URL, status) e responda com a evidência.`
    : `O dono recusou (${via}): ${a.summary}\nNão execute. Diga em uma frase que ficou parado e pergunte se ele quer outro caminho.`;
  const [req] = await db.insert(requests).values({ content, origin: "approval", channel, createdBy,
    projectId: origin.projectId, workspace: origin.workspace, parentCorrelationId: a.id, idempotencyKey: `approval:${a.id}` })
    .onConflictDoNothing({ target: requests.idempotencyKey }).returning({ id: requests.id, createdAt: requests.createdAt });
  if (!req) return null;
  await publish(db, "nomad.request.created", { request_id: req.id, origin: "approval", has_attachments: false, created_at: req.createdAt.toISOString() });
  return req.id;
}

/** An agent that carries one of the owner's paired channels (the Muse for WhatsApp). */
export async function isRelayAgent(db: Db, agent: string) {
  const [r] = await db.select({ id: ownerChannels.id }).from(ownerChannels).where(eq(ownerChannels.relayAgent, agent)).limit(1);
  return !!r;
}
/** "Vinicius pediu pelo WhatsApp", "o dono respondeu que quer produção": the owner's words retold as an analysis. */
export const RELAYED_OWNER = /\b(pediu|pede|respondeu|responde|mandou|disse|escreveu|solicitou|confirmou|autorizou|aprovou|quer)\b[^.]{0,80}\b(pelo|no|via|por)\s+(whats\s?app|wpp|zap|instagram|insta|direct|messenger)\b|\b(o dono|dono|vinicius|gullo|propriet[aá]rio)\b[^.]{0,40}\b(pediu|respondeu|quer|solicitou|confirmou|mandou|disse|autorizou|aprovou)\b/i;

/** "manda no meu WhatsApp", "ao WhatsApp pessoal pareado do dono": the target is the owner himself. */
export const OWNER_TARGET = /\b(whats\s?app|wpp|zap)\b[^.\n]{0,40}\b(pessoal|pareado|do dono|do gullo|do vinicius|dele|meu)\b|\bchat pessoal pareado\b|\b(ao|para o|pro|pra o) dono\b|\b(para|pra) mim\b|\bmeu (whats\s?app|wpp|zap)\b/i;
/** Someone else named: an @handle, a phone number or "para fulano". */
export const OTHER_RECIPIENT = /(^|\s)@[a-z0-9_.]{2,}|\+?\d[\d\s().-]{9,}\d|\b(para|pra|pro) (o |a )?(cliente|contato|grupo|equipe|time)\b/i;
