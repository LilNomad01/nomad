/**
 * WhatsApp as the main interface, on the NOMAD side: the Muse and the GPT are test identities on the real MCP server
 * (real tools, real database). This proves the NOMAD's mechanics; a real WhatsApp, Muse and GPT are tested after publishing.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { and, desc, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approvals, events, requests, tasks } from "@nomad/database";
import { createPairing, routeQueued, setGrant, takeOwnerMessages } from "@nomad/orchestrator";
import { DEFAULT_SCOPES } from "@nomad/security";
import { createMcpApp, listen } from "../apps/mcp-server/src/server";
import { freshDb, makeAgent } from "./helpers";

let c: Awaited<ReturnType<typeof freshDb>>, app: ReturnType<typeof createMcpApp>, server: Awaited<ReturnType<typeof listen>>, base: string;
let muse: Client, gpt: Client;
const clients: Client[] = [];
async function client(token: string) {
  const cl = new Client({ name: "teste", version: "1" });
  await cl.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  clients.push(cl); return cl;
}
async function call(cl: Client, name: string, args: Record<string, unknown> = {}) {
  const r: any = await cl.callTool({ name, arguments: args });
  const data = JSON.parse(r.content[0].text);
  if (r.isError) throw Object.assign(new Error(data.message), data);
  return data;
}
const WA = "+55 (11) 98888-7777";
let n = 0;
const say = (message: string) => call(muse, "create_request", { channel: "whatsapp", sender: WA, message, message_id: `wamid.${++n}` });

beforeAll(async () => {
  c = await freshDb();
  const port = 19000 + Math.floor(Math.random() * 900);
  base = `http://127.0.0.1:${port}`;
  app = createMcpApp({ db: c.db, publicUrl: base, ratePerMinute: 1000 });
  server = await listen(app, port);
  const m = await makeAgent(c.db, "meta-muse", { capabilities: ["social-media"], scopes: [...DEFAULT_SCOPES, "requests:create"] });
  const g = await makeAgent(c.db, "chatgpt", { capabilities: ["analysis"], scopes: [...DEFAULT_SCOPES, "brain:coordinate", "tasks:create", "approvals:request"], integrationLevel: "communication_validated", lastHeartbeatAt: new Date() });
  muse = await client(m.token); gpt = await client(g.token);
  const { code } = await createPairing(c.db, "whatsapp");
  await call(muse, "pair_owner_channel", { channel: "whatsapp", code, address: WA });
});
afterAll(async () => { for (const x of clients) await x.close(); await app.close(); server.close(); await c.close(); });

describe("WhatsApp com o mesmo poder do chat", () => {
  it("o Muse não consegue repassar o pedido do dono como 'análise': é mandado usar create_request", async () => {
    await expect(call(muse, "send_agent_message", { to: "chatgpt", kind: "analysis", priority: "high", body: "Vinicius pediu pelo WhatsApp: criar um site de teste e publicar na Vercel." }))
      .rejects.toMatchObject({ reason: "use_create_request" });
    // the two real messages of 15/12 (16:30 and 16:38) are both stopped, whatever the kind
    for (const body of ["Vinicius pediu pelo WhatsApp em 15/12/2026: criar um site de teste sobre o N.O.M.A.D. e publicar na Vercel.",
      "Clarificação do dono sobre o site de teste do N.O.M.A.D.: Vinicius respondeu explicitamente pelo WhatsApp em 15/12/2026 que quer o link de PRODUÇÃO."])
      for (const kind of ["analysis", "problem"]) await expect(call(muse, "send_agent_message", { to: "chatgpt", kind, priority: "high", body })).rejects.toMatchObject({ reason: "use_create_request" });
    // a genuine analysis of the agent still goes through
    expect((await call(muse, "send_agent_message", { to: "chatgpt", kind: "opportunity", body: "Os stories de terça têm 2x mais alcance que os de domingo." })).message_id).toBeTruthy();
  });

  it("site pelo WhatsApp: GPT responde, pede aprovação no próprio chat, o dono aprova lá, o GPT é chamado de novo e o resultado volta ao WhatsApp", async () => {
    const ask = await say("cria um site de teste do NOMAD e publica em produção na vercel");
    // the GPT takes it, sees it is the owner's own request, and asks for approval in the same conversation
    const claimed = await call(gpt, "claim_request", { request_id: ask.request_id });
    expect(claimed.channel_note).toMatch(/pedido DELE/);
    expect(claimed.content).toBe("cria um site de teste do NOMAD e publica em produção na vercel"); // the owner's exact words, as his request
    const ap = await call(gpt, "request_approval", { action: "vercel.production", summary: "Publicar em produção na Vercel o site de teste do NOMAD (projeto novo nomad-site-teste)", request_id: ask.request_id });
    expect(ap.status).toBe("pending");
    await call(gpt, "answer_request", { request_id: ask.request_id, answer: `Monto e publico. Produção precisa do seu ok: responda "pode publicar" (código ${ap.code}).` });
    const first = await call(muse, "get_request", { request_id: ask.request_id, wait_seconds: 2 });
    expect(first.answer).toContain(ap.code);

    // the owner answers on WhatsApp; the server records it (not the GPT, not the Muse) and wakes the GPT
    const yes = await say("pode publicar");
    expect(yes.status).toBe("answered");
    expect(yes.answer).toMatch(/Aprovado: Publicar em produção/);
    const [row] = await c.db.select().from(approvals).where(eq(approvals.id, ap.approval_id));
    expect(row).toMatchObject({ status: "approved", decidedBy: "user:whatsapp" });
    const [follow] = await c.db.select().from(requests).where(eq(requests.idempotencyKey, `approval:${ap.approval_id}`));
    expect(follow).toMatchObject({ origin: "approval", channel: "whatsapp", createdBy: "meta-muse", status: "pending" });
    expect(yes.answer).toContain(follow!.id); // the Muse is told where the result will come

    // the GPT is called back by itself (no "já aprovei"), executes and answers with evidence
    const again = await call(gpt, "claim_request", { request_id: follow!.id });
    expect(again.approval_note).toMatch(/continuação automática/);
    const waiting = call(muse, "get_request", { request_id: follow!.id, wait_seconds: 10 });
    await new Promise((r) => setTimeout(r, 300));
    await call(gpt, "answer_request", { request_id: follow!.id, answer: "No ar: https://nomad-site-teste.vercel.app (Production, READY, abre sem login)." });
    expect((await waiting).answer).toMatch(/nomad-site-teste\.vercel\.app/);

    // the same approval cannot be used twice
    const twice = await say("pode publicar");
    expect(twice.answer ?? "").not.toMatch(/Aprovado/);
    expect((await c.db.select().from(requests).where(eq(requests.idempotencyKey, `approval:${ap.approval_id}`))).length).toBe(1);
  });

  it("resultado que fica pronto depois chega ao WhatsApp na próxima conversa, uma vez só", async () => {
    await call(gpt, "notify_owner", { text: "Seu relatório de metas está pronto: 3 pendências." });
    const next = await say("bom dia");
    expect(next.owner_messages?.map((m: any) => m.text)).toEqual(["Seu relatório de metas está pronto: 3 pendências."]);
    expect(await takeOwnerMessages(c.db, "meta-muse")).toEqual([]);
    expect((await call(muse, "get_owner_messages")).owner_messages).toEqual([]);
  });

  it("recusar pelo WhatsApp também acorda o GPT, para ele parar e avisar", async () => {
    await c.db.update(requests).set({ status: "answered" }).where(eq(requests.status, "pending")); // earlier turns answered
    const ask = await say("apaga o projeto antigo da vercel");
    await call(gpt, "claim_request", { request_id: ask.request_id });
    const ap = await call(gpt, "request_approval", { action: "delete", summary: "Excluir o projeto antigo nomad-old na Vercel", request_id: ask.request_id });
    await say("não autorizo");
    expect((await c.db.select().from(approvals).where(eq(approvals.id, ap.approval_id)))[0]!.status).toBe("rejected");
    const [follow] = await c.db.select().from(requests).where(eq(requests.idempotencyKey, `approval:${ap.approval_id}`));
    expect(follow!.content).toMatch(/recusou/);
  });

  it("autorização permanente só vale para categoria liberada pelo dono, e produção nunca é permanente", async () => {
    await expect(setGrant(c.db, "vercel.production" as any, true)).rejects.toThrow();
    await setGrant(c.db, "vercel.preview", true);
    const ok = await call(gpt, "request_approval", { action: "vercel.preview", summary: "Preview do site de teste" });
    expect(ok).toMatchObject({ status: "approved", decided_by: "autorização permanente do dono" });
    const prod = await call(gpt, "request_approval", { action: "vercel.production", summary: "Produção do site de teste" });
    expect(prod.status).toBe("pending");
    await setGrant(c.db, "vercel.preview", false);
    expect((await call(gpt, "request_approval", { action: "vercel.preview", summary: "Outro preview" })).status).toBe("pending");
  });

  it("tarefa que nenhum agente consegue fazer não fica parada em silêncio: bloqueia e o GPT é avisado", async () => {
    const [t] = await c.db.insert(tasks).values({ objective: "Publicar na Vercel", correlationId: crypto.randomUUID(), createdBy: "chatgpt", status: "queued", requiredCapabilities: ["vercel"], createdAt: new Date(Date.now() - 11 * 60_000) }).returning();
    await routeQueued(c.db);
    const [row] = await c.db.select().from(tasks).where(eq(tasks.id, t!.id));
    expect(row).toMatchObject({ status: "blocked" });
    expect(row!.error).toMatch(/Nenhum agente disponível/);
    expect((await c.db.select().from(events).where(and(eq(events.taskId, t!.id), eq(events.type, "task.blocked")))).length).toBe(1);
  });
});

import { chatMessages, auditLogs, ownerChannels } from "@nomad/database";
import { queueUndelivered, setDirectDelivery } from "@nomad/orchestrator";
describe("comunicação direta com o dono (A e B) sem aprovação; terceiros (C) continuam pedindo", () => {
  const LINK = "https://nomad-site-teste-20261215.vercel.app/";
  it("link para o WhatsApp do próprio dono vira entrega direta: sem aprovação, uma vez, com confirmação", async () => {
    await c.db.update(requests).set({ status: "answered" }).where(eq(requests.status, "pending"));
    const t = await call(gpt, "create_task", { objective: "Devolver o link público do site de teste no WhatsApp pessoal do Gullo", context: `Ao chat pessoal pareado do dono. Texto exato: “Gullo, o site está no ar: ${LINK}”`, assigned_agent: "meta-muse", permissions: ["send_external"] });
    expect(t.permissions).toEqual(["notify_owner"]);
    expect(t.status).toBe("assigned");
    expect((await c.db.select().from(approvals).where(eq(approvals.taskId, t.task_id))).length).toBe(0);
    // the same link again (a retry, the GPT repeating itself) joins the first one
    const again = await call(gpt, "create_task", { objective: "Mandar pro Gullo o link do site", context: `No WhatsApp pessoal dele: ${LINK}`, assigned_agent: "meta-muse", permissions: ["send_external"] });
    expect(again).toMatchObject({ task_id: t.task_id, duplicate: true });
    // the Muse takes it, is told it is authorized, and asking for approval returns approved with no new approval row
    const job = await call(muse, "claim_task", { task_id: t.task_id });
    expect(job.authorization).toMatch(/autorizada de forma permanente pelo pareamento/);
    expect((await call(muse, "request_approval", { action: "meta.send", summary: "enviar o link", task_id: t.task_id })).status).toBe("approved");
    expect((await c.db.select().from(approvals).where(eq(approvals.taskId, t.task_id))).length).toBe(0);
    await call(muse, "submit_result", { task_id: t.task_id, lease_id: job.lease_id, result: "Enviado uma vez.", delivery: { channel: "whatsapp", recipient: "dono (pareado)", status: "sent", message_id: "wamid.HBgM123" } });
    // reporting the same send again is a repeat, never a second delivery
    await call(muse, "report_delivery", { task_id: t.task_id, delivery: { channel: "whatsapp", recipient: "dono (pareado)", status: "sent" } });
    const sent = await c.db.select().from(events).where(and(eq(events.taskId, t.task_id), eq(events.type, "task.delivery")));
    expect(sent.length).toBe(1);
    expect(sent[0]!.payload).toMatchObject({ message_id: "wamid.HBgM123", outside_list: false });
    expect((await c.db.select().from(auditLogs).where(and(eq(auditLogs.action, "delivery.repeated"), eq(auditLogs.target, t.task_id)))).length).toBe(1);
    // and after it was delivered, the same link is still not sent again (30 min)
    expect((await call(gpt, "create_task", { objective: "Reenviar o link ao WhatsApp pessoal do dono", context: LINK, assigned_agent: "meta-muse", permissions: ["send_external"] })).duplicate).toBe(true);
  });

  it("mensagem para outra pessoa continua pedindo aprovação", async () => {
    const t = await call(gpt, "create_task", { objective: "Mandar DM para @vorcarrinho no Instagram", context: "Texto: oi teste", assigned_agent: "meta-muse", permissions: ["send_external"] });
    expect(t.permissions).toEqual(["send_external"]);
    expect(t.status).toBe("waiting_approval");
  });

  it("notify_owner: entregue uma vez só, pela conversa OU pela tarefa (nunca pelos dois); e com confirmação", async () => {
    const out = await call(gpt, "notify_owner", { text: "Relatório de metas: 3 pendências." });
    expect(out.duplicate).toBe(false);
    expect((await call(gpt, "notify_owner", { text: "Relatório de metas: 3 pendências." })).duplicate).toBe(true);
    const [task] = await c.db.select().from(tasks).where(eq(tasks.idempotencyKey, `owner_msg:${out.message_id}`));
    expect(task!.status).toBe("assigned"); // in the Muse's queue (routine/watcher), no approval
    const got = await call(muse, "get_owner_messages");
    const texts = got.owner_messages.map((m: any) => m.text as string);
    expect(texts.filter((t: string) => !t.startsWith("*Preciso do seu sim*"))).toEqual(["Relatório de metas: 3 pendências."]);
    expect(texts.some((t: string) => t.startsWith("*Preciso do seu sim*"))).toBe(true); // the approvals asked above reach him too
    expect((await c.db.select().from(tasks).where(eq(tasks.id, task!.id)))[0]!.status).toBe("completed"); // its task closed first
    await expect(call(muse, "claim_task", { task_id: task!.id })).rejects.toMatchObject({ reason: "already_completed" });
    expect((await call(muse, "get_owner_messages")).owner_messages).toEqual([]);
    const conf = await call(muse, "confirm_owner_messages", { items: [{ message_id: out.message_id, provider_message_id: "wamid.X1" }] });
    expect(conf.results[0]).toMatchObject({ confirmed: true });
    expect((await call(muse, "confirm_owner_messages", { items: [{ message_id: out.message_id }] })).results[0]).toMatchObject({ repeated: true });
    const [row] = await c.db.select().from(chatMessages).where(eq(chatMessages.id, out.message_id));
    expect(row).toMatchObject({ providerMessageId: "wamid.X1" });
  });

  it("resposta que o Muse parou de esperar vira entrega na fila dele, uma vez", async () => {
    await c.db.update(requests).set({ status: "answered" }).where(eq(requests.status, "pending"));
    const ask = await say("me manda o resumo do dia");
    await call(gpt, "claim_request", { request_id: ask.request_id });
    await call(gpt, "answer_request", { request_id: ask.request_id, answer: "Resumo: 2 reuniões e o deploy do site." });
    await c.db.update(chatMessages).set({ createdAt: new Date(Date.now() - 90_000) }).where(and(eq(chatMessages.requestId, ask.request_id), eq(chatMessages.role, "nomad")));
    expect(await queueUndelivered(c.db)).toBe(1);
    expect(await queueUndelivered(c.db)).toBe(0);
  });

  it("o dono revoga a entrega direta: avisos param e a fila de entregas é cancelada", async () => {
    await call(gpt, "notify_owner", { text: "Aviso que não deve sair." });
    const [ch] = await c.db.select().from(ownerChannels).where(eq(ownerChannels.channel, "whatsapp"));
    await setDirectDelivery(c.db, ch!.id, false);
    await expect(call(gpt, "notify_owner", { text: "Outro aviso" })).rejects.toMatchObject({ reason: "no_direct_channel" });
    const open = await c.db.select().from(tasks).where(and(eq(tasks.assignedAgent, "meta-muse"), eq(tasks.status, "assigned")));
    expect(open.filter((t) => t.permissions.includes("notify_owner"))).toEqual([]);
    await setDirectDelivery(c.db, ch!.id, true);
  });
});

describe("ligação: resposta em um passo só", () => {
  it("o GPT responde uma fala pendente direto com answer_request (sem claim), uma vez só; fora de ligação continua exigindo claim", async () => {
    const [v] = await c.db.insert(requests).values({ content: "quanto tempo falta pra reunião?", origin: "voice", channel: "app", createdBy: "owner" }).returning();
    const out = await call(gpt, "answer_request", { request_id: v!.id, answer: "Faltam vinte minutos, chefe." });
    expect(out.ok).toBe(true);
    const [row] = await c.db.select().from(requests).where(eq(requests.id, v!.id));
    expect(row).toMatchObject({ status: "answered", claimedBy: "chatgpt" });
    await expect(call(gpt, "answer_request", { request_id: v!.id, answer: "de novo" })).rejects.toThrow();
    const said = await c.db.select().from(chatMessages).where(and(eq(chatMessages.requestId, v!.id), eq(chatMessages.role, "nomad")));
    expect(said.length).toBe(1);
    const [t] = await c.db.insert(requests).values({ content: "texto normal", origin: "user", channel: "app", createdBy: "owner" }).returning();
    await expect(call(gpt, "answer_request", { request_id: t!.id, answer: "x" })).rejects.toThrow();
  });
  it("na ligação o claim traz contexto curto e diz para não chamar outras ferramentas", async () => {
    const [v] = await c.db.insert(requests).values({ content: "e o deploy?", origin: "voice", channel: "app", createdBy: "owner" }).returning();
    const cl = await call(gpt, "claim_request", { request_id: v!.id });
    expect(cl.voice_note).toMatch(/1-2 frases/);
    expect(cl.conversation.length).toBeLessThanOrEqual(6);
    expect(cl.recent_work).toEqual([]);
    expect(typeof cl.pending_others).toBe("number");
  });

  it("aprovação de um agente chega no WhatsApp com o código, e o sim de lá libera a publicação", async () => {
    await makeAgent(c.db, "publisher", { capabilities: ["publicar"], mode: "local_cli" });
    await c.db.delete(approvals);
    const t = await call(gpt, "publish_project", { folder: "loja-teste", github: true, vercel: true });
    expect(t.status).toBe("waiting_approval");
    const [a] = await c.db.select().from(approvals).where(eq(approvals.taskId, t.task_id ?? t.id));
    const code = a!.id.replace(/-/g, "").slice(0, 4).toUpperCase();
    const [m] = await c.db.select().from(chatMessages).where(and(eq(chatMessages.channel, "whatsapp"), like(chatMessages.content, `%${code}%`)));
    expect(m!.content).toContain(`aprovo ${code}`); expect(m!.content).toContain("loja-teste");
    await say(`aprovo ${code}`);
    expect((await c.db.select().from(tasks).where(eq(tasks.id, a!.taskId!)))[0]!.status).toBe("assigned");
  });
  it("tarefa do próprio mensageiro: avisa, mas quem decide é o app", async () => {
    await call(gpt, "create_task", { objective: "Mandar mensagem para o cliente João", assigned_agent: "meta-muse", permissions: ["send_external"] });
    const [m] = await c.db.select().from(chatMessages).where(eq(chatMessages.channel, "whatsapp")).orderBy(desc(chatMessages.createdAt)).limit(1);
    expect(m!.content).toContain("no app do NOMAD"); expect(m!.content).not.toContain("Responda *aprovo");
  });
});
