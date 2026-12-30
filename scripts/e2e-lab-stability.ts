/**
 * Estabilidade do Laboratório 3D: abre e fecha o laboratório, troca de modelo e abre apresentações várias vezes
 * seguidas, como uma sessão longa. Registra erros do console, contextos WebGL perdidos, a página de erro do Next
 * e a memória JS antes e depois.  N=20 npx tsx scripts/e2e-lab-stability.ts
 */
import { createRequire } from "node:module";
const { chromium } = createRequire("/opt/node-tools/node_modules/")("playwright");
const N = Number(process.env.N ?? 20);
const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--enable-precise-memory-info", "--js-flags=--expose-gc"] });
const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
const p = await ctx.newPage();
const log: string[] = [], errs: string[] = [];
p.on("console", (m: any) => { const t = m.text(); if (/webgl|context|three|error/i.test(t)) log.push(`${m.type()}: ${t.slice(0, 160)}`); });
p.on("pageerror", (e: Error) => errs.push(e.message.slice(0, 200)));
await p.addInitScript(`window.__nomadCues = [];`);
await p.goto("http://localhost:3123");
await p.fill("input[name=email]", "teste@local.dev"); await p.fill("input[name=password]", "senha-de-teste-123");
await p.getByRole("button", { name: "Entrar", exact: true }).click(); await p.waitForSelector(".brand", { state: "attached", timeout: 20000 });
const go = (name: string) => p.evaluate((n: string) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === n || x.getAttribute("aria-label") === n); (b as HTMLButtonElement | undefined)?.click(); }, name);
const mem = () => p.evaluate(() => { (globalThis as any).gc?.(); return Math.round(((performance as any).memory?.usedJSHeapSize ?? 0) / 1048576); });
const crashed = () => p.evaluate(() => /couldn.t load/.test(document.body.innerText));
const canvases = () => p.evaluate(() => document.querySelectorAll("canvas").length);
const models = ["turbo", "v8", "watch", "gearbox", "turbofan"];
console.log(`memória JS no início: ${await mem()} MB`);
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  await go("Laboratório 3D"); await p.waitForSelector(".lab", { timeout: 20000 });
  const id = models[i % models.length]!;
  await p.selectOption("select[aria-label='Biblioteca 3D']", id).catch(() => {});
  await p.waitForFunction(`window.__nomadLab?.hasModel`, null, { timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(400);
  if (await crashed()) { console.log(`QUEBROU na volta ${i + 1}`); break; }
  await go(i % 2 ? "Conversa" : "Command Center"); await p.waitForTimeout(300);
  if (await crashed()) { console.log(`QUEBROU ao sair na volta ${i + 1}`); break; }
  if ((i + 1) % 5 === 0) console.log(`volta ${i + 1}: memória ${await mem()} MB, canvases ${await canvases()}, contextos perdidos/avisos: ${log.filter((l) => /lost|too many/i.test(l)).length}`);
}
console.log(`fim em ${((Date.now() - t0) / 1000).toFixed(0)} s: memória ${await mem()} MB; página de erro: ${await crashed()}`);
console.log("console (WebGL/erros):", [...new Set(log)].slice(0, 12).join("\n  "));
console.log("exceções:", errs.slice(0, 8).join(" | ") || "nenhuma");
await p.screenshot({ path: "/tmp/pt/stab/end.png" });
await b.close();
