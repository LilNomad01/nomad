/**
 * Validação do Spatial interativo (sem tour): o "GPT" (identidade de teste, MCP real) abre o V8 para inspeção e
 * usa spatial_scene / spatial_edit / spatial_history / spatial_measure. A cada comando: o estado salvo no servidor,
 * a confirmação do "Mac" (o que o motor 3D dele realmente mostra) e o mesmo estado no "iPhone". Voz emulada.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { agents, connect } from "@nomad/database";
import { DEFAULT_SCOPES, issueToken } from "@nomad/security";
import { createMcpApp, listen } from "../apps/mcp-server/src/server";

const { chromium, devices } = createRequire("/opt/node-tools/node_modules/")("playwright");
const OUT = process.env.E2E_OUT ?? "/tmp/pt/si", CPS = 14, dir = mkdtempSync(join(tmpdir(), "nomad-sd-"));
const t0 = Date.now(), lap = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s] ${s}`);
const mp3 = (sec: number) => { const f = join(dir, `${sec}.mp3`); execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", sec.toFixed(2), "-b:a", "64k", f]); return readFileSync(f).toString("base64"); };
const ttsCalls: string[] = [];

// ---- the brain on the real MCP, same database as the interface ----
const c = connect(process.env.DATABASE_URL!);
let [g] = await c.db.select().from(agents).where(eq(agents.slug, "gpt-e2e"));
g ??= (await c.db.insert(agents).values({ slug: "gpt-e2e", name: "GPT (teste E2E)", provider: "teste", mode: "mcp_pull", capabilities: ["analysis"], scopes: [...DEFAULT_SCOPES, "brain:coordinate"] }).returning())[0]!;
const mcpApp = createMcpApp({ db: c.db, publicUrl: "http://127.0.0.1:18769", ratePerMinute: 1000 });
const mcpServer = await listen(mcpApp, 18769);
const gpt = new Client({ name: "e2e", version: "1" });
await gpt.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:18769/mcp"), { requestInit: { headers: { authorization: `Bearer ${await issueToken(c.db, g.id)}` } } }));
const call = async (name: string, args: Record<string, unknown> = {}) => { const r: any = await gpt.callTool({ name, arguments: args }); const d = JSON.parse(r.content[0].text); if (r.isError) throw new Error(d.message); return d; };
await call("spatial_direct", { action: "end" }).catch(() => {});

// ---- two screens: the Mac narrates, the iPhone follows ----
const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"] });
async function screen(name: string, opts: Record<string, unknown>) {
  const ctx = await b.newContext(opts);
  const p = await ctx.newPage();
  const errs: string[] = []; p.on("pageerror", (e: Error) => errs.push(e.message));
  // the voice, emulated with the same answer as ElevenLabs with timestamps (silent audio, real duration)
  await p.route("**/api/voice/speak", async (r: any) => {
    const body = JSON.parse(r.request().postData() ?? "{}");
    if (!body.align) return r.fulfill({ status: 503, body: "{}" });
    ttsCalls.push(`${name}: ${body.text.slice(0, 40)}`);
    const sec = Math.max(1, body.text.length / CPS);
    await r.fulfill({ contentType: "application/json", body: JSON.stringify({ audio: mp3(sec), alignment: { chars: [...body.text], starts: [...body.text].map((_, i) => i / CPS) } }) });
  });
  // what the screen shows, with the time it changed (caption, technical card, end)
  await p.addInitScript(`window.__log = []; window.__nomadCues = []; new MutationObserver(() => {
    const cap = document.querySelector(".pres-caption")?.textContent ?? "", info = document.querySelector(".pres-info h3")?.textContent ?? "";
    const l = window.__log.at(-1); if (!l || l.cap !== cap || l.info !== info) window.__log.push({ t: Date.now(), voice: window.__nomadVoiceTime ? window.__nomadVoiceTime() : null, cap, info, stage: !!document.querySelector(".pres") });
  }).observe(document, { subtree: true, childList: true, characterData: true });`);
  await p.goto("http://localhost:3123");
  await p.fill("input[name=email]", "teste@local.dev"); await p.fill("input[name=password]", "senha-de-teste-123");
  await p.getByRole("button", { name: "Entrar", exact: true }).click(); await p.waitForSelector(".brand", { state: "attached", timeout: 20000 }); await p.waitForLoadState("networkidle").catch(() => {});
  return { p, errs, ctx };
}
const mac = await screen("Mac", { viewport: { width: 1280, height: 800 } });
let phone = { p: mac.p, errs: [] as string[], ctx: null as any };
// both screens in use (the live updates stay open)
const touch = () => Promise.all([...new Set([mac.p, phone.p])].map((p) => p.evaluate(() => dispatchEvent(new Event("nomad-touch")))));
const keepAwake = setInterval(() => void touch().catch(() => {}), 20_000);
await touch();

const rep = (p: any) => p.evaluate("window.__nomadEngine && window.__nomadEngine.viewReport()");
const same = (a: any, b: any) => JSON.stringify({ h: [...a.hidden].sort(), o: a.opacity, s: a.separated ?? null, x: a.explode.parts_apart, c: a.clip }) === JSON.stringify({ h: [...b.hidden].sort(), o: b.opacity, s: b.separated ?? null, x: b.explode.parts_apart, c: b.clip });
let n = 0;
async function step(label: string, ops: unknown[] | null, check: (r: any) => boolean, history?: "undo" | "redo" | "reset") {
  const t = Date.now();
  const out = history ? await call("spatial_history", { action: history }) : await call("spatial_edit", { ops });
  const ms = Date.now() - t;
  await phone.p.waitForTimeout(1600);
  const [m, i] = [await rep(mac.p), await rep(phone.p)];
  n++;
  await mac.p.screenshot({ path: `${OUT}/mac-${String(n).padStart(2, "0")}.png` }); await phone.p.screenshot({ path: `${OUT}/iphone-${String(n).padStart(2, "0")}.png` });
  const ok = out.screen?.confirmed === true && check(out.screen) && check(m) && same(m, i);
  lap(`${ok ? "OK " : "FALHOU"} ${label}: ${history ?? (out.done ?? []).join("; ")} [cam d=${m.camera.dist} yaw=${m.camera.yaw} pitch=${m.camera.pitch}] — tela do Mac confirmou em ${ms} ms (${out.screen?.confirmed}); visíveis ${m.visible}/${m.parts}, ocultas ${m.hidden.length}, opacidades ${Object.keys(m.opacity).length}, separadas ${m.explode.parts_apart}, corte ${m.clip ?? "não"}; iPhone igual: ${same(m, i)}`);
  if (!ok) failures.push(label);
  return out;
}
const failures: string[] = [];

let t = Date.now();
const lib = await call("spatial_library", { query: "motor V8" });
const out = await call("spatial_present", { scene: { title: "V8 para inspeção", object: lib.models[0].object, representation: "engineering_reconstruction", model: { library: "v8" }, sources: [{ title: "LM7", url: "https://www.motorreviewer.com/engine.php?engine_id=222" }], mode: "interactive" } });
lap(`spatial_present mode interactive → ${out.steps} etapa (só a entrada) (${Date.now() - t} ms)`);
await mac.p.locator(".pres").waitFor({ timeout: 20000 });
phone = await screen("iPhone", { ...devices["iPhone 13"], hasTouch: true });
await phone.p.locator(".pres").waitFor({ timeout: 20000 });
await mac.p.waitForFunction("window.__nomadEngine && window.__nomadEngine.hasModel", null, { timeout: 30000 });
await phone.p.waitForFunction("window.__nomadEngine && window.__nomadEngine.hasModel", null, { timeout: 30000 });
await mac.p.waitForTimeout(6000);
const sum = await call("spatial_scene", { view: "summary" });
lap(`spatial_scene: ${sum.components} componentes, subconjuntos ${sum.assemblies.join(" | ")}; unidades ${sum.units}`);
const f1 = await call("spatial_scene", { view: "find", query: "virabrequim" });
const f2 = await call("spatial_scene", { view: "find", query: "o cabeçote" });
lap(`find "virabrequim" → ${f1.matches[0].id} (ambíguo: ${f1.ambiguous ? "sim" : "não"}); find "o cabeçote" → ambíguo: ${JSON.stringify(f2.ambiguous)}`);
if (f1.ambiguous || f2.ambiguous?.length !== 2) failures.push("ambiguidade");
// "os dois gatilhos" style: two named parts at 30% in one call (here: both heads)

const info = await call("spatial_scene", { view: "component", id: "virabrequim" });
lap(`component virabrequim: pai ${info.component.parent}, ${info.component.en}, ${info.component.material}, ${info.component.size_mm?.join(" × ")} mm; fatos ${info.facts.length}`);

await step("isolar uma peça (virabrequim)", [{ op: "isolate", ids: ["virabrequim"] }], (r) => r.visible === 1);
await step("opacidade de uma peça (cabeçote esquerdo 30%)", [{ op: "show", all: true }, { op: "focus", ids: null }, { op: "opacity", value: 0.3, ids: ["cabecote_e"] }], (r) => r.visible === r.parts && r.opacity.cabecote_e === 0.3);
await step("opacidade da montagem inteira (50%)", [{ op: "opacity", value: 0.5, all: true }], (r) => Object.keys(r.opacity).length === r.parts);
await step("transparência seletiva (tudo 15% menos o conjunto rotativo)", [{ op: "opacity", value: 0.15, all: true, except: ["g_rotativo"] }], (r) => r.opacity.bloco === 0.15 && r.opacity.virabrequim === undefined && r.opacity.pistao_3 === undefined);
await step("explodir parcialmente (cabeçotes e trem de válvulas)", [{ op: "opacity", value: 1, all: true }, { op: "explode", amount: 0.8, ids: ["g_cabecotes"] }], (r) => r.explode.parts_apart === 13 && !r.separated?.virabrequim);
await step("ocultar vários (cárter, coletor, tampa esquerda)", [{ op: "hide", ids: ["carter", "coletor_admissao", "tampa_valvulas_e"] }], (r) => r.hidden.length === 3);
await step("corte no eixo X", [{ op: "assemble" }, { op: "clip", axis: "x", at: 0.45 }], (r) => !!r.clip && r.explode.parts_apart === 0);
await step("desfazer (volta ao estado anterior: sem corte, cabeçotes ainda separados)", null, (r) => !r.clip && r.explode.parts_apart === 13 && r.hidden.length === 3, "undo");
await step("refazer (o corte volta)", null, (r) => !!r.clip && r.explode.parts_apart === 0, "redo");
const d = await call("spatial_measure", { kind: "distance", a: "pistao_1", b: "virabrequim" });
const sz = await call("spatial_measure", { kind: "size", a: "bloco" });
const an = await call("spatial_measure", { kind: "angle", a: "cabecote_e", b: "virabrequim", c: "cabecote_d" });
lap(`spatial_measure: pistão 1 ↔ virabrequim ${d.center_distance} ${d.unit} entre centros; bloco ${sz.size?.join(" × ")} ${sz.unit}; ângulo entre os bancos ${an.degrees}° (o V8 é de 90°)`);
await step("duas peças a 30% de uma vez (os dois cabeçotes) com wireframe no bloco", [{ op: "opacity", value: 0.3, ids: ["cabecote_e", "cabecote_d"] }, { op: "wireframe", on: true, ids: ["bloco"] }], (r) => r.opacity.cabecote_e === 0.3 && r.opacity.cabecote_d === 0.3 && r.wireframe === 1);
await step("corte em Y (horizontal, metade de baixo) no lugar do X", [{ op: "clip", axis: "y", at: 0.5 }], (r) => String(r.clip).startsWith("y:0.5"));
await step("girar e mover uma peça (virabrequim 90° em X, 120 mm para cima)", [{ op: "rotate", id: "virabrequim", axis: "x", degrees: 90 }, { op: "translate", id: "virabrequim", mm: [0, 120, 0] }], (r) => r.moved.includes("virabrequim"));
await step("remontar tudo (reset)", null, (r) => r.hidden.length === 0 && !r.clip && Object.keys(r.opacity).length === 0 && r.explode.parts_apart === 0, "reset");
await call("spatial_direct", { action: "end" });
await mac.p.locator(".pres").waitFor({ state: "detached", timeout: 15000 });

// ---- "Espera, deixa essa peça transparente": a command in the middle of the narrated presentation ----
await phone.p.goto("about:blank");
t = Date.now();
await call("spatial_present", { scene: { title: "V8", object: lib.models[0].object, representation: "engineering_reconstruction", model: { library: "v8" }, sources: [{ title: "LM7", url: "https://www.motorreviewer.com/engine.php?engine_id=222" }] } });
// the Mac (in the call) narrates; the iPhone opens after it and follows
await mac.p.getByText("Pausar").waitFor({ timeout: 60000 });
await phone.p.goto("http://localhost:3123/"); await phone.p.locator(".pres").waitFor({ timeout: 30000 });
lap(`Mac narra (${await mac.p.locator(".pres-bar").innerText().then((x: string) => x.replace(/\s+/g, " ").slice(0, 40))}); iPhone: ${await phone.p.locator(".pres-bar").innerText().then((x: string) => x.replace(/\s+/g, " ").slice(0, 40))}`);
await mac.p.getByText("Com a carcaça transparente", { exact: false }).waitFor({ timeout: 150000 });
// the shell finishes turning see-through first (slow software rendering here), so "before" is the step's own state
await mac.p.waitForFunction("window.__nomadEngine && window.__nomadEngine.opacities.bloco <= 0.13", null, { timeout: 15000 }).catch(() => {});
await call("spatial_direct", { action: "pause" });
const op0 = await mac.p.evaluate("window.__nomadEngine.opacities") as any, sc = await call("spatial_scene", { view: "summary" });
lap(`apresentação ${sc.presentation.status} em "${sc.presentation.step_title}" (etapa ${sc.presentation.step}/${sc.presentation.steps}, peça atual ${sc.presentation.current_part}); dono: "espera, deixa o pistão 1 a 30%" → pausa; bloco ${op0.bloco}, cabeçote ${op0.cabecote_e}, pistão 1 ${op0.pistao_1}`);
const te = Date.now(); const ed = await call("spatial_edit", { ops: [{ op: "opacity", value: 0.3, ids: ["pistao_1"] }] }); const edMs = Date.now() - te;
await mac.p.waitForTimeout(1200);
const op1 = await mac.p.evaluate("window.__nomadEngine.opacities") as any, still = await call("spatial_scene", { view: "summary" });
const kept = op1.bloco === op0.bloco && op1.cabecote_e === op0.cabecote_e && Math.abs(op1.pistao_1 - 0.3) < 0.01;
lap(`${kept ? "OK " : "FALHOU"} só a peça pedida mudou: pistão 1 ${op1.pistao_1}; bloco continua ${op1.bloco}, cabeçote ${op1.cabecote_e} (a carcaça transparente da apresentação ficou); tela confirmou ${ed.screen.confirmed} em ${edMs} ms; apresentação ${still.presentation.status} na etapa ${still.presentation.step}/${still.presentation.steps}`);
if (!kept || still.presentation.step !== sc.presentation.step) failures.push("comando no meio da explicação");
await call("spatial_direct", { action: "resume" });
await mac.p.waitForTimeout(2500);
const after = await call("spatial_scene", { view: "summary" });
lap(`retomou: ${after.presentation.status}, etapa ${after.presentation.step}; a conversa seguiu (${Date.now() - t} ms nesta parte)`);
await call("spatial_direct", { action: "end" });
await mac.p.locator(".pres").waitFor({ state: "detached", timeout: 15000 });
lap(`fim: ${failures.length ? "FALHAS: " + failures.join(", ") : "todos os comandos mudaram a cena e o iPhone ficou igual ao Mac"}; erros nas páginas: ${[...mac.errs, ...phone.errs].join(" / ") || "nenhum"}`);
clearInterval(keepAwake);
await b.close(); await gpt.close(); await mcpApp.close(); mcpServer.close(); await c.close();
