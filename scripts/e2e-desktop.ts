/**
 * E2E do NOMAD Desktop sem o Mac: interface real (Next), MCP real e o executor real (com Peekaboo falso).
 * Só a camada Swift é emulada (um servidor local que guarda o segredo num arquivo e roda o executor como o app faz).
 * Uso: tsx scripts/e2e-desktop.ts  (com a interface em http://localhost:3123 e DATABASE_URL do banco dela)
 */
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";
import { agents, connect } from "@nomad/database";
import { DEFAULT_SCOPES, issueToken } from "@nomad/security";
import { createMcpApp, listen } from "../apps/mcp-server/src/server";

const { chromium } = createRequire("/opt/node-tools/node_modules/")("playwright");
const root = fileURLToPath(new URL("..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "nomad-e2e-desk-")), LOG = join(dir, "calls.log"), PROJ = join(dir, "projetos");
mkdirSync(join(PROJ, "site-cliente"), { recursive: true }); writeFileSync(LOG, "");
const wrap = (n: string) => { const p = join(dir, n); writeFileSync(p, `#!/bin/sh\nFAKE_AS=${n} exec node ${root}tests/fake-mac-tool.mjs "$@"\n`); chmodSync(p, 0o755); return p; };
const env = { ...process.env, FAKE_LOG: LOG, NOMAD_DESKTOP_STATE: join(dir, "state"), NOMAD_PEEKABOO: `${root}tests/fake-peekaboo.mjs`,
  NOMAD_BIN_OPEN: wrap("open"), NOMAD_BIN_OSASCRIPT: wrap("osascript"), NOMAD_BIN_SHORTCUTS: wrap("shortcuts"), NOMAD_BIN_SIPS: wrap("sips"), NOMAD_BIN_SWVERS: wrap("sw_vers") };

// ---- the Swift layer, emulated: same messages, same answers ----
const KEY = join(dir, "keychain"), DEF = { deviceId: null as string | null, paused: false };
const execute = (input: unknown) => new Promise<any>((ok) => {
  const p = spawn("node", [`${root}apps/desktop/executor.mjs`], { env });
  let out = ""; p.stdout.on("data", (d) => (out += d)); p.on("close", () => { try { ok(JSON.parse(out)); } catch { ok({ error: "sem resposta" }); } });
  p.stdin.end(JSON.stringify(input));
});
const nativeLog: string[] = [];
const native = createServer(async (req, res) => {
  res.setHeader("access-control-allow-origin", "*"); res.setHeader("access-control-allow-headers", "content-type");
  if (req.method === "OPTIONS") return res.end();
  let b = ""; for await (const ch of req) b += ch;
  const m = JSON.parse(b); nativeLog.push(m.type);
  const secret = existsSync(KEY) ? readFileSync(KEY, "utf8") : null;
  let out: any;
  switch (m.type) {
    case "status": out = { paired: !!secret && !!DEF.deviceId, device_id: DEF.deviceId, paused: DEF.paused, ready: true, ...(m.info ? { info: (await execute({ mode: "info" })).info } : {}) }; break;
    case "pair": { const s = randomBytes(32).toString("base64"); writeFileSync(KEY, s); out = { secret: s, name: "MacBook (emulado)" }; break; } // the owner clicked "Permitir"
    case "paired": DEF.deviceId = m.device_id; DEF.paused = false; out = { ok: true }; break;
    case "unpair": DEF.deviceId = null; out = { ok: true }; break;
    case "run": out = await execute({ mode: "run", secret, payload: m.payload, sig: m.sig, paused: DEF.paused, projectRoots: [PROJ] }); break;
    case "stop": DEF.paused = true; out = { ok: true }; break;
    case "resume": DEF.paused = false; out = { ok: true }; break;
  }
  res.setHeader("content-type", "application/json"); res.end(JSON.stringify(out));
});
await new Promise<void>((r) => native.listen(18765, "127.0.0.1", r));

// ---- the brain: a coordinator identity on the real MCP, same database as the interface ----
const c = connect(process.env.DATABASE_URL!);
let [g] = await c.db.select().from(agents).where(eq(agents.slug, "gpt-e2e"));
g ??= (await c.db.insert(agents).values({ slug: "gpt-e2e", name: "GPT (teste E2E)", provider: "teste", mode: "mcp_pull", capabilities: ["analysis"], scopes: [...DEFAULT_SCOPES, "brain:coordinate"] }).returning())[0]!;
const mcpApp = createMcpApp({ db: c.db, publicUrl: "http://127.0.0.1:18766", ratePerMinute: 1000 });
const mcpServer = await listen(mcpApp, 18766);
const gpt = new Client({ name: "e2e", version: "1" });
await gpt.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:18766/mcp"), { requestInit: { headers: { authorization: `Bearer ${await issueToken(c.db, g.id)}` } } }));
const call = async (name: string, args: Record<string, unknown> = {}) => { const r: any = await gpt.callTool({ name, arguments: args }); return JSON.parse(r.content[0].text); };
const calls = () => readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));

// ---- the page, in a browser, with window.webkit.messageHandlers.nomadDesktop like inside the app ----
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
// a string, not a function: the test runner's transpiler would add helpers that do not exist in the page
await ctx.addInitScript(`window.webkit = { messageHandlers: { nomadDesktop: { postMessage: (m) => {
  fetch("http://127.0.0.1:18765/", { method: "POST", body: JSON.stringify(m) }).then((r) => r.json())
    .then((v) => window.__nomadDesktopReply?.([m.id, v, null]), (e) => window.__nomadDesktopReply?.([m.id, null, String(e)]));
} } } };`);
const p = await ctx.newPage();
const errs: string[] = []; p.on("pageerror", (e: Error) => errs.push(e.message));
const t0 = Date.now(), lap = (s: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)} s] ${s}`);
await p.goto("http://localhost:3123");
await p.fill("input[name=email]", "teste@local.dev"); await p.fill("input[name=password]", "senha-de-teste-123");
await p.getByRole("button", { name: "Entrar", exact: true }).click(); await p.waitForSelector("nav", { timeout: 15000 });
await p.locator("nav .nav", { hasText: "Ajustes" }).first().click();
await p.getByRole("heading", { name: "Mac (NOMAD Desktop)" }).waitFor();
const pairBtn = p.getByRole("button", { name: "Parear este Mac" });
await p.getByRole("button", { name: /Parear este Mac|Desparear/ }).first().waitFor({ timeout: 15000 }).catch(async (e: Error) => {
  const txt = await p.locator("body").innerText(); console.log("PAINEL:", txt.slice(txt.indexOf("Mac (NOMAD Desktop)"), txt.indexOf("Mac (NOMAD Desktop)") + 600), "ERROS:", errs, nativeLog); throw e; });
// the emulated app starts empty (new Keychain): an old pairing from an earlier run is removed first, as the owner would
if (!(await pairBtn.count())) { await p.locator("#mac").getByRole("button", { name: "Desparear" }).click(); await pairBtn.waitFor({ timeout: 15000 }); lap("pareamento antigo removido"); }
await pairBtn.click(); await p.getByText(/Pareado: MacBook/).waitFor({ timeout: 20000 }); lap("pareado pelo painel");
await p.locator("#mac").getByText("Conectado", { exact: true }).waitFor({ timeout: 20000 });
lap(`painel: ${await p.locator("#mac dl").innerText().then((t: string) => t.replace(/\n/g, " | "))}`);

let t = Date.now();
const r1 = await call("desktop_action", { action: "app_open", app: "Safari" });
lap(`GPT desktop_action app_open → ${JSON.stringify(r1)} em ${Date.now() - t} ms; chamada real: ${JSON.stringify(calls().at(-1))}`);
t = Date.now();
const r2 = await call("desktop_action", { action: "project_open", project: "site-cliente", editor: "Cursor" });
lap(`GPT project_open → ${r2.result} em ${Date.now() - t} ms; chamada: ${JSON.stringify(calls().at(-1)?.args)}`);

// interface: off by default → owner turns it on in the panel → asks approval → owner approves in Aprovações → runs by itself
const uiRow = p.locator("#mac li", { hasText: "Mexer na interface" });
await uiRow.getByRole("button", { name: "Desligado" }).click(); await uiRow.getByRole("button", { name: "Ligado" }).waitFor();
const q = await call("desktop_action", { action: "ui_click", app: "Mail", target: "Enviar" });
lap(`GPT ui_click → ${q.status} código ${q.code}`);
await p.locator("nav .nav", { hasText: "Aprovações" }).first().click();
const card = p.locator("article, .item, div", { hasText: "No Mac: Clicar em “Enviar” no Mail" }).filter({ has: p.getByRole("button", { name: "Aprovar" }) }).last();
await card.getByRole("button", { name: "Aprovar" }).click();
t = Date.now();
let st: any;
for (let i = 0; i < 40; i++) { st = await call("desktop_status", { command_id: q.command_id }); if (st.status === "done" || st.status === "failed") break; await new Promise((r) => setTimeout(r, 500)); }
lap(`depois de aprovar no painel: ${st.status} "${st.result}" em ${Date.now() - t} ms; chamada: ${JSON.stringify(calls().at(-1)?.args)}`);

// stop button
await p.locator("nav .nav", { hasText: "Ajustes" }).first().click();
await p.locator("#mac").getByRole("button", { name: "Parar agora" }).click();
await p.getByText("Parado por você", { exact: true }).waitFor({ timeout: 10000 });
const r3 = await call("desktop_action", { action: "app_open", app: "Notes" });
lap(`depois de Parar agora: ${JSON.stringify(r3)}; app emulado parado: ${DEF.paused}`);
await p.locator("#mac").screenshot({ path: "/tmp/pt/desk/painel-mac.png" });
await p.getByRole("button", { name: "Retomar controle" }).click(); await p.getByText("Conectado", { exact: true }).waitFor();
lap(`retomado; mensagens ao app: ${[...new Set(nativeLog)].join(", ")}; erros na página: ${errs.length ? errs.join(" / ") : "nenhum"}`);

await b.close(); await gpt.close(); await mcpApp.close(); mcpServer.close(); native.close(); await c.close();
