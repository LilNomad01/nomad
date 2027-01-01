import { createHmac, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { eventDeliveries, eventSubscriptions } from "@nomad/database";
import { AGENT_SCOPES } from "@nomad/security";
import { notifyAnswered, cloudBrainListening, coordinatorPipelines, createTask, deliverDue, emit, publish, republishAbandoned } from "@nomad/orchestrator";
import { requests } from "@nomad/database";
import { eq, sql } from "drizzle-orm";
import { createMcpApp, listen } from "../apps/mcp-server/src/server";
import { freshDb, makeAgent } from "./helpers";

// A fake ChatGPT webhook receiver: checks the Standard Webhooks signature like ChatGPT would.
const secret = `whsec_${randomBytes(32).toString("base64")}`;
const got: { headers: Record<string, string>; body: any }[] = [];
let failNext = 0;
const receiver = createServer(async (req, res) => {
  let raw = ""; for await (const c of req) raw += c;
  const h = req.headers as Record<string, string>;
  const expected = `v1,${createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`${h["webhook-id"]}.${h["webhook-timestamp"]}.${raw}`).digest("base64")}`;
  if (h["webhook-signature"] !== expected) { res.writeHead(401).end(); return; }
  const body = JSON.parse(raw);
  if (body.type === "verification") { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ challenge: body.challenge })); return; }
  if (failNext > 0) { failNext--; res.writeHead(503).end(); return; }
  got.push({ headers: h, body }); res.writeHead(204).end();
});

let c: Awaited<ReturnType<typeof freshDb>>, app: ReturnType<typeof createMcpApp>, server: Awaited<ReturnType<typeof listen>>, base: string, hook: string;
const clients: Client[] = [];
beforeAll(async () => {
  process.env.NOMAD_ALLOW_PRIVATE_CALLBACKS = "1";
  c = await freshDb();
  await new Promise<void>((r) => receiver.listen(0, "127.0.0.1", r));
  hook = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;
  const port = 19000 + Math.floor(Math.random() * 900);
  base = `http://127.0.0.1:${port}`;
  app = createMcpApp({ db: c.db, publicUrl: base, ratePerMinute: 1000 });
  server = await listen(app, port);
});
afterAll(async () => { for (const x of clients) await x.close(); await app.close(); server.close(); receiver.close(); await c.close(); delete process.env.NOMAD_ALLOW_PRIVATE_CALLBACKS; });

async function client(token: string) {
  const cl = new Client({ name: "chatgpt-teste", version: "1" }, { versionNegotiation: { mode: "auto" } });
  await cl.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  clients.push(cl);
  return cl;
}
const rpc = (cl: Client, method: string, params: Record<string, unknown>) => (cl as any).request({ method, params }, z.any());

describe("MCP Events (dot / Work chat)", () => {
  it("anuncia a capacidade, lista, assina com verificação e entrega assinada", async () => {
    const dot = await makeAgent(c.db, "dot-teste", { scopes: [...AGENT_SCOPES] });
    const cl = await client(dot.token);
    const init = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: `Bearer ${dot.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }) });
    expect(await init.text()).toContain('"events":{}'); // the SDK client drops unknown capabilities, so check the wire
    const list = await rpc(cl, "events/list", {});
    expect(list.events.map((e: any) => e.name)).toContain("nomad.request.created");
    const params = { name: "nomad.request.created", arguments: {}, delivery: { mode: "webhook", url: hook, secret }, cursor: null };
    const sub = await rpc(cl, "events/subscribe", params);
    expect(sub.id).toMatch(/^sub_/);
    expect((await rpc(cl, "events/subscribe", params)).id).toBe(sub.id); // idempotent
    expect(await cloudBrainListening(c.db)).toBe(true);

    expect(await publish(c.db, "nomad.request.created", { request_id: "r1", origin: "user" })).toBe(1);
    expect(got.at(-1)!.body).toMatchObject({ name: "nomad.request.created", data: { request_id: "r1" }, cursor: null });
    expect(got.at(-1)!.headers["webhook-id"]).toBe(got.at(-1)!.body.eventId);
    expect(got.at(-1)!.headers["x-mcp-subscription-id"]).toBe(sub.id);
    expect(JSON.stringify(got.at(-1)!.body)).not.toContain("content"); // no owner text in the event
  });
  it("tenta de novo com o mesmo eventId depois de falha", async () => {
    failNext = 1;
    const before = got.length;
    await publish(c.db, "nomad.request.created", { request_id: "r2" });
    expect(got.length).toBe(before);
    const [d] = (await c.db.select().from(eventDeliveries)).filter((x) => x.body.includes("r2"));
    expect([d!.status, d!.attempts]).toEqual(["pending", 1]);
    await c.db.update(eventDeliveries).set({ nextAttemptAt: new Date(0) });
    await deliverDue(c.db);
    expect(got.at(-1)!.body.eventId).toBe(d!.eventId);
  });
  it("recusa callback que não devolve o desafio e identidade sem permissão de coordenar", async () => {
    const dot = await makeAgent(c.db, "dot-2", { scopes: [...AGENT_SCOPES] });
    const cl = await client(dot.token);
    await expect(rpc(cl, "events/subscribe", { name: "nomad.request.created", arguments: {}, delivery: { mode: "webhook", url: hook, secret: `whsec_${randomBytes(32).toString("base64")}` } })).rejects.toThrow();
    const plain = await makeAgent(c.db, "leitor", { scopes: ["comm:read", "tasks:read"] });
    const cl2 = await client(plain.token);
    expect((await rpc(cl2, "events/list", {})).events.map((e: any) => e.name)).not.toContain("nomad.request.created");
    await expect(rpc(cl2, "events/subscribe", { name: "nomad.request.created", arguments: {}, delivery: { mode: "webhook", url: hook, secret } })).rejects.toThrow();
  });
  it("cancela a assinatura", async () => {
    const [s] = await c.db.select().from(eventSubscriptions);
    const dot = await makeAgent(c.db, "dot-3", { scopes: [...AGENT_SCOPES] });
    const cl = await client(dot.token);
    await rpc(cl, "events/subscribe", { name: "nomad.task.finished", arguments: {}, delivery: { mode: "webhook", url: hook, secret } });
    expect(Object.keys(await rpc(cl, "events/unsubscribe", { name: "nomad.task.finished", arguments: {}, delivery: { mode: "webhook", url: hook } })).filter((k) => k !== "_meta")).toEqual([]);
    expect((await c.db.select().from(eventSubscriptions)).map((x) => x.id)).toEqual([s!.id]);
    void emit;
  });
});

describe("sempre online: acordar agentes e não perder pedidos", () => {
  it("nomad.task.assigned só aparece para executores e só chega ao agente atribuído", async () => {
    const muse = await makeAgent(c.db, "muse-teste", { scopes: ["tasks:read", "tasks:execute", "agents:self"], capabilities: ["social-media"] });
    const other = await makeAgent(c.db, "outro-exec", { scopes: ["tasks:read", "tasks:execute", "agents:self"], capabilities: ["social-media"] });
    const cm = await client(muse.token), co = await client(other.token);
    const names = (await rpc(cm, "events/list", {})).events.map((e: any) => e.name);
    expect(names).toContain("nomad.task.assigned");
    expect(names).not.toContain("nomad.request.created"); // executor is not a coordinator
    await rpc(cm, "events/subscribe", { name: "nomad.task.assigned", arguments: {}, delivery: { mode: "webhook", url: `${hook}?muse`, secret } });
    await rpc(co, "events/subscribe", { name: "nomad.task.assigned", arguments: {}, delivery: { mode: "webhook", url: `${hook}?outro`, secret } });
    const before = got.length;
    const { task } = await createTask(c.db, { objective: "Pesquisar tendências do Instagram desta semana", assignedAgent: "muse-teste", requiredCapabilities: ["social-media"], permissions: ["fs:read"] }, "orchestrator");
    expect(task.status).toBe("assigned");
    const mine = got.slice(before).filter((g) => g.body.name === "nomad.task.assigned");
    expect(mine).toHaveLength(1); // delivered once, to muse only
    expect(mine[0]!.body.data).toMatchObject({ task_id: task.id, agent: "muse-teste" });
  });

  it("uma tarefa que espera aprovação não acorda ninguém antes da aprovação", async () => {
    const before = got.length;
    const { task } = await createTask(c.db, { objective: "Enviar ao WhatsApp do dono: teste 1", assignedAgent: "muse-teste", requiredCapabilities: ["social-media"], permissions: ["send_external"] }, "orchestrator");
    expect(task.status).toBe("waiting_approval");
    expect(got.slice(before).filter((g) => g.body.name === "nomad.task.assigned")).toHaveLength(0);
  });

  it("reenvia pedidos parados ao coordenador, no máximo 3 vezes, e não persegue pedidos de mais de 6 h", async () => {
    const [r] = await c.db.insert(requests).values({ content: "ei", status: "pending" }).returning();
    const [old] = await c.db.insert(requests).values({ content: "antigo", status: "pending" }).returning();
    await c.db.update(requests).set({ createdAt: new Date(Date.now() - 5 * 60_000) }).where(eq(requests.id, r!.id));
    await c.db.update(requests).set({ createdAt: new Date(Date.now() - 7 * 3600_000) }).where(eq(requests.id, old!.id));
    const count = async () => (await c.db.select().from(eventDeliveries)).filter((d) => d.body.includes(r!.id)).length;
    expect(await republishAbandoned(c.db)).toBeGreaterThan(0);
    const first = await count();
    expect(first).toBeGreaterThan(0);
    expect(await republishAbandoned(c.db)).toBe(0); // within 3 minutes: no new delivery
    expect(await count()).toBe(first);
    for (let i = 0; i < 6; i++) { await c.db.execute(sql`update event_deliveries set created_at = now() - interval '10 minutes'`); await republishAbandoned(c.db); }
    // capped: at most 4 events per subscription in total for this request
    const subs = (await c.db.select().from(eventSubscriptions)).filter((s) => s.name === "nomad.request.created").length;
    expect(await count()).toBeLessThanOrEqual(4 * subs);
    expect((await c.db.select().from(eventDeliveries)).some((d) => d.body.includes(old!.id))).toBe(false);
    expect(JSON.parse((await c.db.select().from(eventDeliveries)).find((d) => d.body.includes(r!.id))!.body).data.redelivery).toBe(true);
  });

  it("não confunde eventos de tarefas com tentativas de entrega do pedido", async () => {
    const [r] = await c.db.insert(requests).values({ content: "novo pedido", status: "pending", createdAt: new Date(Date.now() - 4 * 60_000) }).returning();
    const [sub] = await c.db.select().from(eventSubscriptions).where(eq(eventSubscriptions.name, "nomad.request.created"));
    await c.db.insert(eventDeliveries).values(Array.from({ length: 4 }, () => ({ subscriptionId: sub!.id, eventId: crypto.randomUUID(), status: "delivered", body: JSON.stringify({ name: "nomad.task.finished", data: { request_id: r!.id } }) })));
    await republishAbandoned(c.db);
    const attempts = (await c.db.select().from(eventDeliveries)).filter((d) => { const e = JSON.parse(d.body); return e.name === "nomad.request.created" && e.data.request_id === r!.id; });
    expect(attempts.length).toBeGreaterThan(0);
  });

  it("as etapas do coordenador vêm de registros separados", async () => {
    const [p] = await coordinatorPipelines(c.db, ["dot-teste"]);
    expect(p!.authenticated.ok).toBe(true);
    expect(p!.subscribedAt).not.toBeNull();
    expect(p!.deliveredAt).not.toBeNull();
    expect(p!.receivedAt).toBeNull(); // a delivery is not the GPT receiving the request
    expect(p!.answeredAt).toBeNull();
    expect(p!.abandoned).toBeGreaterThan(0);
    expect(p!.stale).toBeGreaterThan(0);
  });
});

describe("resposta de volta ao canal", () => {
  it("nomad.request.answered chega só ao agente que abriu o pedido", async () => {
    const relay = await makeAgent(c.db, "relay-teste", { scopes: ["requests:create", "agents:self"] });
    const other = await makeAgent(c.db, "relay-outro", { scopes: ["requests:create", "agents:self"] });
    const cr = await client(relay.token), co = await client(other.token);
    expect((await rpc(cr, "events/list", {})).events.map((e: any) => e.name)).toEqual(["nomad.request.answered"]);
    await rpc(cr, "events/subscribe", { name: "nomad.request.answered", arguments: {}, delivery: { mode: "webhook", url: `${hook}?relay`, secret } });
    await rpc(co, "events/subscribe", { name: "nomad.request.answered", arguments: {}, delivery: { mode: "webhook", url: `${hook}?outro`, secret } });
    const [r] = await c.db.insert(requests).values({ content: "oi", channel: "whatsapp", createdBy: "relay-teste", status: "answered" }).returning();
    const before = got.length;
    await notifyAnswered(c.db, r!.id);
    const sent = got.slice(before).filter((g) => g.body.name === "nomad.request.answered");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.headers["x-mcp-subscription-id"]).toBe((await c.db.select().from(eventSubscriptions)).find((s) => s.agentSlug === "relay-teste")!.id);
    expect(sent[0]!.body.data).toMatchObject({ request_id: r!.id, status: "answered", channel: "whatsapp" });
  });
});

