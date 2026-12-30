import { createHash, randomInt } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { approvals, channelPairings, chatMessages, ownerChannels, requests, settings, tasks, type Db } from "@nomad/database";
import { NomadError, approvalCode, approvalIntent, redact } from "@nomad/shared";
import { publish } from "./webhooks";
import { decideApproval, ringRemoteWake } from "./tasks";
import { audit } from "@nomad/security";

export const CHANNELS = ["whatsapp", "instagram", "messenger", "facebook"] as const;
export type Channel = (typeof CHANNELS)[number];
/** Agent hops allowed in a chain (owner → GPT → Muse → GPT is 1 hop of agent-opened request). */
export const MAX_HOP = 2;
const RATE = { perTenMinutes: 12, open: 3 };

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
/** One spelling per address: WhatsApp keeps digits only; handles lose the @ and case. */
export function normalizeAddress(channel: string, address: string) {
  const a = address.trim();
  return channel === "whatsapp" ? a.replace(/\D/g, "").replace(/^0+/, "") : a.toLowerCase().replace(/^@/, "");
}

/** A one-time code shown in the logged-in app. Typed by the owner in the channel, it proves that address is the owner. */
export async function createPairing(db: Db, channel: Channel) {
  const code = String(randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  await db.insert(channelPairings).values({ codeHash: sha(`${channel}:${code}`), channel, expiresAt });
  return { code, expiresAt };
}

export async function pairChannel(db: Db, agent: string, p: { channel: Channel; code: string; address: string; label?: string }) {
  const address = normalizeAddress(p.channel, p.address);
  if (address.length < 3) throw new NomadError("invalid", "Endereço do canal inválido.");
  // wrong guesses are capped: a code has 6 digits, 5 tries per 10 minutes per agent is not a way to brute force it
  const fails = await db.execute(sql`select count(*)::int as n from audit_logs where actor = ${agent} and action = 'channel.pair' and outcome = 'denied' and created_at > now() - interval '10 minutes'`);
  if ((fails.rows[0] as { n: number }).n >= 5) throw new NomadError("forbidden", "Muitas tentativas de pareamento. Gere um código novo no app daqui a 10 minutos.");
  const [used] = await db.update(channelPairings).set({ usedAt: new Date() })
    .where(and(eq(channelPairings.codeHash, sha(`${p.channel}:${p.code.trim()}`)), isNull(channelPairings.usedAt), gt(channelPairings.expiresAt, new Date()))).returning();
  if (!used) {
    await db.execute(sql`insert into audit_logs (actor, action, outcome, target) values (${agent}, 'channel.pair', 'denied', ${p.channel})`);
    throw new NomadError("forbidden", "Código inválido ou vencido. Gere outro em Ajustes → Canais.");
  }
  const [row] = await db.insert(ownerChannels).values({ channel: p.channel, address, label: (p.label ?? "").slice(0, 80), relayAgent: agent })
    .onConflictDoUpdate({ target: [ownerChannels.channel, ownerChannels.address], set: { relayAgent: agent, verifiedAt: new Date(), label: (p.label ?? "").slice(0, 80) } }).returning();
  await db.execute(sql`insert into audit_logs (actor, action, outcome, target) values (${agent}, 'channel.pair', 'ok', ${p.channel})`);
  return row!;
}

export type ChannelRequestInput = { channel: Channel; sender: string; message: string; message_id: string; conversation_ref?: string; parent_task_id?: string; project_id?: string | null };

/**
 * An agent opens a request for the owner, from a channel. Only a paired owner address is accepted (never a third
 * party in the same app), the same channel message counts once, the agent cannot flood the queue, and a chain of
 * agents asking agents stops after MAX_HOP.
 */
export async function createChannelRequest(db: Db, agent: string, p: ChannelRequestInput) {
  const sender = normalizeAddress(p.channel, p.sender);
  const [owner] = await db.select().from(ownerChannels).where(and(eq(ownerChannels.channel, p.channel), eq(ownerChannels.address, sender)));
  if (!owner) throw new NomadError("forbidden", "Este remetente não está pareado como dono. Só o dono abre pedidos; peça a ele para gerar um código em Ajustes → Canais e mandar \"parear <código>\".");
  if (owner.relayAgent !== agent) throw new NomadError("forbidden", `Este endereço foi pareado pelo agente ${owner.relayAgent}, não por você.`);
  const key = `${agent}:${p.channel}:${p.message_id.slice(0, 200)}`;
  const [dup] = await db.select().from(requests).where(eq(requests.idempotencyKey, key));
  if (dup) return { request: dup, duplicate: true };

  let hop = 1, parentCorrelationId: string | null = null;
  if (p.parent_task_id) {
    const [t] = await db.select().from(tasks).where(eq(tasks.id, p.parent_task_id));
    if (!t || t.assignedAgent !== agent) throw new NomadError("forbidden", "A tarefa de origem não é sua.");
    parentCorrelationId = t.correlationId;
    const [origin] = await db.select({ hop: requests.hop }).from(requests).where(eq(requests.correlationId, t.correlationId)).limit(1);
    hop = (origin?.hop ?? 0) + 1;
  }
  if (hop > MAX_HOP) throw new NomadError("conflict", `Limite de encadeamento entre agentes atingido (${MAX_HOP}). Responda com o que já tem em vez de abrir outro pedido.`);

  const recent = await db.execute(sql`select count(*) filter (where created_at > now() - interval '10 minutes')::int as recent,
      count(*) filter (where status in ('pending', 'thinking'))::int as open from requests where created_by = ${agent}`);
  const r = recent.rows[0] as { recent: number; open: number };
  if (r.recent >= RATE.perTenMinutes) throw new NomadError("rate_limited", "Muitos pedidos em 10 minutos. Espere as respostas antes de abrir outros.");
  if (r.open >= RATE.open) throw new NomadError("rate_limited", `Já existem ${r.open} pedidos seus esperando resposta. Use get_request neles antes de abrir outro.`);

  const content = redact(p.message.trim()).slice(0, 20_000);

  // the owner's yes/no to a pending approval is decided here, by the server, from the paired channel: never by an agent
  const decided = await approvalFromChannel(db, agent, p.channel, content);
  if (decided) {
    const [req] = await db.insert(requests).values({ content, origin: p.channel, channel: p.channel, createdBy: agent, sender, hop, parentCorrelationId,
      idempotencyKey: key, projectId: p.project_id ?? null, status: "answered", claimedBy: "nomad-approvals", claimedAt: new Date() }).onConflictDoNothing({ target: requests.idempotencyKey }).returning();
    if (!req) { const [again] = await db.select().from(requests).where(eq(requests.idempotencyKey, key)); return { request: again!, duplicate: true }; }
    await db.insert(chatMessages).values([{ role: "user", content, channel: p.channel, requestId: req.id }, { role: "nomad", content: decided, channel: p.channel, requestId: req.id }]);
    await db.update(ownerChannels).set({ lastUsedAt: new Date() }).where(eq(ownerChannels.id, owner.id));
    return { request: req, duplicate: false };
  }
  const row = await db.transaction(async (tx) => {
    const [req] = await tx.insert(requests).values({ content, origin: p.channel, channel: p.channel, createdBy: agent, sender, hop, parentCorrelationId,
      idempotencyKey: key, projectId: p.project_id ?? null }).onConflictDoNothing({ target: requests.idempotencyKey }).returning();
    if (!req) return null;
    await tx.insert(chatMessages).values({ role: "user", content, channel: p.channel, requestId: req.id });
    return req;
  });
  if (!row) { const [again] = await db.select().from(requests).where(eq(requests.idempotencyKey, key)); return { request: again!, duplicate: true }; }
  await db.update(ownerChannels).set({ lastUsedAt: new Date() }).where(eq(ownerChannels.id, owner.id));
  ringRemoteWake();
  await publish(db, "nomad.request.created", { request_id: row.id, origin: p.channel, has_attachments: false, created_at: row.createdAt.toISOString() });
  return { request: row, duplicate: false };
}

/** What the agent that opened a request may know about it: status, the answer, and progress of the work behind it. */
export async function requestView(db: Db, agent: string, id: string) {
  const [r] = await db.select().from(requests).where(eq(requests.id, id));
  if (!r || r.createdBy !== agent) throw new NomadError("not_found", "Pedido não encontrado entre os abertos por você.");
  const [answer] = await db.select({ content: chatMessages.content, at: chatMessages.createdAt }).from(chatMessages)
    .where(and(eq(chatMessages.requestId, r.id), eq(chatMessages.role, "nomad"))).orderBy(desc(chatMessages.createdAt)).limit(1);
  const work = r.correlationId ? await db.select({ id: tasks.id, status: tasks.status, agent: tasks.assignedAgent }).from(tasks).where(eq(tasks.correlationId, r.correlationId)) : [];
  const working = work.some((t) => !["completed", "failed", "cancelled", "blocked"].includes(t.status));
  return { request_id: r.id, status: r.status, final: r.status !== "pending" && r.status !== "thinking" && !working,
    ...(working ? { follow_up: "Há agentes trabalhando neste pedido: o resultado final chega depois como nova resposta (get_request de novo, ou o evento nomad.request.answered)." } : {}), answer: answer?.content ?? null, answered_at: answer?.at ?? null, error: r.status === "failed" ? r.error : null,
    brain: r.claimedBy, tasks: work, waiting_approval: work.filter((t) => t.status === "waiting_approval").length,
    note: r.status === "pending" ? "Na fila: nenhum cérebro pegou ainda (Mac dormindo e nenhum coordenador na nuvem, ou só demorando)." : undefined };
}

/** Waits up to `seconds` for an answer, checking once a second, so the agent can reply inside the same conversation turn. */
export async function waitForRequest(db: Db, agent: string, id: string, seconds: number) {
  const end = Date.now() + Math.min(25, Math.max(0, seconds)) * 1000;
  let v = await requestView(db, agent, id);
  while (Date.now() < end && (v.status === "pending" || v.status === "thinking")) {
    await new Promise((r) => setTimeout(r, 1000));
    v = await requestView(db, agent, id);
  }
  return v;
}

/** The agent that relayed the owner hears back without polling, if it listens for nomad.request.answered. */
export async function notifyAnswered(db: Db, requestId: string) {
  const [r] = await db.select({ createdBy: requests.createdBy, status: requests.status, channel: requests.channel }).from(requests).where(eq(requests.id, requestId));
  if (!r || r.createdBy === "owner") return;
  const to = r.createdBy;
  await publish(db, "nomad.request.answered", { request_id: requestId, status: r.status, channel: r.channel }, (slug) => slug === to);
}

export async function listOwnerChannels(db: Db) { return db.select().from(ownerChannels).orderBy(ownerChannels.channel); }
export async function unpairChannel(db: Db, id: string) { await db.delete(ownerChannels).where(eq(ownerChannels.id, id)); }


/**
 * "Pode enviar", "aprovo 7F3A", "cancela isso" from the owner's paired channel.
 * Trust: the channel was paired with a code shown in the logged-in app, and the relay agent is the one that paired it.
 * An operation that the relaying agent itself would execute is not approved through that same agent unless the owner
 * turned that on (Settings → Aprovações), because then the agent would be carrying its own permission.
 */
export async function approvalFromChannel(db: Db, agent: string, channel: string, text: string): Promise<string | null> {
  const pending = await db.select({ id: approvals.id, summary: approvals.summary, createdAt: approvals.createdAt, taskId: approvals.taskId, requestedBy: approvals.requestedBy })
    .from(approvals).where(and(eq(approvals.status, "pending"), gt(approvals.expiresAt, new Date())));
  const out = approvalIntent(text, pending, null);
  if (out.kind === "none") return null;
  if (out.kind === "say") return out.text;
  const [cfg] = await db.select().from(settings).where(eq(settings.key, "approvals"));
  const relaySelf = (cfg?.value as { relay_self?: boolean } | undefined)?.relay_self === true;
  const lines: string[] = [], released: string[] = [], follow: string[] = [];
  for (const id of out.ids) {
    const a = pending.find((x) => x.id === id)!;
    const [t] = a.taskId ? await db.select({ id: tasks.id, assignedAgent: tasks.assignedAgent }).from(tasks).where(eq(tasks.id, a.taskId)) : [];
    if (out.approve && !relaySelf && (t?.assignedAgent === agent || a.requestedBy === agent)) {
      lines.push(`"${a.summary.slice(0, 90)}" (${approvalCode(id)}) seria executada por ${agent}, o mesmo agente que trouxe esta resposta: aprove pelo app ou numa ligação. (Dá para liberar isso em Ajustes → Aprovações.)`);
      continue;
    }
    try {
      await decideApproval(db, id, out.approve, `user:${channel}`);
      await audit(db, "owner", "approval.decide", "ok", id, `${out.approve ? "aprovado" : "recusado"} (${channel} via ${agent})`);
      lines.push(`${out.approve ? "Aprovado" : "Recusado"}: ${a.summary.slice(0, 120)} (${approvalCode(id)}).`);
      if (out.approve && t?.assignedAgent === agent) released.push(t.id);
      // the brain carries on by itself in a follow-up request on this channel: tell the relay where the result comes
      const [next] = await db.select({ id: requests.id }).from(requests).where(eq(requests.idempotencyKey, `approval:${id}`)).limit(1);
      if (next) follow.push(next.id);
    } catch (e) { lines.push(`${approvalCode(id)}: ${(e as Error).message}`); }
  }
  // an agent that is in the conversation right now can take its released task immediately, no hourly routine needed
  if (released.length) lines.push(`Tarefa liberada para você: chame claim_task com task_id ${released.join(", ")} agora.`);
  if (follow.length) lines.push(`O NOMAD já está executando. Para entregar o resultado ao dono neste chat, chame get_request com request_id ${follow.join(", ")} e wait_seconds 25, e repita enquanto não vier final. Se a conversa acabar antes, o resultado chega por get_owner_messages.`);
  return lines.join("\n");
}
