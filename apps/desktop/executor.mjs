#!/usr/bin/env node
/**
 * NOMAD Desktop, the part that touches the Mac. The NOMAD app starts it once per command and writes one JSON line on
 * stdin: { mode: "run", secret, payload, sig, paused, projectRoots } or { mode: "info" }. It answers one JSON line.
 *
 * - Runs only what the server signed with this Mac's secret (kept in the Keychain by the app), once, before it expires.
 * - Uses Peekaboo (MIT) for windows, interface and capture; macOS's own tools for the rest (open, osascript, shortcuts).
 * - No shell: every program gets its arguments as a list. No terminal, no arbitrary command, no network.
 * - Local rules repeat the server's: allowed keys, "NOMAD …" shortcuts only, projects only inside the allowed folders.
 * Node only (no packages), so it can be tested anywhere with a fake Peekaboo (tests/desktop.test.ts).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { pilot } from "./desktop-pilot.mjs";

const SAFE_KEYS = ["cmd+c", "cmd+v", "cmd+x", "cmd+z", "cmd+shift+z", "cmd+a", "cmd+f", "cmd+s", "cmd+t", "cmd+n", "cmd+w", "cmd+l", "cmd+tab",
  "escape", "tab", "shift+tab", "return", "space", "up", "down", "left", "right", "pageup", "pagedown", "home", "end"];
// Peekaboo names for the single keys
const KEY_NAME = { escape: "Escape", tab: "Tab", "shift+tab": "shift+Tab", return: "Return", space: "Space", up: "Up", down: "Down", left: "Left", right: "Right",
  pageup: "PageUp", pagedown: "PageDown", home: "Home", end: "End" };
const EDITORS = ["Visual Studio Code", "Cursor", "Xcode", "Zed", "Finder"];
const PROJECT = /^[\p{L}\p{N}_][\p{L}\p{N} _.-]{0,119}$/u;
const STATE = process.env.NOMAD_DESKTOP_STATE || join(homedir(), "Library", "Application Support", "NOMAD");
const BIN = {
  open: process.env.NOMAD_BIN_OPEN || "/usr/bin/open",
  osascript: process.env.NOMAD_BIN_OSASCRIPT || "/usr/bin/osascript",
  shortcuts: process.env.NOMAD_BIN_SHORTCUTS || "/usr/bin/shortcuts",
  sips: process.env.NOMAD_BIN_SIPS || "/usr/bin/sips",
  swVers: process.env.NOMAD_BIN_SWVERS || "/usr/bin/sw_vers",
};
const TIMEOUT_MS = 20_000, DATA_MAX = 20_000;
/** Bumped with every change here; the panel compares it with the one the server expects and says when to update. */
export const EXECUTOR_VERSION = "2026.12.19.2";
/**
 * Events for the NOMAD cursor on screen (desktop.swift reads stderr): one line each, only for real actions,
 * with the target's rectangle in screen points when known. Never text typed, never values.
 */
export const emit = (e) => { try { process.stderr.write(`@@NOMAD ${JSON.stringify(e)}\n`); } catch {} };

export const sign = (secret, text) => createHmac("sha256", secret).update(text, "utf8").digest("base64");
function verify(secret, text, sig) {
  const a = Buffer.from(sign(secret, text)), b = Buffer.from(String(sig ?? ""));
  return a.length === b.length && timingSafeEqual(a, b);
}
/**
 * Where Peekaboo may be. An app opened from the Dock gets no shell PATH, so a Homebrew in another prefix, an npm
 * global or ~/.local/bin was invisible before ("Peekaboo não instalado" with it installed). The app now passes the
 * login shell's PATH (NOMAD_PATH) and the path it found itself (NOMAD_PEEKABOO); the usual places come after.
 */
export function peekabooCandidates(env = process.env, home = homedir()) {
  const dirs = [...String(env.NOMAD_PATH ?? "").split(delimiter), ...String(env.PATH ?? "").split(delimiter),
    "/opt/homebrew/bin", "/usr/local/bin", join(home, ".homebrew", "bin"), join(home, "homebrew", "bin"), join(home, ".nomad-tools", "bin"),
    join(home, ".local", "bin"), join(home, ".npm-global", "bin"), join(home, ".volta", "bin"), join(home, "bin")].filter((d) => d && d.startsWith("/"));
  return [env.NOMAD_PEEKABOO, ...dirs.map((d) => join(d, "peekaboo"))].filter(Boolean);
}
export function peekabooPath(env = process.env, home = homedir()) {
  // existsSync follows the Homebrew symlink: a broken link (formula removed) counts as missing, as it should
  return peekabooCandidates(env, home).find((p) => { try { return existsSync(p) && statSync(p).isFile(); } catch { return false; } }) ?? null;
}
function run(bin, args, timeout = TIMEOUT_MS) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" }, (err, stdout, stderr) =>
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout: stdout ?? "", stderr: (stderr || (err && !stderr ? err.message : "") || "").toString(), killed: !!err?.killed }));
  });
}
const clip = (s) => (s.length > DATA_MAX ? `${s.slice(0, DATA_MAX)}\n…(cortado)` : s);
const fail = (text, data) => ({ ok: false, text, ...(data ? { data: clip(data) } : {}) });
const done = (text, data) => ({ ok: true, text, ...(data ? { data: clip(data) } : {}) });
/** Peekaboo's own error message, shortest useful form. */
function why(r) {
  if (r.killed) return "demorou demais (20 s) e foi interrompido";
  const t = (r.stderr || r.stdout).trim();
  try { const j = JSON.parse(r.stdout); return j?.error?.message ?? j?.message ?? t.slice(0, 400); } catch { return t.slice(0, 400) || `saída ${r.code}`; }
}

/** Replay guard: a signed command runs once, even if the same envelope comes back. */
function seenBefore(id) {
  mkdirSync(STATE, { recursive: true });
  const f = join(STATE, "desktop-seen.json");
  let seen = [];
  try { seen = JSON.parse(readFileSync(f, "utf8")); } catch {}
  if (seen.includes(id)) return true;
  writeFileSync(f, JSON.stringify([...seen.slice(-499), id]));
  return false;
}

/** project_open: only a folder directly inside one of the allowed roots, resolved for real (no links out of them). */
// the same fence as the NOMAD's own workspaces: other projects (FRIDAY…) are never opened from here
const FORBIDDEN = new RegExp(process.env.NOMAD_FORBIDDEN_PATHS || "friday|f\\.r\\.i\\.d\\.a\\.y|03m", "i");
function projectPath(name, roots) {
  if (!PROJECT.test(name) || name.includes("..") || FORBIDDEN.test(name)) return null;
  for (const root of roots ?? []) {
    try {
      const r = realpathSync(root), p = realpathSync(join(r, name));
      if (p.startsWith(r + "/") && !FORBIDDEN.test(p) && statSync(p).isDirectory()) return p;
    } catch {}
  }
  return null;
}

async function capture(pb, args) {
  const shot = join(tmpdir(), `nomad-shot-${process.pid}-${Date.now()}.png`), jpg = shot.replace(/\.png$/, ".jpg");
  const target = args.app ? ["--app", args.app] : ["--mode", "screen", "--screen-index", String(args.screen ?? 0)];
  try {
    const r = await run(pb, ["see", ...target, "--no-elements", "--json", "--path", shot]);
    if (r.code !== 0 || !existsSync(shot)) return fail(`Não capturei a tela: ${why(r)}`);
    // 1600 px JPEG: readable for the brain, far lighter than a Retina PNG
    const s = await run(BIN.sips, ["-Z", "1600", "-s", "format", "jpeg", "-s", "formatOptions", "70", shot, "--out", jpg]);
    const file = s.code === 0 && existsSync(jpg) ? jpg : shot;
    return { ok: true, text: args.app ? `Captura do ${args.app}.` : "Captura da tela.", image: { mime: file === jpg ? "image/jpeg" : "image/png", data: readFileSync(file).toString("base64") } };
  } finally { rmSync(shot, { force: true }); rmSync(jpg, { force: true }); }
}

/** "Calculator is running" from macOS itself; null when it cannot tell. */
async function running(app) {
  const r = await run(BIN.osascript, ["-e", `application ${JSON.stringify(app)} is running`], 5000);
  return r.code !== 0 ? null : r.stdout.trim() === "true" ? true : r.stdout.trim() === "false" ? false : null;
}
async function readVolume() {
  const r = await run(BIN.osascript, ["-e", "get volume settings"], 5000);
  const m = r.stdout.match(/output volume:(\d+|missing value).*output muted:(true|false|missing value)/);
  return r.code === 0 && m && m[1] !== "missing value" ? { level: Number(m[1]), muted: m[2] === "true" } : null;
}

/** One action. Returns { ok, text, data?, image? }. */
export async function execute(action, a, ctx = {}) {
  const pb = peekabooPath();
  const need = () => fail("Esta ação usa o Peekaboo, que o app NOMAD não encontrou neste Mac. Instale em Ajustes → Mac → Instalar Peekaboo (abrir apps, volume, música e projetos funcionam sem ele).");
  const win = a.window_title ? ["--window-title", a.window_title] : [];
  const pbRun = async (args, ok) => { if (!pb) return need(); const r = await run(pb, args); return r.code === 0 ? done(ok, r.stdout.trim()) : fail(`${ok.replace(/\.$/, "")}: não deu. ${why(r)}`, r.stdout); };
  switch (action) {
    case "app_list": return pbRun(["app", "list", "--json"], "Apps abertos.");
    case "app_open": {
      const r = await run(BIN.open, ["-a", a.app]);
      if (r.code !== 0) return fail(`Não abri ${a.app}: ${/unable to find|can't find|não foi possível/i.test(r.stderr) ? "esse app não está instalado neste Mac" : why(r)}`);
      // proof, not hope: macOS says the app is running ("is running" asks LaunchServices; it sends no Apple event)
      let up = await running(a.app);
      for (let i = 0; up === false && i < 4; i++) { await new Promise((ok) => setTimeout(ok, 500)); up = await running(a.app); }
      return up === false ? fail(`Pedi para abrir o ${a.app}, mas o macOS não mostra o app aberto.`) : done(up ? `${a.app} aberto (confirmado: em execução).` : `${a.app} aberto.`);
    }
    case "app_switch": return pbRun(["app", "switch", "--to", a.app, "--foreground"], `${a.app} na frente.`);
    case "app_quit": return pbRun(["app", "quit", "--app", a.app], `${a.app} fechado.`);
    case "window_list": return pbRun(["window", "list", ...(a.app ? ["--app", a.app] : []), "--json"], "Janelas.");
    case "window_focus": return pbRun(["window", "focus", "--app", a.app, ...win], `Janela do ${a.app} em foco.`);
    case "window_move": {
      const pos = a.x !== undefined || a.y !== undefined, size = a.width !== undefined || a.height !== undefined;
      const xy = ["--x", String(a.x ?? 0), "--y", String(a.y ?? 0)], wh = ["--width", String(a.width ?? 1200), "--height", String(a.height ?? 800)];
      const verb = pos && size ? ["set-bounds", ...xy, ...wh] : pos ? ["move", ...xy] : ["resize", ...wh];
      return pbRun(["window", verb[0], "--app", a.app, ...win, ...verb.slice(1)], `Janela do ${a.app} ajustada.`);
    }
    case "window_minimize": return pbRun(["window", "minimize", "--app", a.app, ...win], `Janela do ${a.app} minimizada.`);
    case "window_maximize": return pbRun(["window", "maximize", "--app", a.app, ...win], `Janela do ${a.app} maximizada.`);
    case "window_close": return pbRun(["window", "close", "--app", a.app, ...win], `Janela do ${a.app} fechada.`);
    case "volume_get": {
      const r = await run(BIN.osascript, ["-e", "get volume settings"]);
      return r.code === 0 ? done(`Volume: ${r.stdout.trim()}`) : fail(`Não li o volume: ${why(r)}`);
    }
    case "volume_set": {
      let level = a.level;
      if (level === undefined && a.change !== undefined) {
        const now = await readVolume();
        if (now === null) return fail("Não li o volume atual para mudar.");
        level = now.level + a.change;
      }
      const parts = [];
      if (level !== undefined) parts.push(`set volume output volume ${Math.max(0, Math.min(100, Math.round(level)))}`);
      if (a.mute !== undefined) parts.push(`set volume output muted ${a.mute ? "true" : "false"}`);
      const r = await run(BIN.osascript, parts.flatMap((p) => ["-e", p]));
      if (r.code !== 0) return fail(`Não mudei o volume: ${why(r)}`);
      // read back what macOS has now: the answer is the real level, not the one asked for
      const after = await readVolume();
      if (!after) return done(level !== undefined ? `Volume em ${Math.round(level)}%.` : a.mute ? "Som no mudo." : "Som ligado.");
      return done(`Volume agora em ${after.level}%${after.muted ? " (no mudo)" : ""}.`);
    }
    case "displays": return pb ? pbRun(["screen", "list", "--json"], "Monitores.") : need();
    case "focus_mode": {
      if (!/^nomad\b/i.test(a.shortcut ?? "")) return fail("Só atalhos cujo nome começa com “NOMAD”.");
      const r = await run(BIN.shortcuts, ["run", a.shortcut]);
      return r.code === 0 ? done(`Atalho “${a.shortcut}” executado.`) : fail(`O atalho “${a.shortcut}” não rodou (existe no app Atalhos?): ${why(r)}`);
    }
    case "project_open": {
      const p = projectPath(a.project, ctx.projectRoots);
      if (!p) return fail(`Não há a pasta “${a.project}” nas pastas de projetos liberadas neste Mac.`);
      const editor = a.editor ?? "Visual Studio Code";
      if (!EDITORS.includes(editor)) return fail("Editor não liberado.");
      const r = await run(BIN.open, editor === "Finder" ? [p] : ["-a", editor, p]);
      return r.code === 0 ? done(`Projeto “${a.project}” aberto no ${editor}.`) : fail(`Não abri o projeto: ${why(r)}`);
    }
    case "ui_click": return pbRun(["click", a.target, "--app", a.app, ...win, "--foreground"], `Cliquei em “${a.target}”.`);
    case "ui_type": return pbRun(["type", a.text, "--app", a.app, ...win, "--foreground"], "Texto digitado.");
    case "ui_press": {
      if (!SAFE_KEYS.includes(a.keys)) return fail("Tecla não liberada.");
      return pbRun(["press", KEY_NAME[a.keys] ?? a.keys, "--app", a.app, "--foreground"], `Apertei ${a.keys}.`);
    }
    case "ui_menu": return pbRun(["menu", "click", "--app", a.app, "--path", a.menu_path], `Menu “${a.menu_path}”.`);
    case "ui_elements": {
      if (!pb) return need();
      const shot = join(tmpdir(), `nomad-see-${process.pid}-${Date.now()}.png`);
      try {
        const r = await run(pb, ["see", ...(a.app ? ["--app", a.app, ...win] : ["--mode", "screen"]), "--json", "--path", shot]);
        return r.code === 0 ? done(`Elementos da tela${a.app ? ` do ${a.app}` : ""}.`, r.stdout.trim()) : fail(`Não li a tela: ${why(r)}`);
      } finally { rmSync(shot, { force: true }); }
    }
    case "screen_capture": return pb ? capture(pb, a) : need();
    case "media": {
      // fixed scripts only: the player and the verb come from two short lists, nothing else reaches osascript
      const player = a.player === "Music" ? "Music" : a.player === "Spotify" || !a.player ? "Spotify" : null;
      if (player && a.media === "status") {
        // what is playing, read from the player itself (fixed script; nothing from outside reaches osascript)
        const up = await running(player);
        if (up === false) return done(`${player === "Music" ? "Música" : "Spotify"} fechado: nada tocando.`);
        const r = await run(BIN.osascript, ["-e", `tell application "${player}" to (player state as string) & "|" & (name of current track) & "|" & (artist of current track)`]);
        if (r.code !== 0) return fail(`O ${player} não respondeu: ${why(r)}`);
        const [state, track, artist] = r.stdout.trim().split("|");
        const pt = { playing: "tocando", paused: "pausado", stopped: "parado" }[state] ?? state;
        return done(`${player === "Music" ? "Música" : "Spotify"}: ${pt}${track ? ` — “${track}”${artist ? ` de ${artist}` : ""}` : ""}.`, JSON.stringify({ state, track, artist }));
      }
      const verb = { play: "play", pause: "pause", playpause: "playpause", next: "next track", previous: "previous track" }[a.media];
      if (!player || !verb) return fail("Comando de música inválido.");
      const r = await run(BIN.osascript, ["-e", `tell application "${player}" to ${verb}`]);
      return r.code === 0 ? done(`${player === "Music" ? "Música" : "Spotify"}: ${{ play: "tocando", pause: "pausado", playpause: "tocar/pausar", next: "próxima faixa", previous: "faixa anterior" }[a.media]}.`) : fail(`O ${player} não respondeu: ${why(r)}`);
    }
    case "pilot": return pilot(a, { pb, run, why, emit, open: BIN.open, osascript: BIN.osascript, confirmed: ctx.confirmed });
    default: return fail(`Ação desconhecida: ${action}`);
  }
}

/** What the panel and the brain see: macOS, Peekaboo and the permissions really granted. */
export async function info() {
  const pb = peekabooPath();
  const sw = await run(BIN.swVers, ["-productVersion"]);
  const out = { executor: EXECUTOR_VERSION, node: process.versions.node, macos: sw.code === 0 ? sw.stdout.trim() : null, peekaboo: null, permissions: null,
    looked_for_peekaboo: pb ? undefined : peekabooCandidates().slice(0, 14) };
  if (pb) {
    const v = await run(pb, ["--version"], 8000);
    out.peekaboo = { path: pb, version: v.code === 0 ? v.stdout.trim().split("\n")[0] : null };
    const p = await run(pb, ["permissions", "status", "--json"], 8000);
    try { out.permissions = JSON.parse(p.stdout); } catch { out.permissions = p.stdout.trim().slice(0, 600) || null; }
  }
  return out;
}

/** One signed command in, one signed answer out. */
export async function handle(input) {
  if (input.mode === "info") return { info: await info() };
  const secret = Buffer.from(String(input.secret ?? ""), "base64");
  if (secret.length < 32) return { error: "Este Mac não está pareado." };
  if (!verify(secret, String(input.payload ?? ""), input.sig)) return { error: "Comando sem a assinatura do NOMAD: recusado." };
  const cmd = JSON.parse(input.payload);
  const answer = (r) => { const body = JSON.stringify({ id: cmd.id, device_id: cmd.device_id, ...r, finished_at: new Date().toISOString() }); return { body, sig: sign(secret, body) }; };
  if (Date.parse(cmd.expires_at) < Date.now()) return answer(fail("Comando expirado: não executei."));
  if (seenBefore(cmd.id)) return answer(fail("Comando repetido: já tinha sido recebido, não executei de novo."));
  if (input.paused) return answer(fail("O controle do Mac está parado no próprio Mac."));
  // risky Pilot steps the owner confirmed for this exact command: comes signed inside the payload, never from the page
  try { return answer(await execute(cmd.action, cmd.args ?? {}, { projectRoots: input.projectRoots, confirmed: Array.isArray(cmd.confirmed) ? cmd.confirmed : [] })); }
  catch (e) { return answer(fail(`Erro no Mac: ${e?.message ?? e}`)); }
}

// started by the app: one line in, one line out
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  let text = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { text += c; if (text.length > 1_000_000) process.exit(2); });
  process.stdin.on("end", async () => {
    let out;
    try { out = await handle(JSON.parse(text)); } catch (e) { out = { error: `Entrada inválida: ${e?.message ?? e}` }; }
    process.stdout.write(JSON.stringify(out) + "\n");
  });
}
