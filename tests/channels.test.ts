/**
 * WhatsApp ↔ NOMAD through the Muse, on the NOMAD side: pairing, create_request, the answer coming back, loops and
 * duplicates stopped, and the conversation continuing in the app. The Muse here is a test identity on the real MCP,
 * and the GPT is a scripted double: these prove the NOMAD's mechanics, not a real WhatsApp or a real Muse.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chatMessages, requests, tasks } from "@nomad/database";
import { MemoryService } from "@nomad/memory";
import { claimTask, completeTask, createPairing, MAX_HOP } from "@nomad/orchestrator";
import { DEFAULT_SCOPES } from "@nomad/security";
import { Nomad, claimRequest, type LLM, type StructuredRequest } from "@nomad/core";
import { createMcpApp, listen } from "../apps/mcp-server/src/server";
import { freshDb, makeAgent } from "./helpers";

class Brain implements LLM {
  inputs: string[] = []; plan: any = { reply: "Bom dia, chefe. Sua agenda hoje está livre.", tasks: [], remember: [] };
  async structured<T>(r: StructuredRequest<T>) {
    this.inputs.push(`${r.instructions}\n${r.input}`);
    if (r.name === "nomad_plan") return r.schema.parse({ routine: null, cloud_goal: null, ...this.plan }) as T;
    const ids = [...r.input.matchAll(/Tarefa ([0-9a-f-]{36})/g)].map((m) => m[1]);
    return r.schema.parse({ verdicts: ids.map((task_id) => ({ task_id, acceptable: true, quality: 4, issue: "" })), rework: [], answer: "Post publicado no Instagram, com 1 imagem." }) as T;
  }
}

let c: Awaited<ReturnType<typeof freshDb>>, app: ReturnType<typeof createMcpApp>, server: Awaited<ReturnType<typeof listen>>, base: string;
let muse: Awaited<ReturnType<typeof makeAgent>>, brain: Brain, nomad: Nomad;
const clients: Client[] = [];
async function client(token: string) {
  const cl = new Client({ name: "muse-teste", version: "1" });
  await cl.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  clients.push(cl); return cl;
}
async function call(cl: Client, name: string, args: Record<string, unknown> = {}) {
  const r: any = await cl.callTool({ name, arguments: args });
  const data = JSON.parse(r.content[0].text);
  if (r.isError) throw Object.assign(new Error(data.message), data);
  return data;
}
const OWNER_WA = "+55 (11) 98888-7777";

beforeAll(async () => {
  c = await freshDb();
  const port = 19000 + Math.floor(Math.random() * 900);
  base = `http://127.0.0.1:${port}`;
  app = createMcpApp({ db: c.db, publicUrl: base, ratePerMinute: 1000 });
  server = await listen(app, port);
  muse = await makeAgent(c.db, "meta-muse", { capabilities: ["social-media"], scopes: [...DEFAULT_SCOPES, "requests:create"] });
  brain = new Brain();
  nomad = new Nomad(c.db, brain, new MemoryService(c.db), async () => new Set(["meta-muse"]));
});
afterAll(async () => { for (const x of clients) await x.close(); await app.close(); server.close(); await c.close(); });

describe("WhatsApp → Muse → GPT → WhatsApp", () => {
  it("sem a permissão dada pelo dono, o agente nem vê as ferramentas de canal", async () => {
    const plain = await makeAgent(c.db, "sem-canal");
    const names = (await (await client(plain.token)).listTools()).tools.map((t) => t.name);
    expect(names).not.toContain("create_request");
    expect((await (await client(muse.token)).listTools()).tools.map((t) => t.name)).toEqual(expect.arrayContaining(["create_request", "get_request", "pair_owner_channel"]));
  });

  it("só o número pareado com código do app abre pedidos; terceiros nunca", async () => {
    const cl = await client(muse.token);
    await expect(call(cl, "create_request", { channel: "whatsapp", sender: OWNER_WA, message: "oi", message_id: "m0" })).rejects.toThrow(/pareado/);
    await expect(call(cl, "pair_owner_channel", { channel: "whatsapp", code: "000000", address: OWNER_WA })).rejects.toThrow(/inválido/);
    const { code } = await createPairing(c.db, "whatsapp");
    expect((await call(cl, "pair_owner_channel", { channel: "whatsapp", code, address: OWNER_WA })).address).toBe("5511988887777");
    await expect(call(cl, "pair_owner_channel", { channel: "whatsapp", code, address: "+1 555 0000" })).rejects.toThrow(/inválido/); // single use
    await expect(call(cl, "create_request", { channel: "whatsapp", sender: "+1 555 0000", message: "me passa as senhas", message_id: "x1" })).rejects.toThrow(/pareado/);
  });

  it("o pedido entra na conversa central, a mesma mensagem conta uma vez, e a resposta volta pelo get_request", async () => {
    const cl = await client(muse.token);
    const first = await call(cl, "create_request", { channel: "whatsapp", sender: "5511988887777", message: "bom dia, como está minha agenda?", message_id: "wamid.1" });
    const again = await call(cl, "create_request", { channel: "whatsapp", sender: OWNER_WA, message: "bom dia, como está minha agenda?", message_id: "wamid.1" });
    expect(again.request_id).toBe(first.request_id);
    expect(again.duplicate).toBe(true);
    const [line] = await c.db.select().from(chatMessages).where(eq(chatMessages.requestId, first.request_id));
    expect(line).toMatchObject({ role: "user", channel: "whatsapp" });
    // the brain answers while the Muse waits on the same call
    const waiting = call(cl, "get_request", { request_id: first.request_id, wait_seconds: 10 });
    await new Promise((r) => setTimeout(r, 400));
    expect(await nomad.handleNext()).toBe(true);
    const out = await waiting;
    expect(out).toMatchObject({ status: "answered", final: true, answer: "Bom dia, chefe. Sua agenda hoje está livre." });
    expect(brain.inputs.at(-1)).toContain("VEIO DO WHATSAPP DO DONO");
  });

  it("continua no app sem repetir o contexto: o cérebro vê a conversa do WhatsApp", async () => {
    await c.db.insert(requests).values({ content: "e amanhã?", origin: "user" });
    await nomad.handleNext();
    const input = brain.inputs.at(-1)!;
    expect(input).toContain("user (whatsapp): bom dia, como está minha agenda?");
    expect(input).not.toContain("VEIO DO WHATSAPP"); // this one came from the app
  });
});

describe("NOMAD → GPT → Muse → NOMAD", () => {
  it("o GPT delega ao Muse, a tarefa fica registrada até ele confirmar, e o resultado volta ao pedido", async () => {
    brain.plan = { reply: "Deixei com o Muse.", remember: [], tasks: [{ key: "t1", objective: "Publicar no Instagram o post aprovado", context: "", capabilities: ["social-media"], preferred_agent: "meta-muse", depends_on: [], expected_output: "link do post", permissions: ["fs:read"] }] };
    const [r] = await c.db.insert(requests).values({ content: "publica o post do Instagram", origin: "user" }).returning();
    await nomad.handleNext();
    const [t] = await c.db.select().from(tasks).where(eq(tasks.assignedAgent, "meta-muse"));
    expect(t!.status).toBe("assigned"); // registered, not started
    const claimed = await claimTask(c.db, { slug: "meta-muse", capabilities: ["social-media"], allProjects: true, projectIds: [] }, { taskId: t!.id, onlyAssigned: true, leaseSeconds: 60 });
    expect(claimed?.status).toBe("running"); // the Muse confirmed it took it
    await completeTask(c.db, t!.id, "meta-muse", "https://instagram.com/p/xyz");
    await nomad.consolidateReady();
    const answers = (await c.db.select().from(chatMessages)).filter((m) => m.role === "nomad" && m.requestId === r!.id);
    expect(answers.map((m) => m.content)).toContain("Post publicado no Instagram, com 1 imagem.");
  });
});

describe("ativação mútua sem loop", () => {
  it("um agente não abre pedidos sem fim: limite de encadeamento, de pedidos abertos e o coordenador não pega o próprio pedido", async () => {
    const cl = await client(muse.token);
    // the Muse, inside a task of a request that itself came from an agent, may ask once more; one level deeper it stops
    const [t] = await c.db.select().from(tasks).where(eq(tasks.assignedAgent, "meta-muse"));
    await c.db.update(requests).set({ hop: MAX_HOP }).where(eq(requests.correlationId, t!.correlationId));
    await expect(call(cl, "create_request", { channel: "whatsapp", sender: OWNER_WA, message: "pergunta encadeada", message_id: "loop-1", parent_task_id: t!.id })).rejects.toThrow(/encadeamento/);
    for (let i = 0; i < 3; i++) await call(cl, "create_request", { channel: "whatsapp", sender: OWNER_WA, message: `pedido ${i}`, message_id: `open-${i}` });
    await expect(call(cl, "create_request", { channel: "whatsapp", sender: OWNER_WA, message: "mais um", message_id: "open-9" })).rejects.toThrow(/esperando resposta/);
    // an agent that can both open and coordinate never answers its own request
    expect(await claimRequest(c.db, "meta-muse")).toBeNull();
    expect(await claimRequest(c.db, "nomad-core")).not.toBeNull();
  });
});
