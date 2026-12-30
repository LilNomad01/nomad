/**
 * Claude Code in the cloud, started by Anthropic's official trigger (scheduled task with an API trigger).
 * The real MCP server and database; only Anthropic's /fire endpoint is replaced by a recorder here (its real behaviour
 * is checked end to end in production, with a real task). What is proven here: one fire per task even under races,
 * the exact request, retries and the provider's limits, the life of the dispatch (fired → started → claimed →
 * delivered) through the real MCP tools, and the NOMAD Cloud connector getting the claude-cloud identity.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { agentDispatches, agentMessages, agents, tasks } from "@nomad/database";
import { createTask, deliverableAgents, dispatchRoutine, routineUpkeep, saveRoutineConfig, seedAgents } from "@nomad/orchestrator";
import { issueToken } from "@nomad/security";
import { createMcpApp, listen } from "../apps/mcp-server/src/server";
import { freshDb, OWNER } from "./helpers";

const URL_OK = "https://api.anthropic.com/v1/claude_code/routines/trig_01ABCDEFGHJKLMNOPQRSTUVW/fire";
const TOKEN = `sk-ant-oat01-${"x".repeat(40)}`;
let c: Awaited<ReturnType<typeof freshDb>>, app: ReturnType<typeof createMcpApp>, server: Awaited<ReturnType<typeof listen>>, base: string;
let fires: { url: string; headers: Record<string, string>; body: any }[] = [];
let reply: (n: number) => { status: number; body: unknown; headers?: Record<string, string> } = (n) => ({ status: 200, body: { type: "routine_fire", claude_code_session_id: `session_${n}`, claude_code_session_url: `https://claude.ai/code/session_${n}` } });
const realFetch = globalThis.fetch;

beforeAll(async () => {
  c = await freshDb();
  await seedAgents(c.db);
  const port = 19900 + Math.floor(Math.random() * 90);
  base = `http://127.0.0.1:${port}`;
  app = createMcpApp({ db: c.db, publicUrl: base, ratePerMinute: 1000 });
  server = await listen(app, port);
  // only Anthropic's endpoint is intercepted; everything else (the MCP client) goes through
  vi.stubGlobal("fetch", async (input: any, init?: any) => {
    const u = String(input?.url ?? input);
    if (!u.startsWith("https://api.anthropic.com/")) return realFetch(input, init);
    const h = Object.fromEntries(Object.entries(init?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
    fires.push({ url: u, headers: h, body: JSON.parse(init.body) });
    const r = reply(fires.length);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json", ...(r.headers ?? {}) } });
  });
});
afterAll(async () => { vi.unstubAllGlobals(); await server.close(); await app.close(); await c.pool.end(); });
beforeEach(() => { fires = []; reply = (n) => ({ status: 200, body: { type: "routine_fire", claude_code_session_id: `session_${n}`, claude_code_session_url: `https://claude.ai/code/session_${n}` } }); });

async function client(token: string, path = "/mcp") {
  const cl = new Client({ name: "teste", version: "1" });
  await cl.connect(new StreamableHTTPClientTransport(new URL(`${base}${path}`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return cl;
}
async function call(cl: Client, name: string, args: Record<string, unknown> = {}) {
  const r: any = await cl.callTool({ name, arguments: args });
  const data = JSON.parse(r.content[0].text);
  if (r.isError) throw Object.assign(new Error(data.message), data);
  return data;
}
const dispatch = async (taskId: string) => (await c.db.select().from(agentDispatches).where(eq(agentDispatches.taskId, taskId)))[0]!;
const newTask = (objective: string) => createTask(c.db, { objective, assignedAgent: "claude-cloud", context: "", requiredCapabilities: [], permissions: [], expectedOutput: "" } as any, "user");

describe("Claude Code na nuvem pelo gatilho oficial", () => {
  it("sem gatilho configurado: nada é disparado e a tarefa espera, dizendo o porquê", async () => {
    const { task } = await newTask("ler o README do projeto");
    expect(fires).toHaveLength(0);
    expect((await dispatchRoutine(c.db, task.id)).why).toContain("não configurado");
    await c.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, task.id));
  });

  it("token e URL validados e selados; o claude-cloud passa a ser acionado por gatilho", async () => {
    await expect(saveRoutineConfig(c.db, "https://evil.example/fire", TOKEN)).rejects.toThrow(/Fire URL/);
    await expect(saveRoutineConfig(c.db, URL_OK, "abc")).rejects.toThrow(/Token/);
    await saveRoutineConfig(c.db, URL_OK, TOKEN);
    const [a] = await c.db.select().from(agents).where(eq(agents.slug, "claude-cloud"));
    expect(a).toMatchObject({ mode: "routine", supportsExternalTrigger: true });
  });

  it("atribuir dispara na hora, uma vez, com o pedido oficial; a sessão assume e entrega pelo MCP", async () => {
    const { task } = await newTask("ler a página inicial do site e resumir em 3 linhas");
    expect(fires).toHaveLength(1);
    expect(fires[0]!.url).toBe(URL_OK);
    expect(fires[0]!.headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, "anthropic-beta": "experimental-cc-routine-2026-04-01", "anthropic-version": "2023-06-01" });
    expect(fires[0]!.body).toEqual({ text: `NOMAD task_id=${task.id}` }); // only the id travels in the trigger
    let d = await dispatch(task.id);
    expect(d).toMatchObject({ status: "fired", attempts: 1, sessionId: "session_1" });
    // the same task again (upkeep, another server): no second session
    await dispatchRoutine(c.db, task.id); await routineUpkeep(c.db);
    expect(fires).toHaveLength(1);

    // the cloud session, as the claude-cloud identity, takes and delivers the task through the MCP
    const [cloud] = await c.db.select().from(agents).where(eq(agents.slug, "claude-cloud"));
    const cl = await client(await issueToken(c.db, cloud!.id), "/mcp/cloud");
    const claimed = await call(cl, "claim_task", { task_id: task.id });
    expect(claimed.task_id ?? claimed.id).toBe(task.id);
    d = await dispatch(task.id);
    expect(d.claimedAt).toBeTruthy();
    expect(d.startedAt).toBeTruthy();
    const lease = claimed.lease_id;
    await call(cl, "submit_result", { task_id: task.id, ...(lease ? { lease_id: lease } : {}), result: "Resumo: três linhas.", evidence: "lido às 10:00" });
    d = await dispatch(task.id);
    expect(d).toMatchObject({ status: "delivered" });
    expect(d.deliveredAt!.getTime()).toBeGreaterThanOrEqual(d.claimedAt!.getTime());
    expect(d.claimedAt!.getTime()).toBeGreaterThanOrEqual(d.firedAt!.getTime());
    await cl.close();
  });

  it("corrida entre servidores: três disparos simultâneos da mesma tarefa viram um só", async () => {
    const { task } = await newTask("conferir a lista de tarefas");
    expect(fires).toHaveLength(1);
    await c.db.update(agentDispatches).set({ status: "queued" }).where(eq(agentDispatches.taskId, task.id)); // as if it never fired
    fires = [];
    await Promise.all([dispatchRoutine(c.db, task.id), dispatchRoutine(c.db, task.id), dispatchRoutine(c.db, task.id)]);
    expect(fires).toHaveLength(1);
    await c.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, task.id));
  });

  it("limite do provedor (429) e falhas: tentativas limitadas com espera; token recusado bloqueia na hora", async () => {
    reply = () => ({ status: 429, body: { error: { type: "rate_limit_error", message: "too many" } }, headers: { "retry-after": "120" } });
    const { task } = await newTask("ler o status do deploy");
    let d = await dispatch(task.id);
    expect(d).toMatchObject({ status: "retry", attempts: 1, httpStatus: 429 });
    expect(d.nextAttemptAt!.getTime() - Date.now()).toBeGreaterThan(100_000); // honours Retry-After
    expect((await dispatchRoutine(c.db, task.id)).why).toContain("aguardando"); // not before its time
    for (let i = 0; i < 2; i++) { await c.db.update(agentDispatches).set({ nextAttemptAt: new Date(0) }).where(eq(agentDispatches.taskId, task.id)); await dispatchRoutine(c.db, task.id); }
    d = await dispatch(task.id);
    expect(d).toMatchObject({ status: "failed", attempts: 3 });
    const [t] = await c.db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(t).toMatchObject({ status: "blocked" });
    expect(t!.error).toContain("Não consegui iniciar o Claude Code na nuvem");

    fires = []; reply = () => ({ status: 401, body: { error: { type: "authentication_error", message: "invalid token" } } });
    const { task: t2 } = await newTask("ler o changelog");
    expect(fires).toHaveLength(1);
    expect(await dispatch(t2.id)).toMatchObject({ status: "failed", attempts: 1, httpStatus: 401 });
    const [b] = await c.db.select().from(tasks).where(eq(tasks.id, t2.id));
    expect(b!.error).toContain("token do gatilho foi recusado");
  });

  it("sessão que não assumiu em 20 min: um novo início, nunca para tarefa já assumida", async () => {
    const { task } = await newTask("ler as issues abertas");
    expect(fires).toHaveLength(1);
    await c.db.update(agentDispatches).set({ firedAt: new Date(Date.now() - 25 * 60_000) }).where(eq(agentDispatches.taskId, task.id));
    await routineUpkeep(c.db);
    expect(fires).toHaveLength(2);
    expect(await dispatch(task.id)).toMatchObject({ status: "fired", attempts: 2 });
    await c.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, task.id));
  });

  it("tarefa que precisa de aprovação só dispara depois do sim do dono", async () => {
    const { task } = await createTask(c.db, { objective: "publicar o post", assignedAgent: "claude-cloud", context: "", requiredCapabilities: [], permissions: ["publish"], expectedOutput: "" } as any, "chatgpt");
    expect(task.status).toBe("waiting_approval");
    expect(fires).toHaveLength(0);
  });

  it("conector NOMAD Cloud (…/mcp/cloud) do claude.ai: só pode ser o claude-cloud; o conector normal continua claude-app", async () => {
    await c.db.insert(agents).values({ slug: "claude-app", name: "Claude (app)", provider: "Anthropic", mode: "mcp_pull", capabilities: [], scopes: ["tasks:read"] }).onConflictDoNothing();
    const meta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json() as any;
    expect((await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp/cloud`)).json() as any).resource).toBe(`${base}/mcp/cloud`);
    const redirect_uri = "https://claude.ai/api/mcp/auth_callback";
    const reg = await (await fetch(meta.registration_endpoint, { method: "POST", body: JSON.stringify({ client_name: "Claude", redirect_uris: [redirect_uri] }) })).json() as any;
    const verifier = randomBytes(40).toString("base64url");
    const params = (resource: string) => ({ response_type: "code", client_id: reg.client_id, redirect_uri, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s", resource });
    const page = await (await fetch(`${meta.authorization_endpoint}?${new URLSearchParams(params(`${base}/mcp/cloud`))}`)).text();
    expect(page).toContain("Claude Code na nuvem");
    expect(page).not.toContain("Claude (app)");
    const normal = await (await fetch(`${meta.authorization_endpoint}?${new URLSearchParams(params(`${base}/mcp`))}`)).text();
    expect(normal).toContain("Claude (app)");
    expect(normal).not.toContain("Claude Code na nuvem");
    // trying to take claude-app through the cloud resource is refused
    const wrong = await fetch(meta.authorization_endpoint, { method: "POST", redirect: "manual", body: new URLSearchParams({ ...params(`${base}/mcp/cloud`), agent: "claude-app", email: OWNER.email, password: OWNER.password }) });
    expect(wrong.status).toBe(401);
    const ok = await fetch(meta.authorization_endpoint, { method: "POST", redirect: "manual", body: new URLSearchParams({ ...params(`${base}/mcp/cloud`), agent: "claude-cloud", email: OWNER.email, password: OWNER.password }) });
    expect(ok.status).toBe(302);
    const code = new URL(ok.headers.get("location")!).searchParams.get("code")!;
    const tokens = await (await fetch(meta.token_endpoint, { method: "POST", body: new URLSearchParams({ client_id: reg.client_id, grant_type: "authorization_code", code, redirect_uri, code_verifier: verifier }) })).json() as any;
    const cl = await client(tokens.access_token, "/mcp/cloud");
    const perm = await call(cl, "get_agent_permissions"); expect(perm.identity ?? perm.data?.identity).toBe("claude-cloud");
    await cl.close();
  });

  it("claude-cloud só assume tarefa que o NOMAD disparou (o conector NOMAD Cloud é compartilhado por todo o Claude)", async () => {
    const [cloud] = await c.db.select().from(agents).where(eq(agents.slug, "claude-cloud"));
    // a task put straight in the queue for claude-cloud, never fired: a chat or Duet holding the connector cannot take it
    const [loose] = await c.db.insert(tasks).values({ objective: "ler algo", assignedAgent: "claude-cloud", status: "assigned", permissions: [], correlationId: crypto.randomUUID(), createdBy: "user" } as any).returning();
    const cl = await client(await issueToken(c.db, cloud!.id), "/mcp/cloud");
    const none = await call(cl, "claim_task", { task_id: loose!.id }).catch((e) => e);
    expect(none?.task_id ?? none?.id).toBeUndefined();
    expect((await c.db.select().from(tasks).where(eq(tasks.id, loose!.id)))[0]!.status).toBe("assigned");
    // once the NOMAD fired a session for it, that session can take it
    await c.db.insert(agentDispatches).values({ taskId: loose!.id, agent: "claude-cloud", status: "fired", attempts: 1, firedAt: new Date() });
    const ok = await call(cl, "claim_task", { task_id: loose!.id });
    expect(ok.task_id ?? ok.id).toBe(loose!.id);
    await cl.close();
    await c.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, loose!.id));
  });

  it("conector NOMAD Duet (…/mcp/duet): só pode ser o claude-duet, recebe o roteiro de check-in e manda pensamento autônomo ao coordenador", async () => {
    const meta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json() as any;
    expect((await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp/duet`)).json() as any).resource).toBe(`${base}/mcp/duet`);
    expect((await fetch(`${base}/.well-known/oauth-protected-resource/mcp/outro`)).status).not.toBe(200);
    const redirect_uri = "https://claude.ai/api/mcp/auth_callback";
    const reg = await (await fetch(meta.registration_endpoint, { method: "POST", body: JSON.stringify({ client_name: "Claude", redirect_uris: [redirect_uri] }) })).json() as any;
    const verifier = randomBytes(40).toString("base64url");
    const params = { response_type: "code", client_id: reg.client_id, redirect_uri, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s", resource: `${base}/mcp/duet` };
    const page = await (await fetch(`${meta.authorization_endpoint}?${new URLSearchParams(params)}`)).text();
    expect([...page.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1])).toEqual(["claude-duet"]);
    for (const other of ["claude-app", "claude-cloud"]) {
      const r = await fetch(meta.authorization_endpoint, { method: "POST", redirect: "manual", body: new URLSearchParams({ ...params, agent: other, email: OWNER.email, password: OWNER.password }) });
      expect(r.status).toBe(401);
    }
    const ok = await fetch(meta.authorization_endpoint, { method: "POST", redirect: "manual", body: new URLSearchParams({ ...params, agent: "claude-duet", email: OWNER.email, password: OWNER.password }) });
    expect(ok.status).toBe(302);
    const code = new URL(ok.headers.get("location")!).searchParams.get("code")!;
    const tokens = await (await fetch(meta.token_endpoint, { method: "POST", body: new URLSearchParams({ client_id: reg.client_id, grant_type: "authorization_code", code, redirect_uri, code_verifier: verifier }) })).json() as any;
    const cl = await client(tokens.access_token, "/mcp/duet");
    const perm = await call(cl, "get_agent_permissions");
    expect(perm.identity).toBe("claude-duet");
    expect(perm.check_in).toContain("send_agent_message");
    const sent = await call(cl, "send_agent_message", { to: "chatgpt", kind: "opportunity", priority: "normal", body: "Teste: 3 tarefas do Claude app esperando há mais de 10 h." });
    const [m] = await c.db.select().from(agentMessages).where(eq(agentMessages.id, sent.message_id));
    expect(m).toMatchObject({ fromAgent: "claude-duet", toAgent: "chatgpt", kind: "opportunity", status: "received" });
    const [a] = await c.db.select().from(agents).where(eq(agents.slug, "claude-duet"));
    expect(a!.integrationLevel).toBe("communication_validated");
    await cl.close();
    // the other identities get no check-in routine
    const [cloud] = await c.db.select().from(agents).where(eq(agents.slug, "claude-cloud"));
    const cc = await client(await issueToken(c.db, cloud!.id), "/mcp/cloud");
    expect((await call(cc, "get_agent_permissions")).check_in).toBeUndefined();
    await cc.close();
  });

  it("o coordenador sabe quem começa sozinho: claude-app espera o dono, claude-cloud começa na hora", async () => {
    const [app] = await c.db.select().from(agents).where(eq(agents.slug, "claude-app"));
    // recent activity on the Claude app identity (the owner's own chats and scheduled tasks) does not make it ready
    await c.db.update(agents).set({ lastHeartbeatAt: new Date(), integrationLevel: "execution_validated" }).where(eq(agents.id, app!.id));
    const ready = await deliverableAgents(c.db);
    expect(ready.has("claude-app")).toBe(false);
    expect(ready.has("claude-cloud")).toBe(true);
    const [gpt] = await c.db.select().from(agents).where(eq(agents.slug, "chatgpt"));
    await c.db.update(agents).set({ scopes: [...new Set([...(gpt!.scopes ?? []), "tasks:create", "agents:read"])] }).where(eq(agents.id, gpt!.id));
    const cl = await client(await issueToken(c.db, gpt!.id));
    const list = await call(cl, "list_agents");
    const arr = Array.isArray(list) ? list : list.data;
    expect(arr.find((x: any) => x.slug === "claude-cloud")).toMatchObject({ starts_now: true });
    expect(arr.find((x: any) => x.slug === "claude-app")).toMatchObject({ starts_now: false });
    // a task for claude-app is created as asked, and the answer says at once that it will wait for the owner
    const waiting = await call(cl, "create_task", { objective: "criar o site X", assigned_agent: "claude-app", permissions: ["fs:read"] });
    expect(waiting.starts_now).toBe(false);
    expect(waiting.starts).toContain("claude-cloud");
    expect(fires).toHaveLength(0);
    // for claude-cloud the session starts at once and nothing is said
    const now = await call(cl, "create_task", { objective: "criar o site Y", assigned_agent: "claude-cloud", permissions: ["fs:read"] });
    expect(now.starts_now).toBeUndefined();
    expect(fires).toHaveLength(1);
    await cl.close();
    for (const id of [waiting.task_id ?? waiting.id, now.task_id ?? now.id]) await c.db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.id, id));
  });
});
