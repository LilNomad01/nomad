/**
 * A goal of several steps in the REAL Chrome of scripts/cloud-computer-local.ts --keep, seen in the REAL panel beside the
 * conversation. The brain here is a rule (no model on this machine): it proves the loop, the panel and the controls,
 * not how smart the GPT is. Checks that the whole screen is visible on three window sizes.
 */
import { createRequire } from "node:module";
import { eq } from "drizzle-orm";
import { connect, requests } from "@nomad/database";
import { runCloudGoal, type LLM, type StructuredRequest } from "@nomad/core";
const { chromium } = createRequire("/opt/node-tools/node_modules/")("playwright");
const { db, close } = connect(); let bad = 0; const OUT = "/tmp/pt/cloud";
const ok = (c: boolean, l: string, d = "") => { console.log(`${c ? "OK " : "FALHOU"} ${l}${d ? ` — ${d}` : ""}`); if (!c) bad++; };
const A = (a: object) => ({ do: "wait", target: null, text: null, url: null, direction: null, submit: null, ...a });
class Rules implements LLM { async structured<T>(r: StructuredRequest<T>) { await new Promise((x) => setTimeout(x, 1200)); const s = r.input; const out = /Preço: R\$ 39/.test(s) ? { now: "Pronto", actions: [], done: true, success: true, answer: "O mais barato é o Fone com fio, R$ 39." }
  : /Fone com fio R\$ 39/.test(s) ? { now: "Abrindo o mais barato", actions: [A({ do: "click", target: "Fone com fio" })], done: false, success: false, answer: "" }
  : { now: "Procurando fones na loja", actions: [A({ do: "open", url: "http://127.0.0.1:3177/loja.html" }), A({ do: "type", target: "Buscar produto", text: "fone", submit: true })], done: false, success: false, answer: "" };
  return r.schema.parse(out); } }
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
async function open(w: number, h: number, mobile = false) {
  const p = await (await b.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile })).newPage(); p.on("pageerror", (e: Error) => ok(false, "erro na tela", e.message.slice(0, 200)));
  await p.goto("http://localhost:3123"); await p.fill("input[name=email]", "teste@local.dev"); await p.fill("input[name=password]", "senha-de-teste-123"); await p.getByRole("button", { name: "Entrar", exact: true }).click();
  await p.waitForSelector(".pc-panel iframe", { timeout: 30000 }).catch(() => {}); return p;
}
const whole = async (p: any, name: string) => { await p.waitForTimeout(2500); const f = p.frames().find((x: any) => x.url().includes("/computer-viewer/")); if (!f) return ok(false, `${name}: tela inteira`, "sem vídeo");
  const box = await (await f.$("#screen")).boundingBox(), v = p.viewportSize(), send = await p.locator("textarea[aria-label='Pedido para o NOMAD']:visible").boundingBox().catch(() => null);
  ok(!!box && box.x >= 0 && box.y >= 0 && box.x + box.width <= v.width + 1 && box.y + box.height <= v.height + 1 && Math.abs(box.width / box.height - 1.6) < 0.03, `${name}: a tela inteira cabe, sem corte`, `${Math.round(box.width)}×${Math.round(box.height)}`); ok(!!send && send.y + send.height <= v.height, `${name}: dá para continuar conversando`); };
const p = await open(1420, 840); ok(await p.locator(".pc-panel").isVisible(), "o painel abriu sozinho do lado");
const [q] = await db.insert(requests).values({ content: "acha o fone mais barato", status: "thinking", claimedBy: "nomad-core", claimedAt: new Date() }).returning();
const run = runCloudGoal(db, new Rules(), { goal: "Achar o fone mais barato da loja", requestId: q!.id });
const saw: string[] = []; const t = setInterval(async () => { const x = await p.locator(".pc-now").innerText().catch(() => ""); if (x && saw.at(-1) !== x) saw.push(x); }, 150);
await p.waitForTimeout(3000); ok(await p.locator(".pc-bar").getByText("Parar").isVisible(), "dá para parar enquanto trabalha"); await p.screenshot({ path: `${OUT}/painel-trabalhando.png` });
const r = await run; clearInterval(t); ok(r.ok && r.answer.includes("R$ 39"), "terminou sozinho com o resultado certo", `${r.steps} passos, ${r.ms} ms (1,2 s por passo são da regra)`); ok(saw.some((x) => /Procurando fones/.test(x)) && saw.some((x) => /Abrindo o mais barato/.test(x)), "o painel mostrou cada passo", saw.join(" › "));
await db.update(requests).set({ status: "answered" }).where(eq(requests.id, q!.id));
await whole(p, "Mac"); await p.screenshot({ path: `${OUT}/painel.png` });
await p.getByLabel("Fechar a visualização").click(); await p.waitForTimeout(500); ok(!(await p.locator(".pc-panel").count()), "fechar esconde o painel"); await p.locator(".pc-chip:visible").first().click(); await p.waitForSelector(".pc-panel iframe", { timeout: 10000 }).then(() => ok(true, "o atalho na conversa abre de novo"), () => ok(false, "o atalho na conversa abre de novo"));
const s = await open(1000, 700); await whole(s, "janela pequena"); const m = await open(390, 844, true); await whole(m, "iPhone"); await m.screenshot({ path: `${OUT}/painel-iphone.png` });
await b.close(); await close(); console.log(bad ? `${bad} falha(s)` : "tudo certo"); process.exit(bad ? 1 : 0);
