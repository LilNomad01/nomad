/**
 * Laboratório 3D, mãos livres — teste automatizado no navegador real (Chromium, WebGL por software, servidor local):
 *  - um clique em "Iniciar conversa" e depois só voz: comandos seguidos sem nenhum outro clique;
 *  - gestos girando o relógio ao mesmo tempo (câmera falsa do Chromium; o detector de mãos do MediaPipe é emulado,
 *    porque o pacote vem do jsDelivr, bloqueado aqui; o caminho câmera → gesto → cena é o do app);
 *  - o "GPT" é emulado sobre o MCP real (spatial_state, spatial_command, answer_request), com regras fixas de teste;
 *  - a voz do NOMAD é emulada no lugar da ElevenLabs (MP3 mudo com a duração da fala), o reconhecimento de fala é um
 *    SpeechRecognition falso que "ouve" as frases do roteiro, e o microfone é um sinal controlado pelo teste;
 *  - interrupção (barge-in), eco da própria voz, frase repetida, silenciar, encerrar, câmera e microfone liberados;
 *  - modelo com 336 peças, troca de modelos seguida e memória antes e depois.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { and, eq, gt } from "drizzle-orm";
import { agents, connect, requests } from "@nomad/database";
import { DEFAULT_SCOPES, issueToken } from "@nomad/security";
import { createMcpApp, listen } from "../apps/mcp-server/src/server";

const { chromium } = createRequire("/opt/node-tools/node_modules/")("playwright");
const OUT = "/tmp/pt/voice", CPS = 14, dir = mkdtempSync(join(tmpdir(), "nomad-hf-")); mkdirSync(OUT, { recursive: true });
const t0 = Date.now(), lap = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s] ${s}`);
const fails: string[] = [];
const check = (cond: boolean, label: string, detail = "") => { lap(`${cond ? "OK " : "FALHOU"} ${label}${detail ? ` — ${detail}` : ""}`); if (!cond) { fails.push(label); if (fails.length <= 2) for (const x of consoleLog.slice(-14)) console.log(`     ${x}`); } };
let consoleLog: string[] = [];
const mp3 = (sec: number) => { const f = join(dir, `${sec.toFixed(2)}.mp3`); execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", sec.toFixed(2), "-b:a", "64k", f]); return readFileSync(f); };

// ---- the brain: the real MCP, a test identity, fixed rules (emulation of the GPT) ----
const c = connect(process.env.DATABASE_URL!);
let [g] = await c.db.select().from(agents).where(eq(agents.slug, "gpt-e2e"));
g ??= (await c.db.insert(agents).values({ slug: "gpt-e2e", name: "GPT (teste E2E)", provider: "teste", mode: "mcp_pull", capabilities: ["analysis"], scopes: [...DEFAULT_SCOPES, "brain:coordinate"] }).returning())[0]!;
const mcpApp = createMcpApp({ db: c.db, publicUrl: "http://127.0.0.1:18770", ratePerMinute: 2000 });
const mcpServer = await listen(mcpApp, 18770);
const gpt = new Client({ name: "e2e", version: "1" });
await gpt.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:18770/mcp"), { requestInit: { headers: { authorization: `Bearer ${await issueToken(c.db, g.id)}` } } }));
const call = async (name: string, args: Record<string, unknown> = {}) => { const r: any = await gpt.callTool({ name, arguments: args }); const d = JSON.parse(r.content[0].text); if (r.isError) throw new Error(d.message); return d; };
await call("spatial_direct", { action: "end" }).catch(() => {});
const brainLog: { text: string; did: string; ms: number }[] = [];
let brainOn = true;
const since = new Date();
void (async () => {
  const seen = new Set<string>();
  while (brainOn) {
    await new Promise((r) => setTimeout(r, 300));
    const rows = await c.db.select().from(requests).where(and(eq(requests.status, "pending"), gt(requests.createdAt, since))).catch(() => []);
    for (const r of rows) {
      if (seen.has(r.id)) continue; seen.add(r.id);
      const t = Date.now(), said = r.content.split("\n\n[")[0]!, ctxLine = r.content.slice(said.length);
      let answer = "Não entendi esse pedido.", did = "nada";
      if (/explica/i.test(said)) {
        const st = await call("spatial_state");
        const name = st.screen?.selected ?? ctxLine.match(/última peça citada: ([^.;]+)/)?.[1] ?? null;
        const part = st.parts.find((p: any) => p.name === name);
        answer = part ? `Essa é a ${part.name}. No arquivo ela mede ${part.size.map((v: number) => (v * 1000).toFixed(1).replace(".", ",")).join(" por ")} milímetros e o material é ${part.material ?? "não informado"}. Ela trabalha junto com a âncora, liberando a energia do tambor em passos.` : "Não sei qual peça você quer dizer.";
        did = `spatial_state → explicou ${name}`;
      } else if (/resto|destaque/i.test(said)) {
        const out = await call("spatial_command", { action: "opacity", all: true, except: ["Balanço e espiral", "Âncora"], value: 0.2 });
        answer = out.ok ? `Pronto. ${out.result.match(/Tela:[^]*$/)?.[0] ?? ""}` : `Não consegui: ${out.result}`;
        did = `spatial_command opacity all except → ${out.ok ? "ok" : "falhou"}`;
      }
      await call("answer_request", { request_id: r.id, answer });
      brainLog.push({ text: said, did, ms: Date.now() - t });
    }
  }
})();

// ---- the screen ----
const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required",
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--enable-precise-memory-info", "--js-flags=--expose-gc"] });
const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, permissions: ["camera", "microphone"] });
const p = await ctx.newPage();
const errs: string[] = []; p.on("pageerror", (e: Error) => errs.push(e.message.slice(0, 160)));
// the page's own voice diagnostics, printed when a check fails
consoleLog = []; p.on("console", (m: any) => { const t = m.text(); if (t.startsWith("[nomad]")) consoleLog.push(`${((Date.now() - t0) / 1000).toFixed(1)} ${t.slice(0, 160)}`); });
const tts: string[] = [];
await p.route("**/api/voice/speak", async (r: any) => {
  const body = JSON.parse(r.request().postData() ?? "{}");
  tts.push(String(body.text).slice(0, 90));
  await p.evaluate(() => { (window as any).__ttsCount = ((window as any).__ttsCount || 0) + 1; }).catch(() => {});
  await r.fulfill({ contentType: "audio/mpeg", body: mp3(Math.max(1, String(body.text).length / CPS)) });
});
// the MediaPipe hand detector, emulated: a pinching hand that moves sideways (turns the model) and some inference cost
await p.route("**/@mediapipe/tasks-vision@*/vision_bundle.mjs", (r: any) => r.fulfill({ contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body: `
  export const FilesetResolver = { forVisionTasks: async () => ({}) };
  export const HandLandmarker = { createFromOptions: async () => ({
    detectForVideo: () => { window.__hands = (window.__hands || 0) + 1; const t0 = performance.now(); while (performance.now() - t0 < 8) {}
      const k = (window.__hands % 240) / 240, x = 0.3 + 0.4 * Math.sin(k * Math.PI * 2);
      const lm = Array.from({ length: 21 }, () => ({ x, y: 0.5, z: 0 })); lm[4] = { x, y: 0.5, z: 0 }; lm[8] = { x: x + 0.01, y: 0.5, z: 0 };
      return { landmarks: window.__handsOn === false ? [] : [lm] }; },
    close: () => { window.__handsClosed = (window.__handsClosed || 0) + 1; } }) };` }));
await p.addInitScript(`
  const w = window;
  w.__nomadCues = [];
  // the microphone: a signal the test raises when "the owner speaks" (for the interruption watcher and the level meter)
  w.__mics = []; w.__level = 0;
  const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (cst) => {
    if (!cst.audio) return orig(cst);
    const ac = new AudioContext(), osc = ac.createOscillator(), gain = ac.createGain(), dst = ac.createMediaStreamDestination();
    osc.frequency.value = 220; gain.gain.value = 0.0001; osc.connect(gain); gain.connect(dst); osc.start();
    const tick = setInterval(() => { gain.gain.value = w.__level || 0.0001; }, 20);
    dst.stream.getTracks().forEach((t) => { const stop = t.stop.bind(t); t.stop = () => { clearInterval(tick); stop(); if (ac.state !== "closed") void ac.close().catch(() => {}); }; });
    w.__mics.push(dst.stream); return dst.stream;
  };
  // speech recognition: "hears" the phrases the test queues, word by word, then closes like the real one
  w.__say = []; w.__recStarts = 0; w.__recLive = 0;
  class FakeRec {
    lang = ""; interimResults = true; continuous = false; alive = false; timer = 0;
    onresult = null; onend = null; onerror = null; onstart = null; onaudiostart = null;
    start() {
      w.__recStarts++; w.__recLive++; this.alive = true;
      setTimeout(() => { if (!this.alive) return; this.onstart?.(); this.onaudiostart?.(); this.next(); }, 60);
    }
    next = () => {
      if (!this.alive) return;
      const phrase = w.__say.shift();
      if (!phrase) { this.timer = setTimeout(this.next, 150); return; }
      const words = phrase.split(" "); let i = 0;
      const step = () => {
        if (!this.alive) return;
        i++; const done = i >= words.length, text = words.slice(0, i).join(" ");
        const res = [[{ transcript: text.replace("§dup§ ", "") }]]; res[0].isFinal = done;
        this.onresult?.({ resultIndex: 0, results: res });
        // "§dup§": the recognizer glitch of handing the same final result twice in one turn
        if (done && phrase.startsWith("§dup§")) this.onresult?.({ resultIndex: 0, results: res });
        if (!done) this.timer = setTimeout(step, 90);
      };
      step();
    };
    stop() { if (!this.alive) return; this.alive = false; clearTimeout(this.timer); setTimeout(() => { w.__recLive--; this.onend?.(); }, 40); }
    abort() { this.stop(); }
  }
  w.SpeechRecognition = w.webkitSpeechRecognition = FakeRec;
`);
await p.goto("http://localhost:3123");
await p.fill("input[name=email]", "teste@local.dev"); await p.fill("input[name=password]", "senha-de-teste-123");
await p.getByRole("button", { name: "Entrar", exact: true }).click(); await p.waitForSelector(".brand", { state: "attached", timeout: 20000 });
await p.evaluate(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Laboratório 3D"); (b as HTMLButtonElement | undefined)?.click(); });
await p.waitForSelector(".lab", { timeout: 20000 });
const mem = () => p.evaluate(() => { (globalThis as any).gc?.(); return Math.round(((performance as any).memory?.usedJSHeapSize ?? 0) / 1048576 * 10) / 10; });
const memStart = await mem();
lap(`laboratório aberto; memória JS ${memStart} MB`);

// ---- the watch, and the hands turning it ----
await p.selectOption("select[aria-label='Biblioteca 3D']", "watch");
await p.waitForFunction(`window.__nomadLab?.hasModel && document.querySelector(".lab-title")?.textContent?.includes("Relógio")`, null, { timeout: 60000 });
const scene = () => p.evaluate(`(() => { const e = window.__nomadLab; const s = e.labScene(); return { visible: s.visible, parts: s.parts, explode: s.explode, spread: s.spread, opacity: s.opacity, selected: s.selected, mechanism: s.mechanism, yaw: s.camera.yaw, hidden: s.hidden }; })()`) as Promise<any>;
let clicks = 0;
const click = async (sel: string) => { clicks++; await p.click(sel); };
await click("button:has-text('Gestos')");
await p.waitForFunction("(window.__hands || 0) > 5", null, { timeout: 20000 }).catch(() => {});
const camLive = () => p.evaluate(() => { const v = document.querySelector(".lab-cam video") as HTMLVideoElement | null; const s = v?.srcObject as MediaStream | null; return !!s && s.getVideoTracks().some((t) => t.readyState === "live"); });
lap(`gestos ligados: câmera ${await camLive() ? "ligada" : "desligada"}, mão detectada ${await p.evaluate("window.__hands || 0")} vezes`);

// ---- one click: the conversation starts; from here on, only voice ----
await click("button[aria-label='Iniciar conversa']");
const talkState = () => p.evaluate(() => document.querySelector(".lab-talk")?.getAttribute("data-state") ?? "desligada");
await p.waitForFunction(() => document.querySelector(".lab-talk")?.getAttribute("data-state") === "Ouvindo", null, { timeout: 15000 });
const clicksAtStart = clicks;
// the owner says "NOMAD, …" (the wake word is on, as by default); the follow-up without the name is tested apart,
// because this machine renders slowly enough to stretch the gaps between sentences past the 20 s window
const sayAndWait = async (phrase: string, until: string, label: string, ms = 20000) => {
  const before = await scene(), y0 = before.yaw, t = Date.now();
  const spoken = /nomad/i.test(phrase) ? phrase : `NOMAD, ${phrase.charAt(0).toLowerCase()}${phrase.slice(1)}`;
  await p.evaluate((s: string) => { (window as any).__say.push(s); }, spoken);
  const okd = await p.waitForFunction(until, null, { timeout: ms }).then(() => true).catch(() => false);
  const after = await scene();
  check(okd, `"${phrase}" → ${label}`, `${Date.now() - t} ms; ${JSON.stringify({ visíveis: `${after.visible}/${after.parts}`, explosão: after.explode, opacidade: Object.keys(after.opacity).length, selecionada: after.selected, mecanismo: after.mechanism })}; giro pelos gestos durante o comando: ${Math.abs(after.yaw - y0).toFixed(1)}°`);
  // the line opens again by itself before the next phrase
  await p.waitForFunction(() => document.querySelector(".lab-talk")?.getAttribute("data-state") === "Ouvindo", null, { timeout: 30000 }).catch(() => {});
  return after;
};
const S = (js: string) => `(() => { const e = window.__nomadLab; const s = e.labScene(); return ${js}; })()`;
let n = 0;
await sayAndWait("NOMAD, isola o mecanismo interno.", S("s.visible === 11"), "só o mecanismo interno (11 peças)"); n++;
await sayAndWait("Mostra tudo.", S("s.visible === 16"), "todas visíveis"); n++;
await sayAndWait("Deixa a carcaça com 15% de opacidade.", S("Object.keys(s.opacity).length === 5 && Object.values(s.opacity).every((v) => v === 15)"), "carcaça (5 peças) a 15%"); n++;
await sayAndWait("Explode um pouco mais.", S("s.explode >= 29 && s.explode <= 31"), "explosão 30%"); n++;
await sayAndWait("Explode mais.", S("s.explode >= 59 && s.explode <= 61"), "explosão 60%"); n++;
await sayAndWait("Seleciona a roda de escape.", S("s.selected === 'Roda de escape'"), "roda de escape selecionada"); n++;
// to the brain (emulated): it reads the real state and answers; the answer is spoken
const reqBefore = brainLog.length;
{
  // to the brain (emulated): it reads the real state and answers; the answer is spoken — and interrupted mid-way
  const t = Date.now();
  await p.evaluate(() => { (window as any).__say.push("NOMAD, me explica essa engrenagem."); });
  const speaking = await p.waitForFunction(() => document.querySelector(".lab-talk")?.getAttribute("data-state") === "Falando", null, { timeout: 30000 }).then(() => true).catch(() => false);
  check(speaking && brainLog.length > reqBefore && /Roda de escape/.test(tts.at(-1) ?? ""), "\"Me explica essa engrenagem.\" → o GPT explica a peça selecionada (estado real) e o NOMAD fala", `${Date.now() - t} ms até começar a falar; ${brainLog.at(-1)?.did}; voz: "${tts.at(-1)}"`); n++;
}
{
  await p.waitForFunction(() => document.querySelector(".lab-talk")?.getAttribute("data-state") === "Falando", null, { timeout: 15000 }).catch(() => {});
  const t = Date.now();
  await p.evaluate(() => { (window as any).__say.push("Espera, isola a âncora."); (window as any).__level = 0.6; });
  const stopped = await p.waitForFunction(() => document.querySelector(".lab-talk")?.getAttribute("data-state") !== "Falando", null, { timeout: 15000 }).then(() => Date.now() - t).catch(() => -1);
  await p.evaluate(() => { (window as any).__level = 0; });
  const isolated = await p.waitForFunction(S("s.visible === 1 && s.selected === 'Âncora'"), null, { timeout: 20000 }).then(() => true).catch(() => false);
  check(stopped > 0 && isolated, `interrupção: "Espera, isola a âncora." no meio da fala`, `a voz parou ${stopped} ms depois de o dono começar a falar; âncora isolada: ${isolated}`); n++;
  await p.waitForFunction(() => document.querySelector(".lab-talk")?.getAttribute("data-state") === "Ouvindo", null, { timeout: 30000 }).catch(() => {});
}
await sayAndWait("Mostra tudo.", S("s.visible === 16"), "todas visíveis de novo"); n++;
await sayAndWait("Deixa só as pontes visíveis.", S("s.visible === 3 && s.hidden.length === 13"), "só as 3 pontes"); n++;
await sayAndWait("Mostra tudo.", S("s.visible === 16"), "todas visíveis"); n++;
await sayAndWait("Liga o mecanismo.", S("s.mechanism === 'rodando'"), "mecanismo rodando (cinemático, ilustrativo)"); n++;
{
  const before = brainLog.length;
  await sayAndWait("Deixa o balanço e a âncora em destaque com o resto a 20%.", "window.__nomadLab && Object.keys(window.__nomadLab.labScene().opacity).length === 14", "o NOMAD deixou 14 peças a 20% pelo MCP (spatial_command) e confirmou", 30000); n++;
  await p.waitForFunction(() => document.querySelector(".lab-talk")?.getAttribute("data-state") === "Falando", null, { timeout: 30000 }).catch(() => {});
  check(brainLog.length > before && /Tela:/.test(tts.at(-1) ?? "") , "a resposta falada repete o que a tela confirmou", `"${tts.at(-1)}"`);
}
await sayAndWait("Remonta tudo.", S("s.explode === 0 && s.visible === 16 && Object.keys(s.opacity).length === 0"), "remontado: no lugar, visível e sólido"); n++;
// ---- pointing words: "essa peça", "o restante", "esse objeto" act on the part in focus ----
await sayAndWait("Seleciona a âncora.", S("s.selected === 'Âncora'"), "âncora selecionada"); n++;
await sayAndWait("Deixe o restante transparente.", S("Object.keys(s.opacity).length === 15 && s.opacity['Âncora'] === undefined"), "o restante (15 peças) transparente, a âncora sólida"); n++;
await sayAndWait("Isole essa peça.", S("s.visible === 1 && s.selected === 'Âncora'"), "\"essa peça\" = a âncora isolada"); n++;
await sayAndWait("NOMAD, exploda esse objeto.", S("s.explode === 100"), "objeto explodido (com \"NOMAD\" na frente)"); n++;
await sayAndWait("Remonte o objeto.", S("s.explode === 0 && s.visible === 16 && Object.keys(s.opacity).length === 0"), "remontado"); n++;
// ---- a plain order for the Mac: here no Mac is paired, so the NOMAD says so out loud (nothing is hidden) ----
{
  const t = Date.now(), before = tts.length;
  await p.evaluate(() => { (window as any).__say.push("Abra o Spotify."); });
  const said = await p.waitForFunction((k: number) => (window as any).__ttsCount > k, before, { timeout: 15000 }).then(() => true).catch(() => false);
  check(said && /Mac/.test(tts.at(-1) ?? ""), "\"Abra o Spotify.\" sem Mac pareado: a recusa real é falada (direto, sem o GPT)", `${Date.now() - t} ms; "${tts.at(-1)}"`);
  await p.waitForFunction(() => document.querySelector(".lab-talk")?.getAttribute("data-state") === "Ouvindo", null, { timeout: 30000 }).catch(() => {});
}
// ---- wake word: after the follow-up (20 s) without talking, only sentences with "NOMAD" count ----
{
  await p.waitForFunction(() => document.querySelector(".lab-talk")?.getAttribute("data-state") === "Em espera", null, { timeout: 40000 }).catch(() => {});
  const standby = await talkState();
  await p.evaluate(() => { (window as any).__say.push("Isola a âncora."); });
  await p.waitForTimeout(4000);
  const ignored = (await scene()).visible === 16;
  await p.evaluate(() => { (window as any).__say.push("NOMAD, isola a âncora."); });
  const woke = await p.waitForFunction(S("s.visible === 1"), null, { timeout: 40000 }).then(() => true).catch(() => false);
  // right after it acted, the conversation is open: the next sentence needs no name
  await p.evaluate(() => { (window as any).__say.push("Mostra tudo."); });
  const follow = await p.waitForFunction(S("s.visible === 16"), null, { timeout: 40000 }).then(() => true).catch(() => false);
  check(standby === "Em espera" && ignored && woke && follow, "palavra de ativação: em espera, frase sem \"NOMAD\" ignorada, com \"NOMAD\" executada, e a seguinte sem o nome aceita", `estado: ${standby}; ignorada: ${ignored}; acordou: ${woke}; seguinte sem o nome: ${follow}`); n++;
}
check(clicks === clicksAtStart, `${n} comandos de voz seguidos sem nenhum clique depois de iniciar`, `cliques depois de iniciar: ${clicks - clicksAtStart}`);
const yawSpan = await p.evaluate("window.__hands || 0");
check(yawSpan > 50, "gestos rodando o tempo todo junto com a voz", `${yawSpan} detecções de mão; erros na página: ${errs.length}`);

// ---- the NOMAD's own voice is not the owner: the tail of its sentence, picked up right after it stops, is ignored ----
{
  const k = tts.length;
  await p.evaluate(() => { (window as any).__say.push("NOMAD, abra o Spotify."); });
  // the refusal is spoken; the echo comes right after the voice stops
  await p.waitForFunction(() => document.querySelector(".lab-talk")?.getAttribute("data-state") === "Falando", null, { timeout: 40000 }).catch(() => {});
  await p.waitForFunction(() => document.querySelector(".lab-talk")?.getAttribute("data-state") !== "Falando", null, { timeout: 40000 }).catch(() => {});
  const r0 = (await c.db.select().from(requests).where(gt(requests.createdAt, since))).length;
  const echo = (tts.at(-1) ?? "").split(" ").slice(0, 6).join(" ");
  await p.evaluate((x: string) => { (window as any).__say.push(x); }, echo);
  const seen = consoleLog.length;
  for (let i = 0; i < 30 && !consoleLog.slice(seen).some((x) => /Eco da própria voz|Ignorado/.test(x)); i++) await p.waitForTimeout(1000);
  await p.waitForTimeout(3000);
  const r1 = (await c.db.select().from(requests).where(gt(requests.createdAt, since))).length;
  const asEcho = consoleLog.slice(seen).some((x) => x.includes("Eco da própria voz ignorado"));
  const asNoName = consoleLog.slice(seen).some((x) => x.includes("Ignorado (sem a palavra NOMAD"));
  check(r1 === r0 && (asEcho || asNoName), "a própria voz do NOMAD captada pelo microfone não vira pedido", `"${echo}" ouvido de volta: pedidos novos ${r1 - r0}; barrado ${asEcho ? "como eco" : asNoName ? "pela palavra de ativação (o reconhecedor daqui demorou mais que a janela de eco)" : "por nada"}`);
}
// ---- the same sentence twice in a row (recognizer glitch): done once ----
{
  await p.evaluate(() => { (window as any).__nomadLab.explode(0, { delay: 0, dur: 100 }); });
  await p.waitForTimeout(500);
  await p.evaluate(() => { (window as any).__say.push("§dup§ NOMAD, explode um pouco mais."); });
  // this machine renders slowly: wait for the command to land, then a while longer for any second run
  await p.waitForFunction(S("s.explode > 0"), null, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(6000);
  const s = await scene();
  check(s.explode === 30, "o reconhecedor entregando a mesma frase final duas vezes no mesmo turno: roda uma vez", `explosão ${s.explode}% (uma vez = 30%, duas = 60%)`);
}

// ---- mute: nothing reopens the microphone, not even an answer arriving ----
const liveMics = () => p.evaluate(() => ((window as any).__mics as MediaStream[]).filter((s) => s.getAudioTracks().some((t) => t.readyState === "live")).length);
await click("button[aria-label='Silenciar microfone']");
await p.waitForTimeout(800);
const r0 = await p.evaluate("window.__recStarts");
await p.evaluate(() => { (window as any).__say.push("Explode tudo."); });
await p.waitForTimeout(5000);
const r1 = await p.evaluate("window.__recStarts");
const sMuted = await scene();
check(r1 === r0 && (await liveMics()) === 0 && (await talkState()) === "Silenciado" && sMuted.explode < 100, "silenciado: microfone fechado e nada reabre por 5 s", `reconhecimento aberto de novo: ${r1 - r0} vezes; microfones vivos: ${await liveMics()}; o "Explode tudo." dito no mudo não fez nada`);
await click("button[aria-label='Ativar microfone']");
await p.waitForFunction(() => document.querySelector(".lab-talk")?.getAttribute("data-state") === "Ouvindo", null, { timeout: 15000 }).catch(() => {});
check((await talkState()) === "Ouvindo", "ativar de novo: volta a ouvir sozinho");
await p.evaluate(() => { (window as any).__say.length = 0; });

// ---- end: the conversation and every microphone close; nothing comes back ----
await click("button[aria-label='Encerrar conversa']");
await p.waitForTimeout(1500);
const r2 = await p.evaluate("window.__recStarts");
await p.waitForTimeout(4000);
check((await p.evaluate("window.__recStarts")) === r2 && (await liveMics()) === 0 && (await talkState()) === "desligada", "encerrar: conversa e microfones fechados, sem reabrir", `microfones vivos: ${await liveMics()}; reconhecimento ativo: ${await p.evaluate("window.__recLive")}`);
// gestures off and the camera closes too
await click("button:has-text('Desligar gestos')");
await p.waitForTimeout(800);
check(!(await camLive()) && (await p.evaluate("window.__handsClosed || 0")) >= 1, "gestos desligados: câmera fechada e detector liberado");

// ---- 336 parts, then consecutive model switches (no GPU leftovers), then memory ----
{
  const t = Date.now();
  await p.setInputFiles("input[type=file]", join(OUT, "conjunto-teste-336.glb"));
  await p.waitForFunction(`window.__nomadLab?.hasModel && window.__nomadLab.labScene().parts === 336`, null, { timeout: 60000 }).catch(() => {});
  const opened = Date.now() - t, s = await scene();
  await p.evaluate(() => { const e = (window as any).__nomadLab; e.explode(1, { delay: 0, dur: 400 }); });
  await p.waitForTimeout(2600);
  const names = await p.evaluate(() => [...document.querySelectorAll(".lab-tag")].filter((x) => (x as HTMLElement).closest("div")?.style.display !== "none" && getComputedStyle(x).opacity !== "0").length);
  const iso = await p.evaluate(() => (window as any).__nomadLab && (() => { const e = (window as any).__nomadLab; const xs = e.findAll("engrenagens"); e.isolateMany(xs); return e.labScene().visible; })());
  await p.screenshot({ path: `${OUT}/336-pecas.png` });
  check(s.parts === 336 && iso === 30 && names <= 25, "modelo com 336 peças: abre, explode e isola por palavra", `aberto em ${opened} ms; nomes na tela ao explodir: ${names} (limite 24 + selecionada); "engrenagens" → ${iso} peças`);
  await p.evaluate(() => { const e = (window as any).__nomadLab; e.restoreAll(); });
}
const switches: string[] = [];
for (const id of ["v8", "turbo", "gearbox", "turbofan", "watch", "v8", "turbo", "watch"]) {
  const t = Date.now();
  await p.selectOption("select[aria-label='Biblioteca 3D']", id);
  await p.waitForFunction((x: string) => { const e = (window as any).__nomadLab; return e?.hasModel && (document.querySelector(".lab-title")?.textContent ?? "").length > 3 && e.__lastId !== x && ((e.__lastId = x), true); }, id, { timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(600);
  const gpu = await p.evaluate("window.__nomadLab.gpu") as any;
  switches.push(`${id} ${Date.now() - t} ms (${gpu.geometries} geometrias na GPU)`);
}
const geo = switches.map((x) => Number(x.match(/\((\d+) geometrias/)?.[1] ?? 0));
const near = (a: number, b: number) => Math.abs(a - b) <= 3;
check(near(geo[1]!, geo[6]!) && near(geo[0]!, geo[5]!) && near(geo[4]!, geo[7]!), "troca seguida de 8 modelos: a GPU guarda só o modelo aberto (o mesmo modelo, a mesma conta)", switches.join("; "));
// leaving the lab and coming back, five times
for (let i = 0; i < 5; i++) {
  await p.evaluate(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Conversa"); (b as HTMLButtonElement | undefined)?.click(); });
  await p.waitForTimeout(400);
  await p.evaluate(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Laboratório 3D"); (b as HTMLButtonElement | undefined)?.click(); });
  await p.waitForFunction("window.__nomadLab?.hasModel", null, { timeout: 60000 }).catch(() => {});
}
await p.evaluate(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Conversa"); (b as HTMLButtonElement | undefined)?.click(); });
await p.waitForTimeout(1500);
const memEnd = await mem();
check(memEnd < memStart + 40 && (await p.locator("canvas").count()) <= 1, "memória depois da sessão", `${memStart} MB no início (laboratório vazio) → ${memEnd} MB depois de tudo, com o laboratório fechado; canvases restantes: ${await p.locator("canvas").count()}`);
check(!errs.length, "sem exceções na página", errs.slice(0, 4).join(" | "));
lap(`voz do NOMAD (emulada) falou ${tts.length} vezes; o GPT (emulado) atendeu ${brainLog.length} pedidos: ${brainLog.map((x) => `"${x.text.slice(0, 40)}" → ${x.did} (${x.ms} ms)`).join("; ")}`);
lap(fails.length ? `FALHAS: ${fails.join("; ")}` : "tudo passou");
brainOn = false;
await b.close(); await gpt.close(); await mcpApp.close(); mcpServer.close(); await c.close();
process.exit(0);
