/**
 * E2E da biblioteca 3D no Spatial Director: o "GPT" (identidade de teste, MCP real) reconhece um motor V8, consulta
 * spatial_library e abre a apresentação pronta (sem roteiro). Interface real, motor 3D real; só a voz é emulada
 * (MP3 de silêncio + tempos por caractere, formato da ElevenLabs). O "Mac" narra, o "iPhone" acompanha.
 * Verifica: explosão em ordem de desmontagem, mecanismo em movimento sincronizado à fala, carcaça transparente,
 * comandos do GPT no meio (separar mais, remover, câmbio), comandos falados na tela e limpeza no fim.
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
const OUT = process.env.E2E_OUT ?? "/tmp/pt/sl", CPS = 14, dir = mkdtempSync(join(tmpdir(), "nomad-sd-"));
const t0 = Date.now(), lap = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s] ${s}`);
const mp3 = (sec: number) => { const f = join(dir, `${sec}.mp3`); execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", sec.toFixed(2), "-b:a", "64k", f]); return readFileSync(f).toString("base64"); };
const ttsCalls: string[] = [];

// ---- the brain on the real MCP, same database as the interface ----
const c = connect(process.env.DATABASE_URL!);
let [g] = await c.db.select().from(agents).where(eq(agents.slug, "gpt-e2e"));
g ??= (await c.db.insert(agents).values({ slug: "gpt-e2e", name: "GPT (teste E2E)", provider: "teste", mode: "mcp_pull", capabilities: ["analysis"], scopes: [...DEFAULT_SCOPES, "brain:coordinate"] }).returning())[0]!;
const mcpApp = createMcpApp({ db: c.db, publicUrl: "http://127.0.0.1:18768", ratePerMinute: 1000 });
const mcpServer = await listen(mcpApp, 18768);
const gpt = new Client({ name: "e2e", version: "1" });
await gpt.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:18768/mcp"), { requestInit: { headers: { authorization: `Bearer ${await issueToken(c.db, g.id)}` } } }));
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

// ---- the brain recognized an engine on camera: library first ----
let t = Date.now();
const lib = await call("spatial_library", { query: "motor V8 da GM" });
lap(`GPT spatial_library("motor V8 da GM") → ${lib.models.map((m: any) => m.id).join(", ")}; ${lib.models[0].parts.length} peças nomeadas, mecanismos: ${lib.models[0].mechanisms.map((m: any) => m.id).join(", ")} (${Date.now() - t} ms)`);
t = Date.now();
const v8 = lib.models[0];
const out = await call("spatial_present", { scene: { title: v8.title, object: v8.object, representation: "engineering_reconstruction", model: { library: v8.id }, sources: [{ title: "GM 5.3 Vortec", url: "https://www.motorreviewer.com/engine.php?engine_id=222" }] } });
lap(`GPT spatial_present (sem roteiro: a apresentação pronta) → ${out.steps} etapas, ${out.representation}, avisos: ${out.warnings.length} (${Date.now() - t} ms)`);
await mac.p.locator(".pres").waitFor({ timeout: 20000 });
await mac.p.getByText("Pausar").waitFor({ timeout: 60000 });
lap("mesa 3D aberta no Mac, que narra");
phone = await screen("iPhone", { ...devices["iPhone 13"], hasTouch: true });
await phone.p.locator(".pres").waitFor({ timeout: 20000 });
await mac.p.waitForTimeout(4700);
await mac.p.screenshot({ path: `${OUT}/mac-1-abertura-explodida.png` });
const ex = await mac.p.evaluate("(() => { const e = window.__nomadEngine; return { exploded: e.exploded, parts: e.partIds.length }; })()") as any;
lap(`abertura: explodido ${ex.exploded.toFixed(2)} em ordem de desmontagem, ${ex.parts} peças`);
// the crankshaft step: the mechanism runs from the word "transforma"
await mac.p.getByText("As bielas giram o virabrequim", { exact: false }).waitFor({ timeout: 90000 });
await mac.p.waitForFunction("(window.__nomadCues || []).some((c) => c.action === 'mechanism')", null, { timeout: 20000 });
const t0m = Date.now();
await mac.p.waitForSelector(".pres[data-mechanism='true'] .pres-badge[data-kind='simulation']", { timeout: 12000 }).then(() => lap(`selo "simulação cinemática ilustrativa" na tela ${Date.now() - t0m} ms depois do efeito (WebGL por software aqui)`)).catch(() => lap("(selo de simulação não apareceu em 12 s)"));
const m1 = await mac.p.evaluate("window.__nomadEngine.mechanismInfo") as any;
await mac.p.waitForTimeout(1200);
const m2 = await mac.p.evaluate("window.__nomadEngine.mechanismInfo") as any;
await mac.p.screenshot({ path: `${OUT}/mac-2-virabrequim-girando.png` });
const cues = (await mac.p.evaluate("window.__nomadCues") as any[]).filter((x) => x.action === "mechanism");
const say4 = "As bielas giram o virabrequim, que transforma o sobe e desce em rotação.";
lap(`mecanismo ligado na palavra "transforma" (voz em ${cues[0].voice?.toFixed(2)} s; a palavra começa em ${(say4.indexOf("transforma") / CPS).toFixed(2)} s): virabrequim de ${m1.angles.crank.toFixed(0)}° para ${m2.angles.crank.toFixed(0)}° em 1,2 s; mecanismo marcado na mesa: ${await mac.p.locator(".pres[data-mechanism='true']").count() > 0}`);
{ // the iPhone shows the step the Mac is narrating (never ahead of it)
  const macCap = (await mac.p.locator(".pres-caption").last().innerText()).slice(0, 30), tp = Date.now();
  await phone.p.locator(".pres-caption", { hasText: macCap }).waitFor({ timeout: 30000 });
  lap(`iPhone na mesma etapa do Mac ("${macCap}…") em ${Date.now() - tp} ms; acompanhando: ${await phone.p.locator(".pres-bar .hint").innerText().catch(() => "?")}`);
}
await phone.p.waitForTimeout(1200); await phone.p.screenshot({ path: `${OUT}/iphone-2-virabrequim.png` });
// the last part of the tour: transparent shell + the whole cycle
await mac.p.getByText("Com a carcaça transparente", { exact: false }).waitFor({ timeout: 120000 });
await mac.p.waitForTimeout(3500);
await call("spatial_direct", { action: "pause" }); // the owner says "espera": everything holds where it is
await mac.p.screenshot({ path: `${OUT}/mac-3-ciclo-transparente.png` });
const op = await mac.p.evaluate("window.__nomadEngine.opacities") as Record<string, number>;
lap(`carcaça transparente: bloco ${op.bloco}, cabeçote ${op.cabecote_e}, coletor ${op.coletor_admissao}; pistão ${op.pistao_1} (sólido); mecanismo rodando: ${(await mac.p.evaluate("window.__nomadEngine.mechanismInfo") as any).running}`);
await phone.p.waitForTimeout(800); await phone.p.screenshot({ path: `${OUT}/iphone-3-ciclo.png` });

// ---- the owner talks: "separa um pouco mais as peças", then the brain changes the script ----
const rep = await call("spatial_direct", { action: "replace_script", script: [
  { title: "Mais espaço", say: "Separando um pouco mais as peças e tirando o coletor de admissão.", cues: [{ action: "explode", amount: 1, at_text: "Separando" }, { action: "spread", factor: 1.5, at_text: "mais" }, { action: "remove", part: "coletor_admissao", at_text: "coletor" }] },
  { title: "Virabrequim isolado", say: "Agora só o virabrequim, girando.", cues: [{ action: "isolate", part: "virabrequim", at_text: "virabrequim" }, { action: "mechanism", run: true, seconds: 4, at_text: "girando" }] },
] });
lap(`spatial_direct replace_script → ${JSON.stringify(rep).slice(0, 120)}`);
await mac.p.getByText("Separando um pouco mais", { exact: false }).waitFor({ timeout: 30000 });
await phone.p.getByText("Separando um pouco mais", { exact: false }).waitFor({ timeout: 15000 });
await mac.p.waitForTimeout(2600);
await mac.p.screenshot({ path: `${OUT}/mac-4-separado.png` });
lap(`GPT trocou o roteiro: espaçamento ${(await mac.p.evaluate("window.__nomadEngine.spreadFactor") as number).toFixed(2)}, peças escondidas: ${JSON.stringify(await mac.p.evaluate("window.__nomadEngine.hiddenParts()"))}`);
await mac.p.getByText("Agora só o virabrequim", { exact: false }).waitFor({ timeout: 20000 });
await mac.p.waitForTimeout(1500);
await mac.p.screenshot({ path: `${OUT}/mac-5-virabrequim-isolado.png` });

// ---- spoken on the screen, without the brain ----
const box = mac.p.locator("textarea").first();
await box.fill("deixa a carcaça transparente"); await box.press("Enter");
await mac.p.waitForTimeout(700);
lap(`"deixa a carcaça transparente" → bloco ${(await mac.p.evaluate("window.__nomadEngine.opacities") as any).bloco} (na hora, sem o GPT)`);
await box.fill("remonta tudo"); await box.press("Enter");
await mac.p.locator(".pres").waitFor({ state: "detached", timeout: 15000 });
await phone.p.locator(".pres").waitFor({ state: "detached", timeout: 15000 });
const left = await c.db.execute("select count(*)::int as n from spatial_presentations" as any).then((r: any) => r.rows[0].n);
lap(`"remonta tudo" → remontou e encerrou nos dois; linhas temporárias: ${left}; canvases restantes: ${await mac.p.locator(".pres canvas").count()}`);

// ---- the gearbox: the brain engages gears ----
const gb = (await call("spatial_library", { query: "caixa de câmbio" })).models[0];
await call("spatial_present", { scene: { title: gb.title, object: gb.object, representation: "engineering_reconstruction", model: { library: "gearbox" }, sources: [{ title: "TREMEC T-5", url: "https://www.moderndriveline.com/?p=36914" }] }, script: [
  { say: "Engatando a primeira.", cues: [{ action: "intro" }] },
  { say: "Na primeira, a saída gira três vírgula três cinco vezes mais devagar.", cues: [{ action: "assemble" }, { action: "transparent", part: "carcaça", opacity: 0.1 }, { action: "mechanism", run: true, mechanism: "marcha_1", seconds: 5, at_text: "saída" }] },
  { say: "Pronto.", cues: [{ action: "assemble" }] },
] });
await mac.p.getByText("Na primeira, a saída", { exact: false }).waitFor({ timeout: 60000 });
await mac.p.waitForTimeout(2500);
const gi = await mac.p.evaluate("window.__nomadEngine.mechanismInfo") as any;
await mac.p.screenshot({ path: `${OUT}/mac-6-cambio-primeira.png` });
lap(`câmbio: marcha engatada ${gi.gear}, entrada em ${gi.angles.entrada.toFixed(0)}°`);
await call("spatial_direct", { action: "end" });
await mac.p.locator(".pres").waitFor({ state: "detached", timeout: 15000 });
lap(`vozes pedidas: ${ttsCalls.length} (todas do Mac: ${ttsCalls.every((x) => x.startsWith("Mac"))}); erros nas páginas: ${[...mac.errs, ...phone.errs].join(" / ") || "nenhum"}`);

clearInterval(keepAwake);
await b.close(); await gpt.close(); await mcpApp.close(); mcpServer.close(); await c.close();
