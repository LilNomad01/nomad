import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { and, eq, inArray, isNull, lte, or, gt, sql } from "drizzle-orm";
import { eventDeliveries, eventSubscriptions, type Db } from "@nomad/database";
import { createRetryGate } from "./retry-gate";

/**
 * MCP Events (draft spec, as implemented by ChatGPT Work chats and dots): the catalogue, subscriptions,
 * signed webhook delivery (Standard Webhooks) and retries. Payloads carry ids, never the owner's text:
 * the subscriber reads the content through a tool, so nothing in an event can act as an instruction.
 */
export const EVENT_CATALOG = [
  {
    name: "nomad.request.created",
    description: "O dono enviou uma mensagem nova ao NOMAD e ela espera um coordenador. Leia com claim_request, responda com answer_request. Numa ligação (fast: true) o evento já traz a fala e o contexto curto: responda direto com answer_request, sem claim_request.",
    delivery: ["webhook"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    payloadSchema: { type: "object", properties: { request_id: { type: "string" }, origin: { type: "string" }, has_attachments: { type: "boolean" }, created_at: { type: "string" },
      fast: { type: "boolean", description: "ligação em andamento: responda já, em 1-2 frases faladas" }, text: { type: "string", description: "o que o dono falou (só em ligações)" },
      context: { type: "array", items: { type: "string" }, description: "últimas falas da conversa (só em ligações)" } }, required: ["request_id"] },
  },
  {
    name: "nomad.task.finished",
    description: "Uma tarefa delegada terminou (concluída ou com falha). Leia com get_task. Quando operation_complete for true, todas as tarefas do pedido acabaram: valide os resultados e entregue a resposta final ao dono com post_result.",
    delivery: ["webhook"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    payloadSchema: { type: "object", properties: { task_id: { type: "string" }, status: { type: "string" }, agent: { type: "string" }, request_correlation_id: { type: "string" }, request_id: { type: "string" }, operation_complete: { type: "boolean" } }, required: ["task_id", "status"] },
  },
  {
    name: "nomad.proactive.received",
    description: "Um agente enviou ao coordenador uma análise, sugestão ou alerta espontâneo. Leia com list_proactive e registre a decisão com decide_proactive.",
    delivery: ["webhook"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    payloadSchema: { type: "object", properties: { message_id: { type: "string" }, from: { type: "string" }, kind: { type: "string" }, priority: { type: "string" }, urgency: { type: "string", enum: ["immediate", "soon", "batch"], description: "immediate: problema, bloqueio ou prioridade alta, trate já; soon: oportunidade; batch: relatório comum, pode juntar" } }, required: ["message_id"] },
  },
  {
    name: "nomad.task.assigned",
    description: "Uma tarefa foi atribuída a você e pode ser assumida agora. Chame claim_task com o task_id. Só chega para o agente atribuído.",
    delivery: ["webhook"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    payloadSchema: { type: "object", properties: { task_id: { type: "string" }, agent: { type: "string" }, assigned_agent: { type: "string" }, assigned_at: { type: "string" }, correlation_id: { type: ["string", "null"] }, priority: { type: "string" } }, required: ["task_id", "assigned_agent", "assigned_at"] },
  },
  {
    name: "nomad.request.answered",
    description: "Um pedido que VOCÊ abriu com create_request foi respondido (ou falhou). Leia a resposta com get_request e devolva ao dono no mesmo canal.",
    delivery: ["webhook"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    payloadSchema: { type: "object", properties: { request_id: { type: "string" }, status: { type: "string" }, channel: { type: "string" } }, required: ["request_id", "status"] },
  },
  {
    name: "nomad.approval.requested",
    description: "Uma ação sensível espera aprovação do dono.",
    delivery: ["webhook"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    payloadSchema: { type: "object", properties: { approval_id: { type: "string" }, summary_length: { type: "number" } }, required: ["approval_id"] },
  },
] as const;
export type EventName = (typeof EVENT_CATALOG)[number]["name"];

export class CallbackError extends Error { constructor(public reason: string, message: string) { super(message); } }

const canonical = (v: unknown): string => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v ?? null);

function key(secret: string) {
  const m = secret.match(/^whsec_([A-Za-z0-9+/=]+)$/);
  const raw = m ? Buffer.from(m[1]!, "base64") : null;
  if (!raw || raw.length < 24 || raw.length > 64) throw new CallbackError("invalid_secret", "O secret precisa ser whsec_ seguido de 24 a 64 bytes em base64.");
  return raw;
}
export function sign(secret: string, id: string, timestamp: number, body: string) {
  return `v1,${createHmac("sha256", key(secret)).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
}

const PRIVATE = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^::1$/, /^f[cd]/i, /^fe80/i, /^::ffff:(10|127|192\.168|169\.254)\./i, /^::$/];
/** Only public https destinations; checked again before every delivery (DNS can change). */
export async function assertPublicUrl(raw: string) {
  let u: URL;
  try { u = new URL(raw); } catch { throw new CallbackError("invalid_url", "URL inválida."); }
  if (process.env.NOMAD_ALLOW_PRIVATE_CALLBACKS === "1" && /^https?:$/.test(u.protocol)) return u; // tests only
  if (u.protocol !== "https:" || u.username || u.password) throw new CallbackError("invalid_url", "A URL precisa ser https sem credenciais.");
  const addrs = isIP(u.hostname) ? [{ address: u.hostname }] : await lookup(u.hostname, { all: true }).catch(() => []);
  if (!addrs.length) throw new CallbackError("dns_failed", "Não consegui resolver o endereço.");
  if (addrs.some((a) => PRIVATE.some((r) => r.test(a.address)))) throw new CallbackError("private_address", "Endereço privado não é permitido.");
  return u;
}

async function post(url: string, secret: string, subscriptionId: string, id: string, body: string, timeoutMs = Number(process.env.NOMAD_WEBHOOK_TIMEOUT_MS) || 6000) {
  await assertPublicUrl(url);
  const ts = Math.floor(Date.now() / 1000);
  return fetch(url, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(timeoutMs), body,
    headers: { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": sign(secret, id, ts, body), "x-mcp-subscription-id": subscriptionId },
  });
}

async function verify(url: string, secret: string, subscriptionId: string) {
  const challenge = randomBytes(24).toString("base64url");
  let res: Response;
  try { res = await post(url, secret, subscriptionId, `msg_verification_${randomBytes(8).toString("hex")}`, JSON.stringify({ type: "verification", challenge })); }
  catch (e) { throw e instanceof CallbackError ? e : new CallbackError((e as Error).name === "TimeoutError" ? "timeout" : "unreachable", "O endereço de retorno não respondeu."); }
  if (res.status < 200 || res.status > 299) throw new CallbackError("bad_status", `O endereço de retorno respondeu ${res.status}.`);
  const got = String(((await res.json().catch(() => ({}))) as { challenge?: unknown }).challenge ?? "");
  const a = Buffer.from(got), b = Buffer.from(challenge);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new CallbackError("challenge_failed", "O desafio não foi devolvido.");
}

const TTL_DEFAULT = 7 * 864e5, TTL_MAX = 30 * 864e5;

export async function subscribe(db: Db, agentSlug: string, p: { name: string; arguments?: Record<string, unknown>; delivery: { mode: string; url: string; secret: string }; ttlMs?: number | null }) {
  if (!EVENT_CATALOG.some((e) => e.name === p.name)) throw new CallbackError("unknown_event", "Evento desconhecido.");
  if (p.delivery.mode !== "webhook") throw new CallbackError("unsupported_delivery", "Só webhook é suportado.");
  if (p.arguments && Object.keys(p.arguments).length) throw new CallbackError("invalid_arguments", "Este evento não aceita argumentos.");
  key(p.delivery.secret);
  const argsKey = canonical(p.arguments ?? {});
  const refreshBefore = new Date(Date.now() + Math.min(TTL_MAX, p.ttlMs ?? TTL_DEFAULT)); // "no expiry" is not granted: renewals keep dead chats from receiving forever
  const [existing] = await db.select().from(eventSubscriptions).where(and(eq(eventSubscriptions.agentSlug, agentSlug), eq(eventSubscriptions.name, p.name), eq(eventSubscriptions.argsKey, argsKey), eq(eventSubscriptions.url, p.delivery.url)));
  const subId = existing?.id ?? `sub_${randomBytes(12).toString("hex")}`;
  if (!existing || existing.secret !== p.delivery.secret) await verify(p.delivery.url, p.delivery.secret, subId);
  if (existing) await db.update(eventSubscriptions).set({ secret: p.delivery.secret, refreshBefore, failures: 0, lastError: null, updatedAt: new Date() }).where(eq(eventSubscriptions.id, subId));
  else await db.insert(eventSubscriptions).values({ id: subId, agentSlug, name: p.name, arguments: p.arguments ?? {}, argsKey, url: p.delivery.url, secret: p.delivery.secret, refreshBefore });
  return { id: subId, refreshBefore: refreshBefore.toISOString(), cursor: null, truncated: false };
}

export async function unsubscribe(db: Db, agentSlug: string, p: { name: string; arguments?: Record<string, unknown>; delivery: { url: string } }) {
  await db.delete(eventSubscriptions).where(and(eq(eventSubscriptions.agentSlug, agentSlug), eq(eventSubscriptions.name, p.name), eq(eventSubscriptions.argsKey, canonical(p.arguments ?? {})), eq(eventSubscriptions.url, p.delivery.url)));
  return {};
}

const live = () => or(isNull(eventSubscriptions.refreshBefore), gt(eventSubscriptions.refreshBefore, new Date()));

/** Stores one delivery per live subscription, then tries to send right away. Never throws into the caller. */
export async function publish(db: Db, name: EventName, data: Record<string, unknown>, allowed?: (agentSlug: string) => boolean) {
  try {
    const subs = (await db.select().from(eventSubscriptions).where(and(eq(eventSubscriptions.name, name), live()))).filter((s) => !allowed || allowed(s.agentSlug));
    if (!subs.length) return 0;
    const eventId = `evt_${randomBytes(12).toString("hex")}`;
    const timestamp = new Date().toISOString();
    await db.insert(eventDeliveries).values(subs.map((s) => ({ subscriptionId: s.id, eventId, body: JSON.stringify({ eventId, name, timestamp, data, cursor: null }) }))).onConflictDoNothing();
    await deliverDue(db, 10);
    return subs.length;
  } catch (e) { console.error("[events] publish", (e as Error).message); return 0; }
}

const BACKOFF = [0, 30, 120, 600, 1800, 7200]; // seconds

// Background checks from both MCP traffic and upkeep share a gate; publish still calls deliverDue immediately.
const retryGates = new WeakMap<Db, ReturnType<typeof createRetryGate>>();
export function retryDue(db: Db, limit = 20) {
  let gate = retryGates.get(db);
  if (!gate) { gate = createRetryGate(30_000); retryGates.set(db, gate); }
  return gate(() => deliverDue(db, limit));
}

/** Sends what is due. Called after publishing and opportunistically (state polls, MCP calls), so no extra server is needed. */
export async function deliverDue(db: Db, limit = 20) {
  const due = await db.update(eventDeliveries).set({ nextAttemptAt: new Date(Date.now() + 60_000) }) // lease: concurrent runs skip it
    .where(inArray(eventDeliveries.id, db.select({ id: eventDeliveries.id }).from(eventDeliveries)
      .where(and(eq(eventDeliveries.status, "pending"), lte(eventDeliveries.nextAttemptAt, sql`now()`)))
      // the owner's messages go before agents' analyses when retries pile up
      .orderBy(sql`case when ${eventDeliveries.body} like '%"nomad.request.created"%' then 0 else 1 end`, eventDeliveries.createdAt).limit(limit)))
    .returning();
  let sent = 0;
  await Promise.all(due.map(async (d) => {
    const [s] = await db.select().from(eventSubscriptions).where(eq(eventSubscriptions.id, d.subscriptionId));
    if (!s) return;
    const attempts = d.attempts + 1;
    let error = "", final = false;
    try {
      const res = await post(s.url, s.secret, s.id, d.eventId, d.body);
      if (res.ok) {
        sent++;
        await db.update(eventDeliveries).set({ status: "delivered", attempts, deliveredAt: new Date(), lastError: null }).where(eq(eventDeliveries.id, d.id));
        await db.update(eventSubscriptions).set({ failures: 0, lastDeliveryAt: new Date(), lastError: null }).where(eq(eventSubscriptions.id, s.id));
        return;
      }
      error = `HTTP ${res.status}`;
      if (res.status === 410) { await db.delete(eventSubscriptions).where(eq(eventSubscriptions.id, s.id)); return; } // subscriber is gone
      final = res.status === 413 || (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429);
    } catch (e) { error = e instanceof CallbackError ? e.message : (e as Error).name === "TimeoutError" ? "tempo esgotado" : "sem conexão"; }
    const dead = final || attempts >= BACKOFF.length;
    await db.update(eventDeliveries).set({ attempts, lastError: error, status: dead ? "dead" : "pending", nextAttemptAt: new Date(Date.now() + (BACKOFF[attempts] ?? 0) * 1000) }).where(eq(eventDeliveries.id, d.id));
    await db.update(eventSubscriptions).set({ failures: sql`${eventSubscriptions.failures} + 1`, lastError: error }).where(eq(eventSubscriptions.id, s.id));
  }));
  return sent;
}

/** Owner requests still waiting with nobody claiming them: delivered again (new eventId) every few minutes, at most 3 times, so a webhook lost on the way does not leave the owner without an answer. Older than 6 h is not chased: it shows as stale and waits for the owner. */
export async function republishAbandoned(db: Db) {
  try {
    if (!(await cloudBrainListening(db))) return 0;
    // Aggregate actual request-created deliveries once, instead of two substring scans per waiting request.
    // All outbox bodies are JSON produced by publish(); no schema/data changes are needed.
    const rows = await db.execute(sql`with candidates as materialized (
      select id, origin, created_at, jsonb_array_length(attachments) > 0 as has_attachments from requests
      where status = 'pending' and created_at < now() - interval '90 seconds' and created_at > now() - interval '6 hours'
    ), delivery_counts as materialized (
      select body::jsonb -> 'data' ->> 'request_id' as request_id, count(*) as attempts, max(created_at) as last_at
      from event_deliveries
      where exists (select 1 from candidates) and body::jsonb ->> 'name' = 'nomad.request.created'
      group by 1
    )
    select r.id, r.origin, r.created_at, r.has_attachments from candidates r
    left join delivery_counts d on d.request_id = r.id::text
    where coalesce(d.attempts, 0) < 4 and (d.last_at is null or d.last_at <= now() - interval '3 minutes')
    order by r.created_at limit 5`);
    let n = 0;
    for (const r of rows.rows as { id: string; origin: string; created_at: string | Date; has_attachments: boolean }[])
      n += await publish(db, "nomad.request.created", { request_id: r.id, origin: r.origin, has_attachments: !!r.has_attachments, created_at: new Date(r.created_at).toISOString(), redelivery: true });
    return n;
  } catch (e) { console.error("[events] republish", (e as Error).message); return 0; }
}

/**
 * How long the Mac's reserve brain waits for the cloud one. Being subscribed and acknowledging the event does not mean
 * it works: on 22/12/2026 ChatGPT acknowledged every event in 0.3 s and took none, and each order waited 2 minutes.
 * It normally takes an order in 15 to 30 s, so 45 s is enough; after an order it left behind, the reserve goes at once
 * (taking it and never answering counts as leaving it: 22/12/2026 23:49) for the next 20 minutes, and then the cloud one gets a new chance.
 */
export async function cloudBrainGrace(db: Db, now = new Date()) {
  if (!(await cloudBrainListening(db))) return 0;
  const full = Number(process.env.NOMAD_CLOUD_GRACE_MS || 45_000), at = now.toISOString();
  const r = (await db.execute(sql`with took as (select max(claimed_at) as at from requests where status = 'answered' and claimed_by not in ('nomad-core','nomad-approvals'))
    select 1 from requests r, took where r.created_at > coalesce(took.at, '-infinity') and r.created_by = 'owner' and r.origin <> 'schedule'
      and coalesce(r.claimed_by, 'nomad-core') = 'nomad-core'
      and extract(epoch from (coalesce(r.claimed_at, case when r.status = 'pending' then ${at}::timestamptz else r.updated_at end) - r.created_at)) >= ${Math.min(40, full / 1000)}
      and coalesce(r.claimed_at, r.updated_at) > ${at}::timestamptz - interval '20 minutes' limit 1`)).rows;
  return r.length ? 1500 : full;
}

/** Is a cloud coordinator listening for new requests? The Mac engine then waits before stepping in. */
export async function cloudBrainListening(db: Db, name: EventName = "nomad.request.created") {
  const rows = await db.select({ id: eventSubscriptions.id, failures: eventSubscriptions.failures }).from(eventSubscriptions)
    .where(and(eq(eventSubscriptions.name, name), live()));
  return rows.some((r) => r.failures < 3);
}
