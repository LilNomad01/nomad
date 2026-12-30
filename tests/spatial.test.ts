/**
 * NOMAD Spatial on the server side: the brain (GPT) reads what the owner's lab has open and drives it through the MCP.
 * The "lab" here is the same HTTP contract the browser uses (report state, fetch pending commands, answer them),
 * driven by the orchestrator functions the web routes call. The real 3D rendering is tested in the browser (Playwright).
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spatialCommands, spatialState } from "@nomad/database";
import { addSpatialNote, finishSpatial, pendingSpatial, reportSpatial, sendSpatial, spatialNow } from "@nomad/orchestrator";
import { DEFAULT_SCOPES } from "@nomad/security";
import { createMcpApp, listen } from "../apps/mcp-server/src/server";
import { freshDb, makeAgent } from "./helpers";

let c: Awaited<ReturnType<typeof freshDb>>, app: ReturnType<typeof createMcpApp>, server: Awaited<ReturnType<typeof listen>>, base: string;
let gpt: Client, muse: Client;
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
const WATCH = { modelName: "ChronographWatch.glb", fingerprint: "ab12", format: "glb", units: "m",
  parts: [{ name: "Bezel Frame", size: [4.37, 4.55, 1.08] as [number, number, number], material: "Bezel Frame Gold" }, { name: "Glass Face", size: [3.1, 3.1, 0.2] as [number, number, number] }] };

/** A lab open in the browser: answers each pending command once, like views/lab.tsx does every 1.2 s. */
function openLab(answer: (cmd: { action: string; part?: string }) => { ok: boolean; text: string }) {
  let on = true;
  void (async () => {
    while (on) {
      for (const p of await pendingSpatial(c.db)) { const r = answer(p.command as { action: string; part?: string }); await finishSpatial(c.db, p.id, r.ok, r.text); }
      await new Promise((r) => setTimeout(r, 150));
    }
  })();
  return () => { on = false; };
}

beforeAll(async () => {
  c = await freshDb();
  const port = 19000 + Math.floor(Math.random() * 900);
  base = `http://127.0.0.1:${port}`;
  app = createMcpApp({ db: c.db, publicUrl: base, ratePerMinute: 1000 });
  server = await listen(app, port);
  const g = await makeAgent(c.db, "chatgpt", { capabilities: ["analysis"], scopes: [...DEFAULT_SCOPES, "brain:coordinate", "tasks:create"] });
  const m = await makeAgent(c.db, "meta-muse", { capabilities: ["social-media"], scopes: [...DEFAULT_SCOPES, "requests:create"] });
  gpt = await client(g.token); muse = await client(m.token);
});
afterAll(async () => { for (const x of clients) await x.close(); await app.close(); server.close(); await c.close(); });

describe("Laboratório 3D comandado pelo GPT", () => {
  it("sem laboratório aberto: o GPT fica sabendo e nada é enfileirado", async () => {
    expect(await call(gpt, "spatial_state")).toMatchObject({ open: false });
    const r = await call(gpt, "spatial_command", { action: "explode", value: 1 });
    expect(r).toMatchObject({ ok: false });
    expect(await c.db.select().from(spatialCommands)).toHaveLength(0);
  });

  it("o GPT vê só as peças reais do arquivo aberto", async () => {
    await reportSpatial(c.db, WATCH);
    await addSpatialNote(c.db, { fingerprint: "ab12", part: "Glass Face", point: [0, 0, 0], text: "Verificar folga do vidro" });
    const s = await call(gpt, "spatial_state");
    expect(s.open).toBe(true);
    expect(s.parts.map((p: { name: string }) => p.name)).toEqual(["Bezel Frame", "Glass Face"]);
    expect(s.notes).toEqual([{ part: "Glass Face", text: "Verificar folga do vidro" }]);
  });

  it("o comando chega ao laboratório e volta o resultado real da tela", async () => {
    const stop = openLab((cmd) => cmd.action === "isolate" && cmd.part === "bezel" ? { ok: true, text: "Isolado: Bezel Frame." } : { ok: false, text: `Não há peça "${cmd.part}" neste modelo.` });
    try {
      expect(await call(gpt, "spatial_command", { action: "isolate", part: "bezel" })).toMatchObject({ ok: true, status: "done", result: "Isolado: Bezel Frame." });
      // a part that is not in the file is reported as missing, never invented
      expect(await call(gpt, "spatial_command", { action: "isolate", part: "motor" })).toMatchObject({ ok: false, result: 'Não há peça "motor" neste modelo.' });
    } finally { stop(); }
  });

  it("explicar é do GPT: o laboratório não é usado para isso (evita laço)", async () => {
    await expect(call(gpt, "spatial_command", { action: "explain" })).rejects.toMatchObject({ error: "invalid" });
  });

  it("laboratório aberto mas sem resposta: o comando é cancelado e não dispara depois", async () => {
    await reportSpatial(c.db, WATCH);
    const r = await sendSpatial(c.db, { action: "explode", value: 1 }, "teste", 600);
    expect(r.status).toBe("failed");
    expect(await pendingSpatial(c.db)).toHaveLength(0);
  });

  it("o estado some quando o dono fecha o laboratório (ou passa de 2 minutos sem notícia)", async () => {
    await reportSpatial(c.db, { modelName: null });
    expect(await spatialNow(c.db)).toBeNull();
    await reportSpatial(c.db, WATCH);
    await c.db.update(spatialState).set({ updatedAt: new Date(Date.now() - 3 * 60_000) }).where(eq(spatialState.id, "owner"));
    expect((await call(gpt, "spatial_state")).open).toBe(false);
  });

  it("só o coordenador comanda o laboratório", async () => {
    await expect(call(muse, "spatial_command", { action: "explode" })).rejects.toBeTruthy();
    await expect(call(muse, "spatial_state")).rejects.toBeTruthy();
  });
});
