/**
 * NOMAD Desktop, everything except the Swift window: the brain (GPT) on the real MCP server and database, the server's
 * signing and checks, and the real executor (apps/desktop/executor.mjs) with a fake Peekaboo and fake macOS tools that
 * record every call. What the page in the Mac app does (collect, hand over, post back) is the macRound loop below.
 * The real Peekaboo, the Keychain and the macOS permissions are tested on the owner's Mac.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { desktopCommands, desktopDevices, requests } from "@nomad/database";
import { decideApproval, finishDesktop, getDesktopCommand, pairDesktop, pauseDesktop, setDesktopPermission, setGrant, signDesktop, takeDesktop, loadGrants } from "@nomad/orchestrator";
import { DEFAULT_SCOPES } from "@nomad/security";
import { createMcpApp, listen } from "../apps/mcp-server/src/server";
import { freshDb, makeAgent } from "./helpers";

const dir = mkdtempSync(join(tmpdir(), "nomad-desktop-"));
const LOG = join(dir, "calls.log"), PROJECTS = join(dir, "projetos");
const here = (f: string) => fileURLToPath(new URL(f, import.meta.url));
function wrapper(name: string) {
  const p = join(dir, name);
  writeFileSync(p, `#!/bin/sh\nFAKE_AS=${name} exec node ${here("./fake-mac-tool.mjs")} "$@"\n`); chmodSync(p, 0o755);
  return p;
}
Object.assign(process.env, {
  FAKE_LOG: LOG, NOMAD_DESKTOP_STATE: join(dir, "state"), NOMAD_PEEKABOO: here("./fake-peekaboo.mjs"),
  NOMAD_BIN_OPEN: wrapper("open"), NOMAD_BIN_OSASCRIPT: wrapper("osascript"), NOMAD_BIN_SHORTCUTS: wrapper("shortcuts"), NOMAD_BIN_SIPS: wrapper("sips"), NOMAD_BIN_SWVERS: wrapper("sw_vers"),
});
mkdirSync(join(PROJECTS, "site-cliente"), { recursive: true });
mkdirSync(join(PROJECTS, "friday-app"), { recursive: true });

let c: Awaited<ReturnType<typeof freshDb>>, app: ReturnType<typeof createMcpApp>, server: Awaited<ReturnType<typeof listen>>, base: string;
let gpt: Client, muse: Client, ex: any;
let device = "", secret = "";
const clients: Client[] = [];
async function client(token: string) {
  const cl = new Client({ name: "teste", version: "1" });
  await cl.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  clients.push(cl); return cl;
}
async function call(cl: Client, name: string, args: Record<string, unknown> = {}) {
  const r: any = await cl.callTool({ name, arguments: args });
  const data = JSON.parse(r.content[0].text);
  if (r.isError) throw Object.assign(new Error(data.message), data);
  return data;
}
const calls = () => { try { return readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const lastCall = (bin: string) => calls().filter((x) => x.bin === bin).at(-1)?.args;

/** What the page in the Mac app does each round: collect signed commands, hand them to the app, post the signed answer. */
async function macRound() {
  const got = await takeDesktop(c.db, device);
  for (const cmd of got.commands) {
    const out = await ex.handle({ mode: "run", secret, payload: cmd.payload, sig: cmd.sig, paused: false, projectRoots: [PROJECTS] });
    await finishDesktop(c.db, device, out.body, out.sig);
  }
  return got.commands.length;
}
function macOpen() {
  let on = true;
  void (async () => { while (on) { await macRound().catch(() => {}); await new Promise((r) => setTimeout(r, 150)); } })();
  return () => { on = false; };
}

beforeAll(async () => {
  ex = await import(pathToFileURL(here("../apps/desktop/executor.mjs")).href);
  c = await freshDb();
  const port = 19000 + Math.floor(Math.random() * 900);
  base = `http://127.0.0.1:${port}`;
  app = createMcpApp({ db: c.db, publicUrl: base, ratePerMinute: 1000 });
  server = await listen(app, port);
  const g = await makeAgent(c.db, "chatgpt", { capabilities: ["analysis"], scopes: [...DEFAULT_SCOPES, "brain:coordinate", "tasks:create"] });
  const m = await makeAgent(c.db, "meta-muse", { capabilities: ["social-media"], scopes: [...DEFAULT_SCOPES, "requests:create"] });
  gpt = await client(g.token); muse = await client(m.token);
});
afterAll(async () => { for (const x of clients) await x.close(); await app.close(); server.close(); await c.close(); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => writeFileSync(LOG, ""));

describe("NOMAD Desktop: o GPT comanda o Mac pelo app NOMAD", () => {
  it("sem Mac pareado: o GPT fica sabendo e nada é enfileirado", async () => {
    expect(await call(gpt, "desktop_status")).toMatchObject({ paired: false });
    expect(await call(gpt, "desktop_action", { action: "app_open", app: "Safari" })).toMatchObject({ ok: false, status: "not_paired" });
    expect(await c.db.select().from(desktopCommands)).toHaveLength(0);
  });

  it("pareado mas com o app fechado: diz a verdade e não manda nada", async () => {
    secret = randomBytes(32).toString("base64");
    device = (await pairDesktop(c.db, { secret, name: "MacBook do Gullo", info: {} })).id;
    await c.db.update(desktopDevices).set({ lastSeenAt: new Date(Date.now() - 5 * 60_000) }).where(eq(desktopDevices.id, device));
    expect(await call(gpt, "desktop_action", { action: "app_open", app: "Safari" })).toMatchObject({ ok: false, status: "offline" });
    expect(await c.db.select().from(desktopCommands)).toHaveLength(0);
    await takeDesktop(c.db, device); // the page beats again
    expect(await call(gpt, "desktop_status")).toMatchObject({ paired: true, online: true, paused: false });
  });

  it("apps, janelas, volume e projetos: comando assinado, executado uma vez, resultado real", async () => {
    const stop = macOpen();
    try {
      expect(await call(gpt, "desktop_action", { action: "app_open", app: "Safari" })).toMatchObject({ ok: true, status: "done", result: "Safari aberto (confirmado: em execução)." });
      expect(lastCall("open")).toEqual(["-a", "Safari"]);
      expect(await call(gpt, "desktop_action", { action: "app_switch", app: "Safari" })).toMatchObject({ ok: true, result: "Safari na frente." });
      expect(lastCall("peekaboo")).toEqual(["app", "switch", "--to", "Safari", "--foreground"]);
      expect(await call(gpt, "desktop_action", { action: "window_move", app: "Safari", x: 0, y: 0, width: 1280, height: 800 })).toMatchObject({ ok: true });
      expect(lastCall("peekaboo")).toEqual(["window", "set-bounds", "--app", "Safari", "--x", "0", "--y", "0", "--width", "1280", "--height", "800"]);
      // the answer is the level macOS has after the change, read back
      expect(await call(gpt, "desktop_action", { action: "volume_set", level: 30 })).toMatchObject({ ok: true, result: "Volume agora em 30%." });
      expect(calls().filter((x) => x.bin === "osascript").map((x) => x.args)).toContainEqual(["-e", "set volume output volume 30"]);
      expect(await call(gpt, "desktop_action", { action: "volume_set", change: 10 })).toMatchObject({ ok: true, result: "Volume agora em 40%." });
      expect(await call(gpt, "desktop_action", { action: "volume_set", change: -25 })).toMatchObject({ ok: true, result: "Volume agora em 15%." });
      expect(await call(gpt, "desktop_action", { action: "volume_set", mute: true })).toMatchObject({ ok: true, result: "Volume agora em 15% (no mudo)." });
      await call(gpt, "desktop_action", { action: "volume_set", mute: false });
      // an app that is not installed: macOS's reason, never "done"
      expect(await call(gpt, "desktop_action", { action: "app_open", app: "NaoInstalado" })).toMatchObject({ ok: false, status: "failed", result: expect.stringContaining("não está instalado") });
      // opened but macOS does not show it running: not claimed as done
      expect(await call(gpt, "desktop_action", { action: "app_open", app: "NaoAbre" })).toMatchObject({ ok: false, status: "failed", result: expect.stringContaining("não mostra o app aberto") });
      const list = await call(gpt, "desktop_action", { action: "app_list" });
      expect(JSON.parse(list.data).apps[0].name).toBe("Safari");
      // a missing app fails with Peekaboo's own reason, never "done"
      expect(await call(gpt, "desktop_action", { action: "app_switch", app: "Inexistente" })).toMatchObject({ ok: false, status: "failed", result: expect.stringContaining("APP_NOT_FOUND") });
      // projects: only a folder inside the allowed roots, never FRIDAY
      expect(await call(gpt, "desktop_action", { action: "project_open", project: "site-cliente" })).toMatchObject({ ok: true, result: "Projeto “site-cliente” aberto no Visual Studio Code." });
      expect(lastCall("open")).toEqual(["-a", "Visual Studio Code", join(PROJECTS, "site-cliente")]);
      expect(await call(gpt, "desktop_action", { action: "project_open", project: "friday-app" })).toMatchObject({ ok: false, result: expect.stringContaining("Não há a pasta") });
      expect(await call(gpt, "desktop_action", { action: "focus_mode", shortcut: "NOMAD Foco" })).toMatchObject({ ok: true });
      expect(lastCall("shortcuts")).toEqual(["run", "NOMAD Foco"]);
    } finally { stop(); }
  });

  it("música por voz: script fixo no osascript (player e verbo de listas curtas), resultado real", async () => {
    const stop = macOpen();
    try {
      expect(await call(gpt, "desktop_action", { action: "media", media: "play" })).toMatchObject({ ok: true, status: "done", result: "Spotify: tocando." });
      expect(lastCall("osascript")).toEqual(["-e", 'tell application "Spotify" to play']);
      expect(await call(gpt, "desktop_action", { action: "media", player: "Music", media: "next" })).toMatchObject({ ok: true, result: "Música: próxima faixa." });
      expect(lastCall("osascript")).toEqual(["-e", 'tell application "Music" to next track']);
      // nothing outside the lists reaches the Mac
      await expect(call(gpt, "desktop_action", { action: "media", player: "Terminal", media: "play" })).rejects.toThrow();
    } finally { stop(); }
  });

  it("o que não é permitido nem chega ao Mac", async () => {
    await expect(call(gpt, "desktop_action", { action: "project_open", project: "../etc" })).rejects.toMatchObject({ error: "invalid" });
    await expect(call(gpt, "desktop_action", { action: "ui_press", app: "Safari", keys: "cmd+q" })).rejects.toMatchObject({ error: "invalid" });
    await expect(call(gpt, "desktop_action", { action: "focus_mode", shortcut: "Apagar tudo" })).rejects.toMatchObject({ error: "invalid" });
    // ui and capture start off
    expect(await call(gpt, "desktop_action", { action: "ui_click", app: "Mail", target: "Enviar" })).toMatchObject({ ok: false, status: "forbidden" });
    expect(await call(gpt, "desktop_action", { action: "screen_capture" })).toMatchObject({ ok: false, status: "forbidden" });
    // the Muse never drives the Mac
    await expect(call(muse, "desktop_action", { action: "app_open", app: "Safari" })).rejects.toBeTruthy();
    expect(calls()).toHaveLength(0);
  });

  it("clicar pede aprovação: nada roda antes; aprovado, roda sozinho e o GPT só lê o resultado", async () => {
    await setDesktopPermission(c.db, "ui", true);
    const [req] = await c.db.insert(requests).values({ content: "clica em enviar no Mail", origin: "user", createdBy: "owner" }).returning();
    const q = await call(gpt, "desktop_action", { action: "ui_click", app: "Mail", target: "Enviar", request_id: req!.id });
    expect(q).toMatchObject({ ok: true, status: "approval", code: expect.stringMatching(/^[0-9A-F]{4}$/) });
    expect(await macRound()).toBe(0); // the Mac gets nothing while the owner has not decided
    await decideApproval(c.db, q.approval_id, true, "user:app");
    const resumed = (await c.db.select().from(requests).where(eq(requests.origin, "approval"))).at(-1)!;
    expect(resumed.content).toContain("NÃO chame desktop_action de novo");
    expect(resumed.content).toContain(q.command_id);
    expect(await macRound()).toBe(1);
    expect(await call(gpt, "desktop_status", { command_id: q.command_id })).toMatchObject({ ok: true, status: "done", result: "Cliquei em “Enviar”." });
    expect(lastCall("peekaboo")).toEqual(["click", "Enviar", "--app", "Mail", "--foreground"]);
    // refused: dropped, never runs
    const no = await call(gpt, "desktop_action", { action: "ui_type", app: "Mail", text: "oi" });
    await decideApproval(c.db, no.approval_id, false, "user:app");
    expect(await macRound()).toBe(0);
    expect((await getDesktopCommand(c.db, no.command_id))!.status).toBe("cancelled");
  });

  it("ver a tela: com a liberação curta do dono, a captura vira um arquivo que o GPT consegue ver", async () => {
    await setDesktopPermission(c.db, "capture", true);
    await setGrant(c.db, "desktop.capture", true);
    const until = new Date((await loadGrants(c.db))["desktop.capture"]!.until).getTime();
    expect(until - Date.now()).toBeLessThanOrEqual(10 * 60_000); // 10 minutes, never 30 days
    const stop = macOpen();
    try {
      const shot = await call(gpt, "desktop_action", { action: "screen_capture" });
      expect(shot).toMatchObject({ ok: true, status: "done", file_id: expect.any(String) });
      expect(lastCall("peekaboo")!.slice(0, 6)).toEqual(["see", "--mode", "screen", "--screen-index", "0", "--no-elements"]);
      const img: any = await gpt.callTool({ name: "view_image", arguments: { file_id: shot.file_id } });
      expect(img.content.some((x: any) => x.type === "image")).toBe(true);
      const ui = await call(gpt, "desktop_action", { action: "ui_elements", app: "Mail" });
      expect(JSON.parse(ui.data).elements[0].label).toBe("Enviar");
    } finally { stop(); }
  });

  it("assinatura, repetição e validade: o Mac recusa o que o servidor não assinou, e o servidor recusa o que o Mac não assinou", async () => {
    const key = Buffer.from(secret, "base64");
    const payload = JSON.stringify({ id: "11111111-1111-4111-8111-111111111111", device_id: device, action: "app_open", args: { app: "Terminal" }, expires_at: new Date(Date.now() + 60_000).toISOString() });
    expect(await ex.handle({ mode: "run", secret, payload, sig: signDesktop(randomBytes(32), payload), paused: false })).toMatchObject({ error: expect.stringContaining("assinatura") });
    expect(await ex.handle({ mode: "run", secret, payload: payload.replace("Terminal", "Finder"), sig: signDesktop(key, payload), paused: false })).toMatchObject({ error: expect.stringContaining("assinatura") });
    const first = await ex.handle({ mode: "run", secret, payload, sig: signDesktop(key, payload), paused: false });
    expect(JSON.parse(first.body).ok).toBe(true);
    const again = await ex.handle({ mode: "run", secret, payload, sig: signDesktop(key, payload), paused: false });
    expect(JSON.parse(again.body)).toMatchObject({ ok: false, text: expect.stringContaining("repetido") });
    const old = JSON.stringify({ id: "22222222-2222-4222-8222-222222222222", device_id: device, action: "app_open", args: { app: "Terminal" }, expires_at: new Date(Date.now() - 1000).toISOString() });
    expect(JSON.parse((await ex.handle({ mode: "run", secret, payload: old, sig: signDesktop(key, old), paused: false })).body)).toMatchObject({ ok: false, text: expect.stringContaining("expirado") });
    expect(calls().filter((x) => x.bin === "open")).toHaveLength(1); // only the one valid command ran
    // a forged answer is refused by the server
    const body = JSON.stringify({ id: "11111111-1111-4111-8111-111111111111", device_id: device, ok: true, text: "feito" });
    await expect(finishDesktop(c.db, device, body, signDesktop(randomBytes(32), body))).rejects.toThrow(/assinatura/);
  });

  it("parar agora: cancela o que espera, nada novo entra, e o próprio Mac recusa enquanto estiver parado", async () => {
    await setGrant(c.db, "desktop.capture", false);
    const waiting = await call(gpt, "desktop_action", { action: "screen_capture" }); // asks again: waits for the owner
    expect(waiting.status).toBe("approval");
    expect(await pauseDesktop(c.db, true, "owner:painel")).toMatchObject({ paused: true, cancelled: 1 });
    expect((await getDesktopCommand(c.db, waiting.command_id))!.status).toBe("cancelled");
    expect(await call(gpt, "desktop_action", { action: "app_open", app: "Safari" })).toMatchObject({ ok: false, status: "paused" });
    const key = Buffer.from(secret, "base64");
    const p = JSON.stringify({ id: "33333333-3333-4333-8333-333333333333", device_id: device, action: "app_open", args: { app: "Safari" }, expires_at: new Date(Date.now() + 60_000).toISOString() });
    expect(JSON.parse((await ex.handle({ mode: "run", secret, payload: p, sig: signDesktop(key, p), paused: true })).body)).toMatchObject({ ok: false, text: expect.stringContaining("parado") });
    expect(calls()).toHaveLength(0);
    await pauseDesktop(c.db, false, "owner:painel");
  });

  it("um comando não pego em 2 minutos expira e nunca roda depois", async () => {
    await takeDesktop(c.db, device);
    const q = await call(gpt, "desktop_action", { action: "volume_get" }); // nobody collects: waits 12 s, then pending
    expect(q.status).toBe("pending");
    await c.db.update(desktopCommands).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(desktopCommands.id, q.command_id));
    expect(await macRound()).toBe(0);
    expect(await call(gpt, "desktop_status", { command_id: q.command_id })).toMatchObject({ status: "expired" });
  }, 30_000);

  it("informações reais do Mac para o painel", async () => {
    const out = await ex.handle({ mode: "info" });
    expect(out.info).toMatchObject({ executor: ex.EXECUTOR_VERSION, macos: "15.4", peekaboo: { version: "Peekaboo 4.9.12" }, permissions: { accessibility: true, screenRecording: true } });
  });

  it("Peekaboo fora do PATH do Dock (outro Homebrew, npm, ~/.local/bin): achado pelo PATH do shell de login que o app passa", async () => {
    const homeDir = join(dir, "casa"), brew = join(homeDir, "outro-brew", "bin");
    mkdirSync(brew, { recursive: true });
    writeFileSync(join(brew, "peekaboo"), "#!/bin/sh\n"); chmodSync(join(brew, "peekaboo"), 0o755);
    expect(ex.peekabooPath({ PATH: "/usr/bin:/bin" }, homeDir)).toBeNull(); // what the old code saw: "não instalado"
    expect(ex.peekabooPath({ PATH: "/usr/bin:/bin", NOMAD_PATH: `/x:${brew}` }, homeDir)).toBe(join(brew, "peekaboo"));
    mkdirSync(join(homeDir, ".homebrew", "bin"), { recursive: true });
    writeFileSync(join(homeDir, ".homebrew", "bin", "peekaboo"), "");
    expect(ex.peekabooCandidates({}, homeDir)).toContain(join(homeDir, ".homebrew", "bin", "peekaboo"));
  });

  it("os quatro estados, cada um da sua fonte: conectado, executor, permissões e execução validada", async () => {
    await takeDesktop(c.db, device);
    let s = await call(gpt, "desktop_status");
    expect(s.checks.connected).toMatch(/^ok/);
    // the app reported the executor and what macOS says about its permissions
    await c.db.update(desktopDevices).set({ info: { executor: ex.EXECUTOR_VERSION, node: "22.12.0", macos: "15.4", peekaboo: { path: "/opt/homebrew/bin/peekaboo", version: "Peekaboo 4.9.12" },
      native: { accessibility: false, screen_recording: false } } }).where(eq(desktopDevices.id, device));
    s = await call(gpt, "desktop_status");
    expect(s.checks.executor).toMatch(/^ok: versão/);
    expect(s.checks.permissions).toMatch(/^falta: Acessibilidade não/);
    await c.db.update(desktopDevices).set({ info: { executor: "2026.12.01", node: "22.12.0", native: { accessibility: true, screen_recording: false } } }).where(eq(desktopDevices.id, device));
    s = await call(gpt, "desktop_status");
    expect(s.checks.executor).toMatch(/^falta: versão 2026.12.01, desatualizada/);
    expect(s.checks.permissions).toMatch(/^ok: Acessibilidade sim/);
    // validated only by a real physical command answered by the Mac
    expect(s.checks.validated).toMatch(/^ok: (ui_click|app_open|volume_set|media): /);
  });

  it("interromper: a ação em andamento e a fila são canceladas, o Mac é avisado e o controle continua ligado", async () => {
    await takeDesktop(c.db, device);
    const tools = (await gpt.listTools()).tools.map((t) => t.name);
    expect(tools).toEqual(expect.arrayContaining(["desktop_action", "desktop_status", "desktop_stop"])); // what the GPT's connector must list
    const q = await call(gpt, "desktop_action", { action: "volume_get" }); // nobody collects: stays pending
    const got = await takeDesktop(c.db, device); // the Mac took it: it is running there
    expect(got.commands).toHaveLength(1);
    expect(await call(gpt, "desktop_stop")).toMatchObject({ interrupted: 1, running: 1 });
    expect((await getDesktopCommand(c.db, q.command_id))!.status).toBe("cancelled");
    // the page's next look carries the id of what to kill; nothing else is killed
    expect((await takeDesktop(c.db, device, true)).interrupt).toEqual([q.command_id]);
    // control stays on: a new order runs
    const stop = macOpen();
    try { expect(await call(gpt, "desktop_action", { action: "app_open", app: "Calculator" })).toMatchObject({ ok: true, result: "Calculator aberto (confirmado: em execução)." }); }
    finally { stop(); }
    // the Mac's late answer for the killed command does not turn it into "done"
    const late = JSON.parse(got.commands[0]!.payload);
    const body = JSON.stringify({ id: late.id, device_id: device, ok: true, text: "Volume: 40" });
    expect(await finishDesktop(c.db, device, body, signDesktop(Buffer.from(secret, "base64"), body))).toBeNull();
    expect((await getDesktopCommand(c.db, q.command_id))!.status).toBe("cancelled");
  }, 30_000);
});

describe("NOMAD Pilot: operar dentro dos apps, com sessão aprovada uma vez", () => {
  const UI = `${LOG}.ui.json`;
  const approveLast = async (q: any) => { expect(q.status).toBe("approval"); await decideApproval(c.db, q.approval_id, true, "user:app"); };
  const result = async (id: string) => call(gpt, "desktop_status", { command_id: id });

  it("trava de segurança do Mac: senha nunca, Enter no chat e botão Enviar pedem o dono, pesquisa não", async () => {
    const p = await import(pathToFileURL(here("../apps/desktop/desktop-pilot.mjs")).href);
    const chat = { role: "textarea", ax_role: "AXTextArea", label: "Mensagem @Jr" };
    expect(p.gate({ do: "type", text: "x" }, { role: "textfield", ax_role: "AXSecureTextField", label: "Senha" }, "Discord").verdict).toBe("deny");
    expect(p.gate({ do: "press", keys: "return" }, chat, "Discord", chat).verdict).toBe("confirm");
    expect(p.gate({ do: "press", keys: "return" }, null, "Safari", { role: "textfield", label: "Endereço e pesquisa" }).verdict).toBe("allow");
    expect(p.gate({ do: "click" }, { role: "button", label: "Enviar" }, "Discord").verdict).toBe("confirm");
    expect(p.gate({ do: "type", text: "oi\nmundo" }, chat, "Discord").verdict).toBe("confirm");
    expect(p.gate({ do: "click" }, { role: "button", label: "7" }, "Calculator").verdict).toBe("allow");
    expect(p.gate({ do: "type", text: "ls" }, null, "Terminal").verdict).toBe("deny");
  });

  it("Calculadora 10 × 5: uma aprovação da sessão, cada passo conferido na tela, resultado 50 lido do app", async () => {
    rmSync(UI, { force: true });
    await takeDesktop(c.db, device);
    const steps = [{ do: "open" }, { do: "click", target: "1" }, { do: "click", target: "0" }, { do: "click", target: "Multiplicar" }, { do: "click", target: "5" }, { do: "click", target: "Igual" }, { do: "read", expect: "50" }];
    const q = await call(gpt, "desktop_pilot", { app: "Calculator", goal: "calcular 10 × 5", steps });
    expect(q.summary).toContain("NOMAD Pilot no Calculator por 15 min");
    expect(await macRound()).toBe(0); // nothing before the owner says yes
    await approveLast(q);
    expect(await macRound()).toBe(1);
    const r = await result(q.command_id);
    expect(r).toMatchObject({ ok: true, status: "done", session_id: q.session_id });
    expect(r.pilot.steps).toHaveLength(7);
    expect(r.pilot.steps.every((s: any) => s.ok)).toBe(true);
    expect(r.pilot.screen_text).toContain("50");
    expect(r.pilot.observation.elements.find((e: any) => e.name === "Resultado").value).toBe("50");
    // inside the session: no new approval, runs at once, typing works too
    const stop = macOpen();
    try {
      const again = await call(gpt, "desktop_pilot", { app: "Calculator", goal: "calcular 7 × 6", session_id: q.session_id, steps: [{ do: "click", target: "Limpar Tudo" }, { do: "type", text: "7*6=" }, { do: "read", expect: "42" }] });
      expect(again).toMatchObject({ ok: true, status: "done" });
      expect(again.pilot.screen_text).toContain("42");
      // a target that is not there: stops and says so, with the elements to choose from
      const miss = await call(gpt, "desktop_pilot", { app: "Calculator", goal: "testar", steps: [{ do: "click", target: "Raiz cúbica" }] });
      expect(miss).toMatchObject({ ok: false, status: "failed" });
      expect(miss.pilot.stopped).toContain("não achei");
      expect(miss.pilot.observation.elements.length).toBeGreaterThan(5);
    } finally { stop(); }
  }, 60_000);

  it("Discord: escreve o rascunho sem enviar; Enter e Enviar param e pedem o sim do dono; senha recusada", async () => {
    rmSync(UI, { force: true });
    await takeDesktop(c.db, device);
    const q = await call(gpt, "desktop_pilot", { app: "Discord", goal: "escrever um rascunho de teste sem enviar", steps: [{ do: "read" }] });
    await approveLast(q);
    expect(await macRound()).toBe(1);
    const stop = macOpen();
    try {
      const draft = await call(gpt, "desktop_pilot", { app: "Discord", goal: "rascunho", steps: [{ do: "type", target: "Mensagem", text: "rascunho de teste do NOMAD" }, { do: "read", expect: "rascunho de teste do NOMAD" }] });
      expect(draft).toMatchObject({ ok: true, status: "done" });
      let u = JSON.parse(readFileSync(UI, "utf8"));
      expect(u.chat).toMatchObject({ draft: "rascunho de teste do NOMAD", sent: [] });
      // Return in the chat box: the Mac stops before it, nothing is sent
      const enter = await call(gpt, "desktop_pilot", { app: "Discord", goal: "enviar", steps: [{ do: "press", keys: "return" }] });
      expect(enter.pilot.steps[0]).toMatchObject({ needs_confirmation: true });
      expect(enter.next).toContain("confirm: true");
      u = JSON.parse(readFileSync(UI, "utf8"));
      expect(u.chat.sent).toEqual([]);
      // the Send button: the server asks the owner for this exact call
      const send = await call(gpt, "desktop_pilot", { app: "Discord", goal: "enviar", steps: [{ do: "click", target: "Enviar" }] });
      expect(send.status).toBe("approval");
      expect(send.summary).toContain("ação sensível");
      // password field: never
      const pwd = await call(gpt, "desktop_pilot", { app: "Discord", goal: "login", steps: [{ do: "type", target: "Senha", text: "segredo" }] });
      expect(pwd.pilot.stopped).toContain("nunca digita");
      expect(calls().filter((x) => x.bin === "peekaboo" && x.args[0] === "type" && x.args.includes("segredo"))).toHaveLength(0);
    } finally { stop(); }
  }, 60_000);

  it("limites: a mesma lista pela terceira vez é recusada; parar o Mac encerra as sessões", async () => {
    await takeDesktop(c.db, device);
    const stop = macOpen();
    try {
      const steps = [{ do: "read", expect: "nada-disso" }];
      await call(gpt, "desktop_pilot", { app: "Calculator", goal: "loop", steps });
      await call(gpt, "desktop_pilot", { app: "Calculator", goal: "loop", steps });
      expect(await call(gpt, "desktop_pilot", { app: "Calculator", goal: "loop", steps })).toMatchObject({ ok: false, status: "repeated" });
    } finally { stop(); }
    await pauseDesktop(c.db, true, "owner:painel");
    await pauseDesktop(c.db, false, "owner:painel");
    await takeDesktop(c.db, device);
    // the old session is gone: a new one asks again
    const q = await call(gpt, "desktop_pilot", { app: "Calculator", goal: "de novo", steps: [{ do: "read" }] });
    expect(q.status).toBe("approval");
  }, 60_000);

  it("janela minimizada: o Pilot traz de volta uma vez e lê", async () => {
    writeFileSync(UI, JSON.stringify({ calc: { display: "0", acc: null, op: null, fresh: true }, chat: { draft: "", focused: false, sent: [] }, minimized: { Calculator: true } }));
    const out = await ex.execute("pilot", { app: "Calculator", goal: "ler", steps: [{ do: "read", expect: "Resultado" }] }, {});
    expect(out.ok).toBe(true);
    expect(calls().some((x) => x.bin === "peekaboo" && x.args[0] === "window" && x.args[1] === "focus")).toBe(true);
  });

  it("o cursor só recebe eventos de ações reais (stderr @@NOMAD), nunca o texto digitado", async () => {
    rmSync(UI, { force: true });
    const lines: string[] = [];
    const orig = process.stderr.write.bind(process.stderr);
    (process.stderr as any).write = (s: string) => { lines.push(String(s)); return true; };
    try { await ex.execute("pilot", { app: "Discord", goal: "rascunho", steps: [{ do: "type", target: "Mensagem", text: "texto secreto do dono" }] }, {}); }
    finally { (process.stderr as any).write = orig; }
    const events = lines.filter((l) => l.startsWith("@@NOMAD ")).map((l) => JSON.parse(l.slice(8)));
    expect(events.map((e) => e.kind)).toEqual(expect.arrayContaining(["start", "look", "type", "end"]));
    expect(events.find((e) => e.kind === "type").rect).toEqual([400, 750, 600, 40]); // element bounds + window origin
    expect(lines.join("")).not.toContain("texto secreto");
  });
});
