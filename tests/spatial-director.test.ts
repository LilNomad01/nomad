/**
 * Spatial Director on the server: the brain sends a whole presentation (scene + script) through the real MCP server,
 * the format is validated (no code, parts that exist, sources), one device narrates and the others follow, the brain
 * steers it while it runs, and everything is deleted when it ends. The DualSense test presentation is used as sent.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spatialPresentations } from "@nomad/database";
import { checkPresentation, spatialScene, spatialScript } from "@nomad/shared";
import { claimPresentation, cleanupPresentations, currentPresentation, endPresentation, reportPresentation } from "@nomad/orchestrator";
import { DEFAULT_SCOPES } from "@nomad/security";
import { createMcpApp, listen } from "../apps/mcp-server/src/server";
import { DUALSENSE_SCENE, DUALSENSE_SCRIPT } from "../apps/web/app/lab/demos/dualsense";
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
const scene = () => JSON.parse(JSON.stringify(DUALSENSE_SCENE));
const script = () => JSON.parse(JSON.stringify(DUALSENSE_SCRIPT));
const MAC = "11111111-1111-4111-8111-111111111111", IPHONE = "22222222-2222-4222-8222-222222222222";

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

describe("Spatial Director: o GPT dirige a apresentação 3D", () => {
  it("a apresentação de teste do DualSense é válida, com fatos e fontes, e cada efeito cai numa palavra da fala", () => {
    const s = spatialScene.parse(scene()), t = spatialScript.parse(script());
    const { errors, warnings } = checkPresentation(s, t);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    expect(t[0]!.cues[0]!.action).toBe("intro");
    expect(t.at(-1)!.cues[0]!.action).toBe("assemble");
    expect(s.parts!.find((p) => p.id === "battery")!.facts).toContain("Íon-lítio, 3,65 V e 1.560 mAh.");
  });

  it("o formato recusa o que não é honesto ou não existe", async () => {
    const noParts = { ...scene(), parts: undefined };
    await expect(call(gpt, "spatial_present", { scene: noParts, script: script() })).rejects.toMatchObject({ error: "invalid" });
    const ghost = script(); ghost[1].cues = [{ action: "present", part: "motor_secreto" }];
    await expect(call(gpt, "spatial_present", { scene: scene(), script: ghost })).rejects.toMatchObject({ message: expect.stringContaining("motor_secreto") });
    const code = script(); code[1].cues = [{ action: "eval", js: "alert(1)" }];
    await expect(call(gpt, "spatial_present", { scene: scene(), script: code })).rejects.toMatchObject({ error: "invalid" });
    const badSrc = scene(); badSrc.parts[4].sources = [9];
    await expect(call(gpt, "spatial_present", { scene: badSrc, script: script() })).rejects.toMatchObject({ message: expect.stringContaining("fonte 9") });
    const http = { ...scene(), representation: "compatible_model", model: { url: "http://x.test/a.glb", license: "CC-BY", credit: "alguém" } };
    await expect(call(gpt, "spatial_present", { scene: http, script: script() })).rejects.toMatchObject({ error: "invalid" });
    expect(await currentPresentation(c.db)).toBeNull();
    await expect(call(muse, "spatial_present", { scene: scene(), script: script() })).rejects.toBeTruthy();
  });

  it("o GPT abre a apresentação; o Mac da ligação narra, o iPhone acompanha", async () => {
    const out = await call(gpt, "spatial_present", { scene: scene(), script: script() });
    expect(out).toMatchObject({ steps: 9, representation: expect.stringContaining("ilustrativa"), warnings: [] });
    const id = out.presentation_id;
    // the iPhone opens first, but the Mac in the call takes the narration
    expect(await claimPresentation(c.db, id, IPHONE, false)).toMatchObject({ leader: true });
    expect(await claimPresentation(c.db, id, MAC, true)).toMatchObject({ leader: true });
    expect(await claimPresentation(c.db, id, IPHONE, false)).toMatchObject({ leader: false });
    // only the narrating device moves the presentation forward
    expect(await reportPresentation(c.db, id, IPHONE, { step: 3, status: "playing" })).toMatchObject({ ok: false });
    expect(await reportPresentation(c.db, id, MAC, { step: 4, status: "playing", camera: { yaw: 30, pitch: 20, dist: 1.4, part: "Bateria" } })).toMatchObject({ ok: true });
    const st = await call(gpt, "spatial_state");
    expect(st.presentation).toMatchObject({ step: 5, steps: 9, step_title: "Bateria", current_part: "battery", status: "playing", narrating_device_online: true });
  });

  it("durante a apresentação o GPT adapta: explica melhor a peça, volta, pausa, acrescenta, encerra", async () => {
    const more = [{ title: "Bateria em detalhe", say: "A bateria fica protegida por uma capa de plástico e pode ser trocada sem cola.", cues: [{ action: "present", part: "battery", at_text: "bateria" }, { action: "dim_others", part: "battery", opacity: 0.1 }] }];
    let r = await call(gpt, "spatial_direct", { action: "replace_script", script: more });
    expect(r).toMatchObject({ ok: true, step: 1, steps: 1 });
    let p = (await currentPresentation(c.db))!;
    expect(p.control).toMatchObject({ action: "replace_script", step: 0 });
    expect(p.revision).toBe(2);
    r = await call(gpt, "spatial_direct", { action: "append", script: script().slice(-1) });
    expect(r.steps).toBe(2);
    r = await call(gpt, "spatial_direct", { action: "pause" });
    p = (await currentPresentation(c.db))!;
    expect(p.status).toBe("paused");
    const seq = p.control.seq;
    await call(gpt, "spatial_direct", { action: "goto", step: 2 });
    p = (await currentPresentation(c.db))!;
    expect(p.control).toMatchObject({ seq: seq + 1, action: "goto", step: 1 });
    await expect(call(gpt, "spatial_direct", { action: "goto", step: 9 })).rejects.toMatchObject({ error: "invalid" });
    expect(await call(gpt, "spatial_direct", { action: "end" })).toMatchObject({ ok: true });
    // temporary: nothing of it is left in the database
    expect(await c.db.select().from(spatialPresentations)).toHaveLength(0);
    expect(await call(gpt, "spatial_direct", { action: "pause" })).toMatchObject({ ok: false });
  });

  it("uma nova apresentação substitui a anterior; o que ficou esquecido é apagado em até 6 h", async () => {
    const a = await call(gpt, "spatial_present", { scene: scene(), script: script() });
    const b = await call(gpt, "spatial_present", { scene: { ...scene(), title: "Outro objeto" }, script: script() });
    expect(a.presentation_id).not.toBe(b.presentation_id);
    expect(await c.db.select().from(spatialPresentations)).toHaveLength(1);
    await c.db.update(spatialPresentations).set({ updatedAt: new Date(Date.now() - 7 * 3600_000) }).where(eq(spatialPresentations.id, b.presentation_id));
    expect(await cleanupPresentations(c.db)).toBe(1);
    expect(await currentPresentation(c.db)).toBeNull();
    expect(await endPresentation(c.db, b.presentation_id, "owner")).toBe(false);
  });
});
