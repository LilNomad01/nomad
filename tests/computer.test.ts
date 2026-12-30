/**
 * NOMAD Cloud Computer with a recording provider in place of E2B. What this proves is the NOMAD's own logic: reuse,
 * limits, the owner's control, the approval bound to the exact actions and used once, live view handed out and
 * stopped, idle shutdown. It does not prove that E2B works: that is checked with a real computer (see the report).
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { computerSessions } from "@nomad/database";
import { actWith, activeComputers, computerUpkeep, decideApproval, saveComputerConfig, setComputerProviderForTests, stopComputer, takeOverComputer, giveBackComputer, watchComputer, unwatchComputer, type ComputerMachine, type ComputerProvider, type Primitives } from "@nomad/orchestrator";
import { readFileSync } from "node:fs";
import { cloudOrder } from "@nomad/shared";
import { createMcpApp, listen } from "../apps/mcp-server/src/server";
import { freshDb, makeAgent } from "./helpers";

let c: Awaited<ReturnType<typeof freshDb>>, app: ReturnType<typeof createMcpApp>, server: Awaited<ReturnType<typeof listen>>, base: string, gpt: { token: string };
let log: string[] = [];
let n = 0;
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const fake: ComputerProvider = {
  name: "fake",
  embeddable: true,
  maxMinutes: 55,
  viewerUrl: (st, interactive) => `https://${st.host}/vnc.html?autoconnect=true${interactive ? "" : "&view_only=true"}&password=${st.key}`,
  create: async (o) => { log.push(`create ${o.timeoutMs} ${o.metadata.agent}`); return machine(`sbx_${++n}`); },
  connect: async (id) => { log.push(`connect ${id}`); return machine(id); },
  kill: async (id) => { log.push(`kill ${id}`); },
};
function machine(id: string): ComputerMachine {
  const prim: Primitives = {
    screenshot: async () => { log.push("screenshot"); return PNG; },
    click: async (x, y, b, d) => { log.push(`click ${x},${y} ${b}${d ? " double" : ""}`); },
    move: async (x, y) => { log.push(`move ${x},${y}`); },
    type: async (t) => { log.push(`type ${t}`); },
    press: async (k) => { log.push(`press ${[k].flat().join("+")}`); },
    scroll: async (d, a) => { log.push(`scroll ${d} ${a}`); },
    launch: async (a) => { log.push(`launch ${a}`); },
    open: async (u) => { log.push(`open ${u}`); },
    run: async (cmd) => { log.push(`run ${cmd}`); return cmd.includes("falha") ? { stdout: "", stderr: "erro", exitCode: 2 } : { stdout: "ok", stderr: "", exitCode: 0 }; },
    title: async () => "Chrome",
  };
  return {
    id, screenshot: prim.screenshot, act: (actions, o) => actWith(prim, actions, o),
    setOwner: async (h) => { log.push(`owner ${h}`); },
    streamStart: async () => { log.push("stream start"); return { key: `k${n}`, host: `6080-${id}.e2b.app` }; },
    streamStop: async () => { log.push("stream stop"); },
    kill: async () => { log.push(`kill ${id}`); },
  };
}

beforeAll(async () => {
  c = await freshDb();
  const port = 19800 + Math.floor(Math.random() * 90);
  base = `http://127.0.0.1:${port}`;
  app = createMcpApp({ db: c.db, publicUrl: base, ratePerMinute: 1000 });
  server = await listen(app, port);
  gpt = await makeAgent(c.db, "chatgpt", { scopes: ["brain:coordinate", "approvals:request"] });
});
afterAll(async () => { setComputerProviderForTests(null); await server.close(); await app.close(); await c.pool.end(); });
beforeEach(() => { log = []; });

async function client(token: string) {
  const cl = new Client({ name: "teste", version: "1" });
  await cl.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return cl;
}
async function call(cl: Client, name: string, args: Record<string, unknown> = {}) {
  const r: any = await cl.callTool({ name, arguments: args });
  const txt = r.content.find((x: any) => x.type === "text")?.text ?? "{}";
  const data = JSON.parse(txt);
  if (r.isError) throw Object.assign(new Error(data.message), data);
  return { ...data, image: r.content.find((x: any) => x.type === "image") };
}

describe("NOMAD Cloud Computer", () => {
  it("desligado e sem chave: não liga nada e diz o motivo", async () => {
    const cl = await client(gpt.token);
    await saveComputerConfig(c.db, { enabled: false });
    await expect(call(cl, "cloud_computer_create", { goal: "abrir um site" })).rejects.toMatchObject({ reason: "computer_off" });
    await expect(call(cl, "cloud_computer_screenshot")).rejects.toMatchObject({ reason: "computer_none" });
    await saveComputerConfig(c.db, { enabled: true });
    await expect(saveComputerConfig(c.db, { key: "sk-errada" })).rejects.toThrow(/e2b_/);
    await cl.close();
  });

  it("liga, reaproveita na mesma conversa, respeita o limite e age em ordem até a primeira falha", async () => {
    setComputerProviderForTests(fake);
    const cl = await client(gpt.token);
    const req = crypto.randomUUID();
    const s = await call(cl, "cloud_computer_create", { goal: "pesquisar preço", request_id: req, minutes: 10 });
    expect(s).toMatchObject({ status: "running", reused: false });
    expect(log).toContain("create 660000 chatgpt"); // the provider ends it by itself one minute after the session's limit
    expect((await call(cl, "cloud_computer_create", { goal: "pesquisar preço", request_id: req })).session_id).toBe(s.session_id);
    // another order uses the computer that is on: the screen he watches is the one the agent controls
    expect(await call(cl, "cloud_computer_create", { goal: "outra coisa" })).toMatchObject({ session_id: s.session_id, reused: true });
    const other = await call(cl, "cloud_computer_create", { goal: "outra coisa", new: true });
    expect(other.session_id).not.toBe(s.session_id);
    await expect(call(cl, "cloud_computer_create", { goal: "terceira", new: true })).rejects.toMatchObject({ reason: "computer_limit" });
    await call(cl, "cloud_computer_stop", { session_id: other.session_id });

    log = [];
    const r = await call(cl, "cloud_computer_execute", { session_id: s.session_id, observe: true, actions: [
      { do: "open", url: "https://example.com" }, { do: "click", x: 100, y: 200 }, { do: "type", text: "fone bluetooth" }, { do: "press", keys: "enter" },
      { do: "run", cmd: "echo falha" }, { do: "click", x: 1, y: 1 } ] });
    expect(r.done.map((d: any) => d.ok)).toEqual([true, true, true, true, false]); // stopped at the failing command
    expect(log).not.toContain("click 1,1 left");
    expect(r.image?.mimeType).toBe("image/png"); // observe: the screen comes back as an image for the GPT
    const [row] = await c.db.select().from(computerSessions).where(eq(computerSessions.id, s.session_id));
    expect(row).toMatchObject({ actions: 5, activity: expect.stringContaining("falhou") });
    await cl.close();
  });

  it("abra o YouTube: uma chamada, a mesma sessão, e dois pedidos simultâneos ligam um computador só", async () => {
    for (const x of await activeComputers(c.db)) await stopComputer(c.db, x.session_id, "owner");
    log = [];
    const cl = await client(gpt.token);
    const [a, b] = await Promise.all([0, 1].map(() => call(cl, "cloud_computer_navigate", { url: "https://www.youtube.com" })));
    expect(a.session_id).toBe(b.session_id);
    expect(log.filter((l) => l.startsWith("create"))).toHaveLength(1);
    expect(log.filter((l) => l === "open https://www.youtube.com")).toHaveLength(2);
    expect(await call(cl, "cloud_computer_stream")).toMatchObject({ session_id: a.session_id });
    expect((await call(cl, "cloud_computer_screenshot")).image?.mimeType).toBe("image/png");
    await cl.close();
  });

  it("clique em botão que paga, envia, publica ou apaga pede o seu sim; os comuns não", async () => {
    log = [];
    const cl = await client(gpt.token);
    for (const target of ["Pagar agora", "Enviar mensagem", "Excluir conta"]) expect(await call(cl, "cloud_computer_click", { target })).toMatchObject({ needs_approval: true, ok: false });
    expect(log.some((l) => l.startsWith("click"))).toBe(false);
    expect((await call(cl, "cloud_computer_click", { x: 10, y: 20 })).ok).toBe(true);
    await cl.close();
  });

  it("ação que publica fora pede o sim do dono, presa às mesmas ações e usada uma vez só", async () => {
    const cl = await client(gpt.token);
    const [s] = await c.db.select().from(computerSessions).where(eq(computerSessions.status, "running"));
    const push = [{ do: "run", cmd: "git push origin main" }];
    const ask = await call(cl, "cloud_computer_execute", { session_id: s!.id, actions: push });
    expect(ask).toMatchObject({ needs_approval: true });
    expect(log).not.toContain("run git push origin main");
    // other actions with that yes: refused (a new approval is asked)
    await decideApproval(c.db, ask.approval_id, true, "owner");
    const swapped = await call(cl, "cloud_computer_execute", { session_id: s!.id, actions: [{ do: "run", cmd: "git push --force origin main" }], approval_id: ask.approval_id });
    expect(swapped.needs_approval).toBe(true);
    expect(log.some((l) => l.startsWith("run git push"))).toBe(false);
    // the exact actions with their own yes: run, once
    await decideApproval(c.db, swapped.approval_id, true, "owner");
    const ok = await call(cl, "cloud_computer_execute", { session_id: s!.id, actions: [{ do: "run", cmd: "git push --force origin main" }], approval_id: swapped.approval_id });
    expect(ok.done[0].ok).toBe(true);
    const again = await call(cl, "cloud_computer_execute", { session_id: s!.id, actions: [{ do: "run", cmd: "git push --force origin main" }], approval_id: swapped.approval_id });
    expect(again.needs_approval).toBe(true);
    expect(log.filter((l) => l === "run git push --force origin main")).toHaveLength(1);
    // ordinary work inside the computer never asks
    expect((await call(cl, "cloud_computer_execute", { session_id: s!.id, actions: [{ do: "run", cmd: "npm test" }] })).done[0].ok).toBe(true);
    await cl.close();
  });

  it("ao vivo: um endereço só leitura para o dono, reaproveitado; assumir trava o agente; parar entrega de quadros sem parar o trabalho", async () => {
    const cl = await client(gpt.token);
    const [s] = await c.db.select().from(computerSessions).where(eq(computerSessions.status, "running"));
    const v = await watchComputer(c.db, s!.id);
    expect(v.url).toMatch(/^https:\/\/6080-sbx_\d+\.e2b\.app\/vnc\.html\?/);
    expect(v.url).toContain("view_only=true");
    await watchComputer(c.db, s!.id); // a second device: same live view, no restart
    expect(log.filter((l) => l === "stream start")).toHaveLength(1);
    const [stored] = await c.db.select().from(computerSessions).where(eq(computerSessions.id, s!.id));
    expect(JSON.stringify(stored!.streamKey)).not.toContain(new URL(v.url).searchParams.get("password")!); // sealed at rest

    const own = await takeOverComputer(c.db, s!.id);
    expect(own.url).not.toContain("view_only");
    await expect(call(cl, "cloud_computer_execute", { session_id: s!.id, actions: [{ do: "click", x: 5, y: 5 }] })).rejects.toMatchObject({ reason: "owner_control" });
    await giveBackComputer(c.db, s!.id);
    expect((await call(cl, "cloud_computer_execute", { session_id: s!.id, actions: [{ do: "click", x: 5, y: 5 }] })).done[0].ok).toBe(true);

    // nobody watching for a while: frames stop, the computer stays on
    await c.db.update(computerSessions).set({ lastViewedAt: new Date(Date.now() - 5 * 60_000), lastActionAt: new Date() }).where(eq(computerSessions.id, s!.id));
    await computerUpkeep(c.db);
    expect(log).toContain("stream stop");
    const [after] = await c.db.select().from(computerSessions).where(eq(computerSessions.id, s!.id));
    expect(after).toMatchObject({ status: "running", streamKey: null });
    await unwatchComputer(c.db, s!.id);
    await cl.close();
  });

  it("ocioso ou vencido: desliga sozinho e libera o provedor; encerrar à mão também", async () => {
    const [s] = await c.db.select().from(computerSessions).where(eq(computerSessions.status, "running"));
    await c.db.update(computerSessions).set({ lastActionAt: new Date(Date.now() - 20 * 60_000), lastViewedAt: null, createdAt: new Date(Date.now() - 30 * 60_000) }).where(eq(computerSessions.id, s!.id));
    await computerUpkeep(c.db);
    const [gone] = await c.db.select().from(computerSessions).where(eq(computerSessions.id, s!.id));
    expect(gone).toMatchObject({ status: "ended", endReason: expect.stringContaining("ocioso") });
    expect(log).toContain(`kill ${s!.externalId}`);
    const cl = await client(gpt.token);
    await expect(call(cl, "cloud_computer_execute", { session_id: s!.id, actions: [{ do: "screenshot" }] })).rejects.toMatchObject({ reason: "computer_closed" });
    const fresh = await call(cl, "cloud_computer_create", { goal: "teste de desligar" });
    const ended = await stopComputer(c.db, fresh.session_id, "owner", "encerrado pelo dono");
    expect(ended.status).toBe("ended");
    expect((await call(cl, "cloud_computer_list")).computers).toHaveLength(0);
    await cl.close();
  });
});

describe("Vercel Sandbox como provedor", () => {
  it("a ponte do MCP para a interface só aceita pedido assinado, inteiro e recente", async () => {
    const { signRelay, verifyRelay } = await import("@nomad/orchestrator");
    const body = JSON.stringify({ op: "stop", name: "sbx" });
    const sig = signRelay(body);
    expect(verifyRelay(body, sig)).toBe(true);
    expect(verifyRelay(body.replace("stop", "exec"), sig)).toBe(false); // changed body
    expect(verifyRelay(body, signRelay(body, Date.now() - 120_000))).toBe(false); // too old
    expect(verifyRelay(body, null)).toBe(false);
    expect(verifyRelay(body, `${Date.now()}.${"0".repeat(64)}`)).toBe(false);
  });

  it("consumo real da franquia: novos computadores na Vercel param em 80% de CPU ou tráfego", async () => {
    const { vercelUsage } = await import("@nomad/orchestrator");
    expect((await vercelUsage(c.db)).blocked).toBe(false);
    await c.db.insert(computerSessions).values({ provider: "vercel", goal: "uso", agent: "chatgpt", status: "ended", expiresAt: new Date(), cpuMs: 3.5 * 3600_000, egressBytes: 2 * 1024 ** 3 });
    let u = await vercelUsage(c.db);
    expect(u).toMatchObject({ blocked: false, sessions: 1 });
    expect(Math.round(u.cpuShare * 100)).toBe(70);
    await c.db.insert(computerSessions).values({ provider: "vercel", goal: "uso 2", agent: "chatgpt", status: "ended", expiresAt: new Date(), cpuMs: 0.6 * 3600_000, egressBytes: 0 });
    u = await vercelUsage(c.db);
    expect(u.blocked).toBe(true); // 4.1 h of 5 h
    // older than 30 days does not count any more
    await c.db.update(computerSessions).set({ createdAt: new Date(Date.now() - 31 * 86_400_000) }).where(eq(computerSessions.provider, "vercel"));
    expect((await vercelUsage(c.db)).blocked).toBe(false);
  });

  it("o ao vivo abre dentro do chat, só para assistir a menos que você assuma, e só em endereço da Vercel", async () => {
    const { vercelProvider } = await import("@nomad/orchestrator");
    const p = vercelProvider(c.db);
    expect(p.embeddable).toBe(true);
    expect(p.maxMinutes).toBeLessThanOrEqual(44); // Hobby sessions last at most 45 min
    const see = await p.viewerUrl({ key: "a".repeat(64), host: "sb-x.vercel.run" }, false), hold = await p.viewerUrl({ key: "a".repeat(64), host: "sb-x.vercel.run" }, true);
    expect(see).toMatch(/^\/computer-viewer\/index\.html#/); // the secret stays after the #: it is never sent to a server
    expect(see).toContain("scope=watch");
    expect(hold).toContain("scope=control");
  });

  it("o agente gerado é igual ao arquivo de origem", async () => {
    const { NODE_AGENT } = await import("../packages/orchestrator/src/node-agent.gen");
    expect(NODE_AGENT).toBe(readFileSync(new URL("../apps/web/public/oracle/nomad-node.mjs", import.meta.url), "utf8"));
  });
});

describe("pedido direto que nomeia o computador na nuvem", () => {
  it.each([
    ["abra o YouTube no computador na nuvem do NOMAD", "https://www.youtube.com"], ["NOMAD, abre o youtube no computador da nuvem", "https://www.youtube.com"],
    ["YouTube no computador nuvem", "https://www.youtube.com"], ["abra o YouTube no computador nuvem", "https://www.youtube.com"], ["Abre o YouTube no computador em nuvem, por favor.", "https://www.youtube.com"],
    ["abre exemplo.com.br no pc na nuvem", "https://exemplo.com.br/"], ["pesquisa fone bluetooth no computador na nuvem", "https://www.google.com/search?q=fone%20bluetooth"],
  ])("%s", (said, url) => expect(cloudOrder(said)).toMatchObject({ op: "open", url }));
  it.each(["abre o youtube", "abre a calculadora no computador", "vc n tem acesso a um computador nuvem?", "computador nuvem", "pesquisa preço no computador na nuvem e depois me manda um resumo", "o que é um computador na nuvem?"])("não captura: %s", (said) => expect(cloudOrder(said)).toBeNull());
  it.each([
    ["Abra um video do drake no youtube", "drake"], ["abra uma musica do drake", "drake música"], ["NOMAD, toca um clipe da Anitta", "Anitta clipe oficial"], ["coloca lofi no youtube", "lofi"],
    ["abre um vídeo do Flow Podcast no computador na nuvem", "Flow Podcast"], ["quero ver o trailer do GTA 6", "GTA 6 trailer"], ["abre um video sobre energia solar no youtube, por favor", "energia solar"],
  ])("vídeo direto: %s", (said, query) => expect(cloudOrder(said)).toMatchObject({ op: "video", query }));
  it.each(["toca uma musica", "toca música do drake no spotify", "abre um vídeo do drake no youtube e me fala quantas views tem", "coloca o volume em 30", "abre o video editor no mac", "abre a calculadora", "faz um video do drake", "mostra o projeto de video da agencia"])("não é vídeo para tocar: %s", (said) => expect(cloudOrder(said)?.op).not.toBe("video"));
  it("encerrar", () => expect(cloudOrder("desliga o computador na nuvem")).toEqual({ op: "stop" }));
});
