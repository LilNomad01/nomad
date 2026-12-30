import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { chatMessages, ownerChannels, tasks, type Db } from "@nomad/database";
import { NomadError } from "@nomad/shared";
import { audit } from "@nomad/security";
import { createTask, emit } from "./tasks";

/**
 * Messages to the owner HIMSELF on his paired chat (category B: results, links, notices, reports).
 * One row = one message. It reaches him exactly once, by whichever way comes first:
 *  - inside a conversation the relay agent is already in (create_request / get_request / get_owner_messages), or
 *  - as a notify_owner task in the relay agent's queue (seen by its routine or watcher; no approval: the pairing is
 *    the owner's standing authorization, see owner_channels.direct_delivery).
 * The hand-over is atomic: a message given in the conversation closes its task first, and a claimed task is never
 * also given in the conversation. A message whose delivery is uncertain is never sent again by guess.
 */
const KEY = (id: string) => `owner_msg:${id}`;
const urls = (t: string) => [...t.matchAll(/https?:\/\/[^\s)"'”»]+/g)].map((m) => m[0].replace(/[.,;:!?]+$/, "").replace(/\/$/, "").toLowerCase());

export async function directChannel(db: Db, channel: string) {
  const [c] = await db.select().from(ownerChannels).where(and(eq(ownerChannels.channel, channel), eq(ownerChannels.directDelivery, true))).limit(1);
  return c ?? null;
}

/** A notice from the brain to the owner: deduplicated (same text or same link to the same chat in 30 min is one). */
export async function notifyOwner(db: Db, channel: string, text: string, requestId?: string | null, by = "chatgpt") {
  const paired = await directChannel(db, channel);
  if (!paired) throw new NomadError("forbidden", `Nenhum ${channel} do dono pareado com entrega direta liberada.`, "no_direct_channel");
  const recent = await db.select({ id: chatMessages.id, content: chatMessages.content }).from(chatMessages)
    .where(and(eq(chatMessages.role, "nomad"), eq(chatMessages.channel, channel), sql`${chatMessages.createdAt} > now() - interval '30 minutes'`));
  const mine = urls(text), clean = (t: string) => t.trim().replace(/\s+/g, " ");
  const twin = recent.find((m) => clean(m.content) === clean(text) || (mine.length > 0 && mine.every((u) => urls(m.content).includes(u))));
  if (twin) return { message_id: twin.id, duplicate: true };
  const [m] = await db.insert(chatMessages).values({ role: "nomad", content: text, channel, requestId: requestId ?? null }).returning({ id: chatMessages.id });
  await queueDelivery(db, m!.id, channel, text, paired.relayAgent, by);
  return { message_id: m!.id, duplicate: false };
}

async function queueDelivery(db: Db, messageId: string, channel: string, text: string, relay: string, by: string) {
  const { task, duplicate } = await createTask(db, {
    objective: `Entregar ao dono, no ${channel} pessoal pareado, uma mensagem do NOMAD`,
    context: `Texto exato (envie uma vez, sem mudar e sem repetir o link na sua própria resposta):\n${text}`,
    assignedAgent: relay, permissions: ["notify_owner"], requiredCapabilities: [], priority: 8, idempotencyKey: KEY(messageId),
    expectedOutput: "Enviado ao dono uma única vez; message_id do WhatsApp se aparecer.",
  } as any, by);
  // the same link/notice is already on its way (or delivered) in another task: this copy is not sent again
  if (duplicate && task.idempotencyKey !== KEY(messageId)) {
    await db.update(chatMessages).set({ deliveredAt: new Date() }).where(and(eq(chatMessages.id, messageId), isNull(chatMessages.deliveredAt)));
    await audit(db, by, "owner_msg.duplicate_suppressed", "ok", messageId, task.id);
  }
}

/** NOMAD lines on an outside channel that nobody picked up within a minute (the relay stopped waiting): queue them. */
export async function queueUndelivered(db: Db) {
  const rows = await db.execute(sql`
    select m.id, m.channel, m.content, oc.relay_agent from chat_messages m
    join owner_channels oc on oc.channel = m.channel and oc.direct_delivery
    where m.role = 'nomad' and m.delivered_at is null and m.created_at < now() - interval '60 seconds' and m.created_at > now() - interval '3 days'
      and not exists (select 1 from tasks t where t.idempotency_key = 'owner_msg:' || m.id::text)
    order by m.created_at limit 10`);
  let n = 0;
  for (const r of rows.rows as { id: string; channel: string; content: string; relay_agent: string }[]) { await queueDelivery(db, r.id, r.channel, r.content, r.relay_agent, "nomad"); n++; }
  return n;
}

/** Hands waiting messages to the relay agent inside a conversation, closing their queued task first (never both). */
export async function takeOwnerMessages(db: Db, agent: string, opts: { exceptRequest?: string; limit?: number } = {}) {
  const chans = (await db.select({ channel: ownerChannels.channel }).from(ownerChannels).where(and(eq(ownerChannels.relayAgent, agent), eq(ownerChannels.directDelivery, true)))).map((c) => c.channel);
  if (!chans.length) return [];
  const waiting = await db.select().from(chatMessages).where(and(eq(chatMessages.role, "nomad"), isNull(chatMessages.deliveredAt), inArray(chatMessages.channel, chans),
    sql`${chatMessages.createdAt} > now() - interval '3 days'`, opts.exceptRequest ? sql`${chatMessages.requestId} is distinct from ${opts.exceptRequest}::uuid` : undefined))
    .orderBy(chatMessages.createdAt).limit(opts.limit ?? 10);
  const out: { message_id: string; channel: string; text: string; request_id: string | null; at: Date }[] = [];
  for (const m of waiting) {
    const ok = await db.transaction(async (tx) => {
      const [t] = await tx.select({ id: tasks.id, status: tasks.status }).from(tasks).where(eq(tasks.idempotencyKey, KEY(m.id))).for("update");
      if (t && !["queued", "assigned", "waiting_approval"].includes(t.status)) return false; // the queued task already took it
      const [stamped] = await tx.update(chatMessages).set({ deliveredAt: new Date() }).where(and(eq(chatMessages.id, m.id), isNull(chatMessages.deliveredAt))).returning({ id: chatMessages.id });
      if (!stamped) return false;
      if (t) await tx.update(tasks).set({ status: "completed", result: "Entregue dentro da conversa com o dono (get_request/get_owner_messages).", finishedAt: new Date(), updatedAt: new Date() }).where(eq(tasks.id, t.id));
      return true;
    });
    if (ok) out.push({ message_id: m.id, channel: m.channel, text: m.content, request_id: m.requestId, at: m.createdAt });
  }
  return out;
}

/** When the relay claims a delivery task, its message is taken out of the conversation path. */
export async function claimOwnerMessage(db: Db, task: { idempotencyKey: string | null }) {
  const id = task.idempotencyKey?.startsWith("owner_msg:") ? task.idempotencyKey.slice(10) : null;
  if (!id) return null;
  await db.update(chatMessages).set({ deliveredAt: new Date() }).where(and(eq(chatMessages.id, id), isNull(chatMessages.deliveredAt)));
  return id;
}

/** The relay says it really sent it (and the platform's id, if any). A second confirmation does not count twice. */
export async function confirmOwnerMessages(db: Db, agent: string, items: { message_id: string; provider_message_id?: string | null }[]) {
  const out: { message_id: string; confirmed: boolean; repeated?: boolean }[] = [];
  for (const it of items) {
    const [row] = await db.select().from(chatMessages).where(eq(chatMessages.id, it.message_id));
    if (!row || row.role !== "nomad") { out.push({ message_id: it.message_id, confirmed: false }); continue; }
    if (row.confirmedAt) { out.push({ message_id: it.message_id, confirmed: true, repeated: true }); await audit(db, agent, "owner_msg.confirm_repeated", "ok", row.id); continue; }
    await db.update(chatMessages).set({ confirmedAt: new Date(), providerMessageId: it.provider_message_id?.slice(0, 200) ?? null, deliveredAt: row.deliveredAt ?? new Date() }).where(eq(chatMessages.id, row.id));
    out.push({ message_id: it.message_id, confirmed: true });
  }
  return out;
}

/** The owner turns direct delivery on this chat off (or back on): only from his logged-in session, audited. */
export async function setDirectDelivery(db: Db, channelId: string, on: boolean) {
  const [c] = await db.update(ownerChannels).set({ directDelivery: on, directRevokedAt: on ? null : new Date() }).where(eq(ownerChannels.id, channelId)).returning();
  if (!c) throw new NomadError("not_found", "Canal não encontrado.");
  await audit(db, "owner", "channel.direct_delivery", "ok", c.id, `${c.channel} ${on ? "liberado" : "revogado"}`);
  // anything still queued for him on this chat stops when he revokes
  if (!on) {
    const open = await db.select().from(tasks).where(and(eq(tasks.assignedAgent, c.relayAgent), sql`${tasks.permissions} ? 'notify_owner'`, inArray(tasks.status, ["queued", "assigned"])));
    for (const t of open) { const [x] = await db.update(tasks).set({ status: "cancelled", error: "Entrega direta revogada pelo dono.", finishedAt: new Date(), updatedAt: new Date() }).where(eq(tasks.id, t.id)).returning(); if (x) await emit(db, "task.cancelled", "owner", x); }
  }
  return c;
}
