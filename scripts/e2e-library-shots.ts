/**
 * Validação visual da biblioteca 3D no motor real do NOMAD (o mesmo do app): abre cada modelo no Laboratório 3D e
 * fotografa montado, explodido (ordem de desmontagem), carcaça transparente e mecanismo em movimento, no "Mac" e
 * no "iPhone". Mede triângulos, chamadas de desenho e quadros por segundo (WebGL por software aqui: sem GPU).
 *   E2E_MODELS=v8,turbo npx tsx scripts/e2e-library-shots.ts
 */
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const { chromium, devices } = createRequire("/opt/node-tools/node_modules/")("playwright");
const OUT = process.env.E2E_OUT ?? "/tmp/pt/lib"; mkdirSync(OUT, { recursive: true });
const MODELS = (process.env.E2E_MODELS ?? "v8").split(",");
const PHONE = process.env.E2E_PHONE !== "0";
const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function screen(opts: Record<string, unknown>) {
  const ctx = await b.newContext(opts);
  const p = await ctx.newPage();
  const errs: string[] = []; p.on("pageerror", (e: Error) => errs.push(e.message)); p.on("console", (m: any) => { if (m.type() === "error") errs.push(m.text()); });
  await p.addInitScript(`window.__nomadCues = [];`);
  await p.goto("http://localhost:3123");
  await p.fill("input[name=email]", "teste@local.dev"); await p.fill("input[name=password]", "senha-de-teste-123");
  await p.getByRole("button", { name: "Entrar", exact: true }).click(); await p.waitForSelector(".brand", { state: "attached", timeout: 20000 });
  await p.evaluate(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Laboratório 3D" || x.getAttribute("aria-label") === "Laboratório 3D"); (b as HTMLButtonElement | undefined)?.click(); });
  await p.waitForSelector(".lab", { timeout: 20000 });
  return { p, errs, ctx };
}
const stats = (p: any) => p.evaluate(`(() => { const e = window.__nomadLab; const r = e.renderer ?? e["renderer"]; return { parts: e.partList.length, quality: e.quality, mech: e.mechanismInfo }; })()`);
const fps = (p: any, ms = 2500) => p.evaluate(`new Promise((r) => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t < ${ms}) requestAnimationFrame(f); else r(+(n / (${ms} / 1000)).toFixed(1)); }; requestAnimationFrame(f); })`);

for (const [label, opts] of [["mac", { viewport: { width: 1440, height: 900 } }], ...(PHONE ? [["iphone", { ...devices["iPhone 13"], hasTouch: true }]] : [])] as [string, Record<string, unknown>][]) {
  const s = await screen(opts);
  for (const id of MODELS) {
    const t = Date.now();
    await s.p.selectOption("select[aria-label='Biblioteca 3D']", id);
    await s.p.waitForFunction(`window.__nomadLab?.hasModel && document.querySelector(".lab-title")?.textContent?.length > 3`, null, { timeout: 120000 });
    await wait(1200);
    const info: any = await stats(s.p);
    console.log(`[${label}] ${id}: aberto em ${Date.now() - t} ms, ${info.parts} peças, mecanismo: ${JSON.stringify(info.mech?.drivers ?? null)}`);
    await s.p.screenshot({ path: `${OUT}/${id}-${label}-1-montado.png` });
    await s.p.evaluate(`window.__nomadLab.explode(1, { delay: 0, dur: 2000 })`); await wait(2600);
    await s.p.screenshot({ path: `${OUT}/${id}-${label}-2-explodido.png` });
    await s.p.evaluate(`window.__nomadLab.explode(0, { delay: 0, dur: 1200 })`); await wait(1600);
    await s.p.evaluate(`window.__nomadLab.shell(0.12)`); await wait(800);
    if (info.mech) { await s.p.evaluate(`window.__nomadLab.mechanism(true)`); }
    await wait(900);
    await s.p.screenshot({ path: `${OUT}/${id}-${label}-3-transparente.png` });
    const f = await fps(s.p);
    console.log(`[${label}] ${id}: ${f} quadros/s com mecanismo e transparência (software), qualidade ${(await stats(s.p)).quality}`);
    await s.p.evaluate(`window.__nomadLab.mechanism(false); window.__nomadLab.shell(1)`);
  }
  console.log(`[${label}] erros na página: ${s.errs.length ? s.errs.slice(0, 5).join(" | ") : "nenhum"}`);
  await s.ctx.close();
}
await b.close();
