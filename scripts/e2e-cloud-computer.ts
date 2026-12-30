/**
 * The real NOMAD screen with the real cloud computer of scripts/cloud-computer-local.ts --keep: a typed order goes to
 * the same session the live view shows (checked by the colour of the page inside the video), on desktop and phone size,
 * and taking control reaches that same screen.
 */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
const { chromium } = createRequire("/opt/node-tools/node_modules/")("playwright");
const OUT = "/tmp/pt/cloud"; mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
let bad = 0; const ok = (c: boolean, l: string, d = "") => { console.log(`${c ? "OK " : "FALHOU"} ${l}${d ? ` — ${d}` : ""}`); if (!c) bad++; };
async function open(viewport: { width: number; height: number }, mobile = false) {
  const ctx = await b.newContext({ viewport, hasTouch: mobile, isMobile: mobile }); const p = await ctx.newPage();
  p.on("console", (m: any) => { if (m.type() === "error") console.log("   [tela]", m.text().slice(0, 200)); });
  await p.goto("http://localhost:3123");
  await p.fill("input[name=email]", "teste@local.dev"); await p.fill("input[name=password]", "senha-de-teste-123");
  await p.getByRole("button", { name: "Entrar", exact: true }).click(); await p.waitForSelector(".brand", { state: "attached", timeout: 30000 });
  await p.waitForTimeout(1500); // hydrated
  await p.locator("button:visible", { hasText: /^\s*Conversa\s*$/ }).last().click();
  await p.waitForSelector("textarea[aria-label='Pedido para o NOMAD']:visible", { timeout: 30000 }).catch(async (e: Error) => { await p.screenshot({ path: `${OUT}/preso.png` }); throw e; });
  return p;
}
/** the colour in the middle of the video inside the NOMAD */
const colour = async (p: any) => { const f = p.frames().find((x: any) => x.url().includes("/computer-viewer/")); if (!f) return "sem visualizador"; return f.evaluate(() => { const c = document.querySelector("#screen") as HTMLCanvasElement; const d = c.getContext("2d")!.getImageData(c.width / 2, c.height * 0.75, 1, 1).data; return `${d[0]},${d[1]},${d[2]}`; }).catch((e: Error) => e.message.slice(0, 80)); };
const near = (s: string, r: number[]) => { const v = s.split(",").map(Number); return v.length === 3 && v.every((x, i) => Math.abs(x - r[i]!) < 40); };
const until = async (p: any, r: number[], ms = 12000) => { const t = Date.now(); let c = ""; while (Date.now() - t < ms) { c = await colour(p); if (near(c, r)) return { ok: true, ms: Date.now() - t, c }; await p.waitForTimeout(40); } return { ok: false, ms, c }; };
async function order(p: any, text: string) { const box = p.locator("textarea[aria-label='Pedido para o NOMAD']:visible"); await box.fill(text); await box.press("Enter"); }

const p = await open({ width: 1280, height: 900 });
await p.waitForSelector(".pc-panel iframe", { timeout: 20000 }).then(() => ok(true, "a tela ao vivo abriu sozinha dentro do chat")).catch(() => ok(false, "a tela ao vivo abriu sozinha dentro do chat"));
await p.waitForTimeout(2500);
await order(p, "abre http://127.0.0.1:3177/b.html no computador na nuvem");
let r = await until(p, [0, 200, 83]); ok(r.ok, "pedido digitado → a mesma tela ficou verde no vídeo", `${r.ms} ms do Enter à imagem (${r.c})`);
await p.screenshot({ path: `${OUT}/desktop.png` });
ok(await p.waitForFunction(() => /Abri .*b\.html no computador na nuvem/.test(document.body.innerText), undefined, { timeout: 8000 }).then(() => true).catch(() => false), "a conversa confirma");
await order(p, "abre http://127.0.0.1:3177/c.html no computador na nuvem"); r = await until(p, [255, 45, 138]); ok(r.ok, "segundo pedido → rosa, na mesma sessão", `${r.ms} ms`);
await p.getByRole("button", { name: "Assumir o controle" }).click(); await p.waitForTimeout(3000);
const f = p.frames().find((x: any) => x.url().includes("/computer-viewer/")); const box = await (await f.$("#screen")).boundingBox();
await p.mouse.click(box.x + box.width / 2, box.y + box.height * 0.7); await p.waitForTimeout(600); await p.mouse.click(box.x + box.width / 2, box.y + box.height * 0.7);
r = await until(p, [41, 98, 255], 5000); ok(r.ok, "assumi o controle e o meu clique mudou a página (azul)", r.c);
const refused = await p.evaluate(async () => { const f = new FormData(); f.set("message", "abre http://127.0.0.1:3177/b.html no computador na nuvem"); return (await fetch("/api/chat", { method: "POST", body: f })).json(); });
ok(!refused.ok && /controle/.test(refused.result), "com você no controle, o agente é recusado", refused.result);
await p.screenshot({ path: `${OUT}/controle.png` });
await p.getByRole("button", { name: "Devolver ao agente" }).click(); await p.waitForTimeout(1500);
const m = await open({ width: 390, height: 844 }, true);
await m.waitForSelector(".pc-panel iframe", { timeout: 20000 }).catch(() => {});
await order(m, "abre http://127.0.0.1:3177/b.html no pc na nuvem do nomad"); r = await until(m, [0, 200, 83]); ok(r.ok, "tamanho de iPhone: mesmo computador, ao vivo no chat", `${r.ms} ms`);
await m.screenshot({ path: `${OUT}/iphone.png` });
r = await until(p, [0, 200, 83], 4000); ok(r.ok, "as duas telas mostram a mesma sessão");
writeFileSync(`${OUT}/ok`, String(bad)); await b.close(); console.log(bad ? `${bad} falha(s)` : "tudo certo"); process.exit(bad ? 1 : 0);
