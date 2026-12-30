/**
 * Controle do Mac pela tela real (Chromium) com um Mac de teste (scripts/_fake-mac-e2e.ts: executor real, ferramentas
 * do macOS falsas que registram cada chamada). Texto digitado = o mesmo caminho da voz (app.send).
 * Abre Calculadora, Safari e Spotify, ajusta e aumenta o volume, interrompe, e fotografa os quatro estados em Ajustes → Mac.
 */
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
const { chromium } = createRequire("/opt/node-tools/node_modules/")("playwright");
const OUT = "/tmp/pt/mac"; mkdirSync(OUT, { recursive: true });
const b = await chromium.launch();
const fails: string[] = [];
const ok = (cond: boolean, label: string, detail = "") => { console.log(`${cond ? "OK " : "FALHOU"} ${label}${detail ? ` — ${detail}` : ""}`); if (!cond) fails.push(label); };
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const p = await ctx.newPage();
const errs: string[] = []; p.on("pageerror", (e: Error) => errs.push(e.message.slice(0, 140)));
await p.goto("http://localhost:3123");
await p.fill("input[name=email]", "teste@local.dev"); await p.fill("input[name=password]", "senha-de-teste-123");
await p.getByRole("button", { name: "Entrar", exact: true }).click(); await p.waitForSelector(".brand", { state: "attached", timeout: 30000 });
const go = (name: string) => p.evaluate((n: string) => { const x = [...document.querySelectorAll("button")].find((y) => y.textContent?.trim() === n); (x as HTMLButtonElement | undefined)?.click(); }, name);
await go("Conversa"); await p.waitForSelector("textarea[aria-label='Pedido para o NOMAD']", { timeout: 30000 });
const calls = () => readFileSync("/tmp/fake-mac.log", "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
async function order(text: string, expect: RegExp) {
  const before = calls().length;
  const box = p.locator("textarea[aria-label='Pedido para o NOMAD']");
  await box.fill(text); await box.press("Enter");
  const shown = await p.waitForFunction((re: string) => new RegExp(re).test(document.body.innerText), expect.source, { timeout: 30000 }).then(() => true).catch(() => false);
  const ran = calls().slice(before);
  return { shown, ran };
}
const vol = () => { try { return JSON.parse(readFileSync("/tmp/fake-mac.log.volume", "utf8")); } catch { return null; } };
let r = await order("abre a calculadora", /Calculadora aberto/);
ok(r.shown && r.ran.some((c) => c.bin === "open" && c.args.join(" ") === "-a Calculator"), "Calculadora: open -a Calculator e confirmação de execução", JSON.stringify(r.ran.map((c) => c.args.join(" "))));
r = await order("NOMAD, abre o Safari", /Safari aberto/);
ok(r.shown && r.ran.some((c) => c.bin === "open" && c.args.join(" ") === "-a Safari"), "Safari");
r = await order("abre o spotify", /Spotify aberto/);
ok(r.shown && r.ran.some((c) => c.bin === "open" && c.args.join(" ") === "-a Spotify"), "Spotify");
r = await order("coloca o volume em 25", /Volume em 25%/);
ok(r.shown && vol()?.level === 25, "volume em 25", JSON.stringify(vol()));
r = await order("aumenta o volume", /Volume aumentado/);
ok(r.shown && vol()?.level === 35, "aumentar o volume (+10, lido de volta)", JSON.stringify(vol()));
r = await order("calcula 10 vezes 5 na calculadora", /10 × 5 = 50, feito na Calculadora/);
ok(r.shown && r.ran.some((c) => c.bin === "peekaboo" && c.args[0] === "type" && c.args[1] === "10*5="), "Calculadora por dentro (Pilot): 10×5 digitado e 50 lido do app", JSON.stringify(r.ran.filter((c) => c.bin === "peekaboo").map((c) => c.args.slice(0, 2).join(" "))));
r = await order("para tudo", /Interrompi|Nada estava rodando/);
ok(r.shown, "interromper (sem nada rodando: diz a verdade)");
await p.screenshot({ path: `${OUT}/conversa.png` });
await go("Ajustes");
await p.waitForSelector("#mac [aria-label='Estado do controle do Mac'] li", { timeout: 30000 });
const checks = await p.locator("#mac [aria-label='Estado do controle do Mac'] li").allInnerTexts();
console.log(checks.join("\n"));
ok(checks.length === 4 && /Mac conectado/.test(checks[0]!) && /Executor instalado/.test(checks[1]!) && /Permissões concedidas/.test(checks[2]!) && /Execução validada/.test(checks[3]!), "quatro estados separados no painel");
ok(/Pronto/.test(checks[3]!) && /volume_set|app_open|pilot/.test(checks[3]!), "execução validada por um comando real");
await p.locator("#mac").screenshot({ path: `${OUT}/painel-mac.png` });
ok(!errs.length, "sem erros na página", errs.join(" | "));
await b.close();
console.log(fails.length ? `\n${fails.length} falha(s)` : "\nTudo passou");
process.exit(fails.length ? 1 : 0);
