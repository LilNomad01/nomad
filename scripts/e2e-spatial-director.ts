/**
 * E2E do Spatial Director sem ElevenLabs: interface real, MCP real (o "GPT" é uma identidade de teste) e o
 * Director de verdade. Só a voz é emulada: a rota de voz devolve um MP3 de silêncio do tamanho da fala e tempos por
 * caractere (14 por segundo), no mesmo formato da ElevenLabs com timestamps. Um navegador "Mac" narra; um "iPhone" acompanha.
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
import { DUALSENSE_SCENE, DUALSENSE_SCRIPT } from "../apps/web/app/lab/demos/dualsense";

const { chromium, devices } = createRequire("/opt/node-tools/node_modules/")("playwright");
const OUT = process.env.E2E_OUT ?? "/tmp/pt/sd", CPS = 14, dir = mkdtempSync(join(tmpdir(), "nomad-sd-"));
const t0 = Date.now(), lap = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s] ${s}`);
const mp3 = (sec: number) => { const f = join(dir, `${sec}.mp3`); execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", sec.toFixed(2), "-b:a", "64k", f]); return readFileSync(f).toString("base64"); };
const ttsCalls: string[] = [];

// ---- the brain on the real MCP, same database as the interface ----
const c = connect(process.env.DATABASE_URL!);
let [g] = await c.db.select().from(agents).where(eq(agents.slug, "gpt-e2e"));
g ??= (await c.db.insert(agents).values({ slug: "gpt-e2e", name: "GPT (teste E2E)", provider: "teste", mode: "mcp_pull", capabilities: ["analysis"], scopes: [...DEFAULT_SCOPES, "brain:coordinate"] }).returning())[0]!;
const mcpApp = createMcpApp({ db: c.db, publicUrl: "http://127.0.0.1:18767", ratePerMinute: 1000 });
const mcpServer = await listen(mcpApp, 18767);
const gpt = new Client({ name: "e2e", version: "1" });
await gpt.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:18767/mcp"), { requestInit: { headers: { authorization: `Bearer ${await issueToken(c.db, g.id)}` } } }));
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
const mac = await screen("Mac", { viewport: { width: 1440, height: 900 } });
let phone = { p: mac.p, errs: [] as string[], ctx: null as any };
// both screens in use (the live updates stay open)
const touch = () => Promise.all([...new Set([mac.p, phone.p])].map((p) => p.evaluate(() => dispatchEvent(new Event("nomad-touch")))));
const keepAwake = setInterval(() => void touch().catch(() => {}), 20_000);
await touch();

// ---- the brain recognized a DualSense: it sends the presentation ----
let t = Date.now();
const out = await call("spatial_present", { scene: DUALSENSE_SCENE, script: DUALSENSE_SCRIPT });
lap(`GPT spatial_present → ${out.steps} etapas, ${out.representation}, avisos: ${out.warnings.length} (${Date.now() - t} ms)`);
await mac.p.locator(".pres").waitFor({ timeout: 20000 });
await mac.p.getByText("Pausar").waitFor({ timeout: 30000 });
lap("mesa 3D aberta no Mac, que narra");
// the iPhone opens the NOMAD during the presentation and follows the Mac's step
phone = await screen("iPhone", { ...devices["iPhone 13"], hasTouch: true });
await phone.p.locator(".pres").waitFor({ timeout: 20000 });
lap(`Mac narrando; iPhone: "${await phone.p.locator(".pres-bar .hint").innerText().catch(() => "?")}"`);
const fps: number = await mac.p.evaluate(`new Promise((r) => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t < 2000) requestAnimationFrame(f); else r(n / 2); }; requestAnimationFrame(f); })`);
lap(`quadros por segundo da mesa 3D neste ambiente de teste (sem GPU, WebGL por software): ${fps.toFixed(1)}`);

await mac.p.getByText("Por fora, a carcaça", { exact: false }).waitFor({ timeout: 60000 });
await mac.p.waitForTimeout(250); await mac.p.screenshot({ path: `${OUT}/mac-abertura-explodida.png` });
// wait for the battery step on the Mac, and measure: caption appears (narration starts) → card "Bateria"
await mac.p.getByText("Aqui está a bateria", { exact: false }).waitFor({ timeout: 90000 });
await mac.p.locator(".pres-info h3", { hasText: "Bateria" }).waitFor({ timeout: 10000 });
await mac.p.waitForTimeout(1600);
await mac.p.screenshot({ path: `${OUT}/mac-bateria.png` });
lap(`opacidades na etapa da bateria: ${JSON.stringify(await mac.p.evaluate("window.__nomadEngine && window.__nomadEngine.opacities"))}`);
await phone.p.locator(".pres-caption", { hasText: "Aqui está a bateria" }).waitFor({ timeout: 15000 });
await phone.p.waitForTimeout(1500);
await phone.p.screenshot({ path: `${OUT}/iphone-bateria.png` });
const log = await mac.p.evaluate(() => (window as any).__log);
const capAt = log.find((x: any) => x.cap.startsWith("Aqui está a bateria"))!.t, cardAt = log.find((x: any) => x.info === "Bateria" && x.t >= capAt)!.t;
const word = DUALSENSE_SCRIPT[4].say.indexOf("bateria") / CPS * 1000;
const cues = await mac.p.evaluate("window.__nomadCues");
lap(`efeitos da etapa da bateria: ${JSON.stringify((cues as any[]).filter((x) => x.part === "battery"))}`);
const cardVoice = log.find((x: any) => x.info === "Bateria" && x.t >= capAt)!.voice;
lap(`sincronia: o cartão "Bateria" entrou com a voz em ${(cardVoice * 1000).toFixed(0)} ms do áudio (palavra "bateria" em ${Math.round(word)} ms + 700 ms de entrada = ${Math.round(word + 700)} ms); no relógio da tela, ${Math.round(cardAt - capAt)} ms após a legenda`);
const plog = await phone.p.evaluate(() => (window as any).__log);
const pcap = plog.find((x: any) => x.cap.startsWith("Aqui está a bateria"));
lap(`iPhone acompanhou a etapa da bateria ${pcap ? `${Math.round(pcap.t - capAt)} ms depois do Mac` : "não"}; sem voz no iPhone: ${!ttsCalls.some((x) => x.startsWith("iPhone"))}`);

// the adaptive triggers: the gear spins and the trigger moves while the voice says "resistência"
await mac.p.getByText("Nos gatilhos adaptáveis", { exact: false }).waitFor({ timeout: 60000 });
await mac.p.waitForFunction("(window.__nomadCues || []).some((c) => c.action === 'demonstrate' && c.part === 'worm_gear_r')", null, { timeout: 15000 });
await mac.p.waitForTimeout(500); await mac.p.screenshot({ path: `${OUT}/mac-gatilho.png` });
const trig = (await mac.p.evaluate("window.__nomadCues") as any[]).filter((x) => ["trigger_r2", "worm_gear_r"].includes(x.part));
lap(`gatilho: ${trig.map((x) => `${x.action} ${x.part} em ${x.voice?.toFixed(2)} s`).join(", ")} (palavras: gatilhos ${(DUALSENSE_SCRIPT[6].say.indexOf("gatilhos") / CPS).toFixed(2)} s, engrenagem ${(DUALSENSE_SCRIPT[6].say.indexOf("engrenagem") / CPS).toFixed(2)} s, resistência ${(DUALSENSE_SCRIPT[6].say.indexOf("resistência") / CPS).toFixed(2)} s)`);
// ---- the owner interrupts: "me explica melhor essa peça" → the brain replaces the script on the same scene ----
const st = await call("spatial_state");
lap(`spatial_state no meio: etapa ${st.presentation.step}/${st.presentation.steps}, peça ${st.presentation.current_part}, narrador online: ${st.presentation.narrating_device_online}`);
await call("spatial_direct", { action: "replace_script", script: [
  { title: "Bateria em detalhe", say: "Olhando só a bateria: ela tem uma capa de plástico e não é colada, então dá para trocar com cuidado.", cues: [{ action: "present", part: "battery", at_text: "bateria" }, { action: "dim_others", part: "battery", opacity: 0.08, at_text: "capa" }] },
  { title: "Remontagem", say: "Voltando tudo para o lugar.", cues: [{ action: "assemble" }] },
] });
await mac.p.getByText("Olhando só a bateria", { exact: false }).waitFor({ timeout: 15000 });
await phone.p.getByText("Olhando só a bateria", { exact: false }).waitFor({ timeout: 15000 });
lap("roteiro trocado pelo GPT: os dois aparelhos foram para a nova etapa");

// ---- quick commands on the screen, without the brain: pause, go on, put it back together ----
const box = mac.p.locator("textarea").first();
await box.fill("pausa"); await box.press("Enter");
await mac.p.getByRole("button", { name: "Continuar" }).waitFor({ timeout: 5000 });
lap(`"pausa" → pausado na hora (sem passar pelo GPT)`);
await box.fill("continua"); await box.press("Enter");
await mac.p.getByRole("button", { name: "Pausar" }).waitFor({ timeout: 5000 });
await box.fill("pode remontar"); await box.press("Enter");
await mac.p.locator(".pres").waitFor({ state: "detached", timeout: 15000 });
await phone.p.locator(".pres").waitFor({ state: "detached", timeout: 15000 });
const left = await c.db.execute("select count(*)::int as n from spatial_presentations" as any).then((r: any) => r.rows[0].n);
lap(`"pode remontar" → remontou e encerrou nos dois; linhas temporárias no banco: ${left}; canvases restantes: ${await mac.p.locator(".pres canvas").count()}`);
lap(`vozes pedidas: ${ttsCalls.length} (todas do Mac); erros nas páginas: ${[...mac.errs, ...phone.errs].join(" / ") || "nenhum"}`);

clearInterval(keepAwake);
await b.close(); await gpt.close(); await mcpApp.close(); mcpServer.close(); await c.close();
