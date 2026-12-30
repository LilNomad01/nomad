/**
 * Falhas do visualizador 3D, provocadas de propósito no navegador real (Chromium, WebGL por software):
 *  1. versão nova publicada com a tela aberta (os arquivos de código antigos somem do servidor);
 *  2. o navegador recusa um contexto WebGL novo;
 *  3. a GPU tira o contexto e devolve (restaurado);
 *  4. a GPU tira o contexto e não devolve (reconstrução com o mesmo modelo e estado).
 * Em todos: a página não cai, a conversa continua e a cena volta.
 */
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const { chromium } = createRequire("/opt/node-tools/node_modules/")("playwright");
const OUT = "/tmp/pt/stab"; mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const fails: string[] = [];
const ok = (cond: boolean, label: string, detail = "") => { console.log(`${cond ? "OK " : "FALHOU"} ${label}${detail ? ` — ${detail}` : ""}`); if (!cond) fails.push(label); };

async function login(init?: string) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); const p = await ctx.newPage();
  const errs: string[] = []; p.on("pageerror", (e: Error) => errs.push(e.message.slice(0, 140)));
  await p.addInitScript(`window.__nomadCues = [];`); if (init) await p.addInitScript(init);
  await p.goto("http://localhost:3123");
  await p.fill("input[name=email]", "teste@local.dev"); await p.fill("input[name=password]", "senha-de-teste-123");
  await p.getByRole("button", { name: "Entrar", exact: true }).click(); await p.waitForSelector(".brand", { state: "attached", timeout: 20000 });
  return { p, ctx, errs };
}
const go = (p: any, name: string) => p.evaluate((n: string) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === n); (b as HTMLButtonElement | undefined)?.click(); }, name);
const crashed = (p: any) => p.evaluate(() => /couldn.t load/.test(document.body.innerText));
const openModel = async (p: any, id: string) => {
  await p.selectOption("select[aria-label='Biblioteca 3D']", id);
  await p.waitForFunction(`window.__nomadLab?.hasModel && document.querySelector(".lab-title")?.textContent?.includes(${JSON.stringify(id === "v8" ? "V8" : "")})`, null, { timeout: 60000 });
};
const state = (p: any) => p.evaluate(`(() => { const e = window.__nomadLab; if (!e?.hasModel) return null; const s = e.labScene(); return { parts: s.parts, visible: s.visible, explode: s.explode, opacity: Object.keys(s.opacity).length, selected: s.selected, title: document.querySelector(".lab-title")?.textContent }; })()`);

// 1 — published while open: the 3D code was already loaded in the background, so the lab opens without the server
{
  const { p, ctx, errs } = await login();
  await p.waitForTimeout(6000); // the app idles: the 3D code is fetched now
  let blocked = 0;
  await p.route("**/_next/static/chunks/**", (r: any) => { blocked++; return r.fulfill({ status: 404, body: "" }); });
  await go(p, "Laboratório 3D"); await p.waitForSelector(".lab", { timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(1500);
  ok(!(await crashed(p)) && (await p.locator(".lab").count()) > 0, "versão nova publicada com a tela aberta: o laboratório abre", `pedidos de código bloqueados: ${blocked}; exceções: ${errs.length}`);
  await ctx.close();
}
// 1b — without the background load (very slow network): the failure stays in the lab's place, the page stays
{
  const { p, ctx } = await login();
  await p.route("**/_next/static/chunks/**", (r: any) => r.fulfill({ status: 404, body: "" }));
  await go(p, "Laboratório 3D"); await p.waitForTimeout(4000);
  const txt = await p.evaluate(() => document.body.innerText);
  ok(!/couldn.t load/.test(txt) && /versão nova publicada/.test(txt) && (await p.locator(".brand").count()) > 0, "código que já não existe no servidor: aviso só no lugar do laboratório, o resto da página continua", txt.match(/Laboratório 3D: [^\n]+/)?.[0] ?? "");
  await p.screenshot({ path: `${OUT}/1b-versao-nova.png` });
  await ctx.close();
}
// 2 — the browser refuses a WebGL context: the lab says so in place, tries again by itself and works when the GPU is back
{
  const { p, ctx, errs } = await login(`window.__blockGL = true; const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, o) { if (window.__blockGL && /webgl/.test(t)) return null; return g.call(this, t, o); };`);
  await go(p, "Laboratório 3D"); await p.waitForTimeout(2500);
  const txt = await p.evaluate(() => document.querySelector(".lab-fault")?.textContent ?? "");
  ok(!(await crashed(p)) && /recusou/.test(txt), "WebGL recusado: aviso no lugar da cena, página de pé", txt.slice(0, 90));
  await p.screenshot({ path: `${OUT}/2-webgl-recusado.png` });
  await p.evaluate(() => { (window as any).__blockGL = false; });
  await p.waitForTimeout(500);
  if (await p.locator(".lab-fault button").count()) await p.click(".lab-fault button");
  await p.waitForFunction("window.__nomadLab && !document.querySelector('.lab-fault')", null, { timeout: 20000 }).catch(() => {});
  await openModel(p, "turbo");
  ok(!!(await state(p)), "depois que a GPU volta: a cena funciona (tentar de novo)", JSON.stringify(await state(p)));
  ok(!errs.length, "sem exceções na página", errs.join(" | "));
  await ctx.close();
}
// 3 and 4 — the GPU takes the context away
{
  const { p, ctx, errs } = await login();
  await go(p, "Laboratório 3D"); await p.waitForSelector(".lab");
  await openModel(p, "v8");
  await p.evaluate(`(() => { const e = window.__nomadLab; e.explode(0.6, { delay: 0, dur: 300, labels: false }); e.transparent("Bloco do motor", 0.3); e.hide("Cárter", true); e.select("Virabrequim"); })()`);
  await p.waitForTimeout(1500);
  const before = await state(p);
  // 3: lost and given back
  await p.evaluate(`(() => { const ext = document.querySelector(".lab-stage canvas").getContext("webgl2").getExtension("WEBGL_lose_context"); window.__ext = ext; ext.loseContext(); })()`);
  await p.waitForTimeout(400);
  const during = await p.evaluate(() => document.querySelector(".lab-fault")?.textContent ?? "");
  await p.evaluate(`window.__ext.restoreContext()`); await p.waitForTimeout(1500);
  const after3 = await state(p);
  const gpu3 = await p.evaluate(`window.__nomadLab.gpu`);
  ok(/Recuperando/.test(during) && JSON.stringify(after3) === JSON.stringify(before) && !(await p.locator(".lab-fault").count()), "contexto perdido e devolvido: mesma cena", `durante: "${during.slice(0, 50)}"; antes ${JSON.stringify(before)}; depois ${JSON.stringify(after3)}; GPU ${JSON.stringify(gpu3)}`);
  await p.screenshot({ path: `${OUT}/3-restaurado.png` });
  // 4: lost and not given back
  const old = await p.evaluate(`(() => { const c = document.querySelector(".lab-stage canvas"); window.__oldCanvas = c; c.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext(); return true; })()`);
  await p.waitForFunction(`document.querySelector(".lab-stage canvas") && document.querySelector(".lab-stage canvas") !== window.__oldCanvas && window.__nomadLab?.hasModel && !document.querySelector(".lab-fault")`, null, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(1200);
  const after4 = await state(p);
  ok(!!old && !!after4 && after4.parts === before.parts && after4.visible === before.visible && after4.explode === before.explode && after4.opacity === before.opacity && after4.selected === before.selected && after4.title === before.title,
    "contexto perdido e não devolvido: cena reconstruída com o mesmo modelo e estado", `depois ${JSON.stringify(after4)}`);
  await p.screenshot({ path: `${OUT}/4-reconstruido.png` });
  ok(!(await crashed(p)) && !errs.length, "página de pé e sem exceções", errs.join(" | "));
  await ctx.close();
}
console.log(fails.length ? `FALHAS: ${fails.join("; ")}` : "todas as falhas provocadas ficaram no lugar da cena e a cena voltou");
await b.close();
