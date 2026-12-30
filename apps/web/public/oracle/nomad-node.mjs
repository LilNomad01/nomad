#!/usr/bin/env node
/**
 * nomad-node: the NOMAD's agent INSIDE a cloud computer. The same file runs on the persistent Oracle VM (behind
 * Caddy, 127.0.0.1 only, input through xdotool) and in a Vercel Sandbox (behind the sandbox's HTTPS, input through
 * the screen-relay engine). No dependencies beyond Node 22.
 *
 * Speed: /api/act takes a whole batch of actions in ONE round trip and returns the result, the browser's real address
 * and what can be clicked. Chrome is driven from here over its local debugging port (navigate, find a button by its
 * name); clicks and keys are still real mouse and keyboard events on the screen the owner is watching.
 *
 * Who can do what:
 * - The NOMAD server: every /api/* call carries `x-nomad-node: <ts>.<hmac(ts.method.path.body)>` with this node's
 *   secret (made here at enrollment, sent once to the NOMAD over HTTPS). Valid 60 s.
 * - The owner's browser: the live view's video only with a short-lived ticket the NOMAD signs with the same secret
 *   (`<exp>.<scope>.<hmac>`, scope watch|control, at most 15 min). Watch goes to a view-only VNC server, so it is
 *   enforced here, not by the page.
 * - VNC itself only listens on 127.0.0.1; nothing reaches it except through this process.
 *
 * What it gives: status (real CPU, memory, disk, uptime, 7-day history for Oracle's idle rule), screenshot, mouse
 * and keyboard (xdotool), commands (as the `nomad` user, in its workspace, with a timeout and memory/CPU limits; the
 * whole process group is killed at the end), files inside the workspace, apps, and who holds control.
 */
import { createServer } from "node:http";
import { connect } from "node:net";
import { createHmac, timingSafeEqual } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync, readdirSync, appendFileSync, createReadStream } from "node:fs";
import { resolve, join, normalize, extname } from "node:path";
import os from "node:os";

const CONF = process.env.NOMAD_NODE_CONF ?? "/etc/nomad-node/config.json";
const conf = JSON.parse(readFileSync(CONF, "utf8"));
const SECRET = Buffer.from(conf.secret, "hex");
const PORT = Number(conf.port ?? 7070);
const DISPLAY = conf.display ?? ":1";
const WORK = conf.workspace ?? "/home/nomad/workspace";
const RUN_AS = conf.user ?? "nomad";
const HOME = conf.home ?? `/home/${RUN_AS}`;
const CDP = Number(conf.cdpPort ?? 9222);
const CHROME = conf.chrome ?? "chromium";
const NOVNC = conf.novnc ?? "/usr/share/novnc";
const WS = { control: Number(conf.wsControl ?? 6080), watch: Number(conf.wsWatch ?? 6081) };
const HISTORY = conf.history ?? "/var/lib/nomad-node/samples.jsonl";
const ORIGINS = (conf.frameAncestors ?? []).join(" ");
mkdirSync(WORK, { recursive: true });
mkdirSync(join(HISTORY, ".."), { recursive: true });

const mac = (s) => createHmac("sha256", SECRET).update(s).digest("hex");
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const run = (cmd, args, opts = {}) => new Promise((res) => execFile(cmd, args, { maxBuffer: 20 * 1024 * 1024, encoding: opts.encoding ?? "utf8", env: { ...process.env, DISPLAY }, timeout: opts.timeout ?? 15_000 }, (err, stdout, stderr) => res({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr: String(stderr ?? "") })));

// ---------- who holds the controls: the owner's "take control" stops the agent's input and commands ----------
let owner = { holding: false, since: 0 };

// ---------- rate limit: 30 requests/s per kind, so a runaway loop cannot flood the machine ----------
const buckets = new Map();
function limited(kind) {
  const now = Date.now(), b = buckets.get(kind) ?? { t: now, n: 30 };
  b.n = Math.min(30, b.n + ((now - b.t) / 1000) * 30); b.t = now;
  if (b.n < 1) { buckets.set(kind, b); return true; }
  b.n -= 1; buckets.set(kind, b); return false;
}

// ---------- real resource figures ----------
let lastCpu = null;
function cpuPercent() {
  const t = os.cpus().reduce((a, c) => { for (const [k, v] of Object.entries(c.times)) a[k === "idle" ? "idle" : "busy"] += v; return a; }, { idle: 0, busy: 0 });
  const prev = lastCpu; lastCpu = t;
  if (!prev) return null;
  const busy = t.busy - prev.busy, idle = t.idle - prev.idle;
  return busy + idle > 0 ? Math.round((busy / (busy + idle)) * 1000) / 10 : 0;
}
function memory() {
  const info = Object.fromEntries(readFileSync("/proc/meminfo", "utf8").split("\n").filter(Boolean).map((l) => { const [k, v] = l.split(":"); return [k, Number.parseInt(v) * 1024]; }));
  const total = info.MemTotal, avail = info.MemAvailable ?? info.MemFree;
  return { total, used: total - avail, percent: Math.round(((total - avail) / total) * 1000) / 10 };
}
async function disk() {
  const r = await run("df", ["-B1", "--output=size,used,avail", WORK]);
  const [size, used, avail] = r.stdout.trim().split("\n")[1]?.trim().split(/\s+/).map(Number) ?? [];
  return { size, used, avail };
}
function netBytes() {
  return readFileSync("/proc/net/dev", "utf8").split("\n").slice(2).filter((l) => l.includes(":") && !l.trim().startsWith("lo:"))
    .reduce((a, l) => { const f = l.split(":")[1].trim().split(/\s+/).map(Number); return { rx: a.rx + f[0], tx: a.tx + f[8] }; }, { rx: 0, tx: 0 });
}
// one sample every 5 min, kept 8 days: the same figures Oracle uses for its idle rule (95th percentile over 7 days)
let lastNet = netBytes(), lastNetAt = Date.now();
function sample() {
  const cpu = cpuPercent(); const m = memory(); const n = netBytes(); const secs = (Date.now() - lastNetAt) / 1000;
  const mbps = secs > 0 ? (((n.rx - lastNet.rx) + (n.tx - lastNet.tx)) * 8) / secs / 1e6 : 0;
  lastNet = n; lastNetAt = Date.now();
  if (cpu !== null) appendFileSync(HISTORY, JSON.stringify({ t: Date.now(), cpu, mem: m.percent, mbps: Math.round(mbps * 100) / 100 }) + "\n");
  const lines = readFileSync(HISTORY, "utf8").trim().split("\n");
  if (lines.length > 8 * 288) writeFileSync(HISTORY, lines.slice(-7 * 288).join("\n") + "\n");
}
cpuPercent(); setInterval(sample, 5 * 60_000).unref(); setTimeout(sample, 10_000).unref();
function week() {
  if (!existsSync(HISTORY)) return null;
  const s = readFileSync(HISTORY, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.t > Date.now() - 7 * 86_400_000);
  if (!s.length) return null;
  const p95 = (k) => { const v = s.map((x) => x[k]).sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(v.length * 0.95))]; };
  return { samples: s.length, hours: Math.round(((s[s.length - 1].t - s[0].t) / 3600_000) * 10) / 10, cpuP95: p95("cpu"), memP95: p95("mem"), netP95Mbps: p95("mbps") };
}

// ---------- the workspace: files only inside it ----------
function inWork(p) {
  const full = normalize(resolve(WORK, String(p ?? ".").replace(/^\/+/, "")));
  if (full !== WORK && !full.startsWith(WORK + "/")) throw Object.assign(new Error("Fora da pasta de trabalho."), { status: 400 });
  return full;
}

// ---------- commands: as the nomad user, limited, the whole group killed at the end ----------
function exec(cmd, timeoutMs) {
  return new Promise((res) => {
    // memory and CPU limits come from this service's cgroup (MemoryMax/CPUQuota in nomad-node.service)
    const p = spawn("nice", ["-n", "5", "bash", "-lc", cmd], { cwd: WORK, env: { ...process.env, DISPLAY, HOME }, detached: true });
    let out = "", err = "";
    const cap = (s, d) => (s + d).slice(-200_000);
    p.stdout.on("data", (d) => { out = cap(out, d); });
    p.stderr.on("data", (d) => { err = cap(err, d); });
    const kill = setTimeout(() => { try { process.kill(-p.pid, "SIGKILL"); } catch {} }, timeoutMs);
    p.on("close", (code, signal) => {
      clearTimeout(kill);
      try { process.kill(-p.pid, "SIGKILL"); } catch {} // orphans of this command go with it
      res({ exitCode: code ?? (signal ? 137 : 1), stdout: out.slice(-6000), stderr: err.slice(-3000), killed: !!signal });
    });
  });
}

// ---------- input through xdotool on the desktop ----------
const KEYS = { enter: "Return", return: "Return", esc: "Escape", escape: "Escape", backspace: "BackSpace", tab: "Tab", space: "space", ctrl: "ctrl", control: "ctrl", cmd: "super", meta: "super", pageup: "Prior", pagedown: "Next" };
const key = (k) => KEYS[String(k).toLowerCase()] ?? k;
async function input(a) {
  const n = (v) => String(Math.max(0, Math.round(Number(v))));
  switch (a.type) {
    case "move": return run("xdotool", ["mousemove", n(a.x), n(a.y)]);
    case "click": return run("xdotool", ["mousemove", n(a.x), n(a.y), "click", "--repeat", a.double ? "2" : "1", a.button === "right" ? "3" : a.button === "middle" ? "2" : "1"]);
    case "type": return run("xdotool", ["type", "--delay", "8", "--", String(a.text ?? "")], { timeout: 60_000 });
    case "key": return run("xdotool", ["key", "--", (Array.isArray(a.keys) ? a.keys : [a.keys]).map(key).join("+")]);
    case "scroll": { const b = a.direction === "up" ? "4" : "5"; return run("xdotool", ["click", "--repeat", n(a.amount ?? 3), b]); }
    default: return { code: 1, stderr: "tipo de entrada desconhecido" };
  }
}

// ---------- the engine of a Vercel Sandbox (screen-relay SDK) instead of xdotool, when configured ----------
let relay = null;
async function engine() {
  if (!conf.relay) return null;
  if (!relay) { const { createClient } = await import(conf.relay.module); relay = createClient({ url: conf.relay.url, token: conf.relay.token, timeout: 15_000 }); }
  return relay;
}
const REL = { width: conf.width ?? 1280, height: conf.height ?? 800 };
const HK = { enter: "Enter", return: "Enter", esc: "Escape", backspace: "Backspace", tab: "Tab", space: "Space", delete: "Delete", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown", control: "ctrl", cmd: "ctrl", meta: "ctrl" };
async function hand(a) {
  const e = await engine();
  if (!e) { const r = await input(a); if (r.code !== 0) throw new Error(r.stderr.slice(0, 200) || "a entrada falhou"); return; }
  const f = (v, m) => Math.min(1, Math.max(0, Number(v) / m)), x = f(a.x ?? REL.width / 2, REL.width), y = f(a.y ?? REL.height / 2, REL.height);
  switch (a.type) {
    case "move": return void await e.move(x, y);
    case "click": await e.click(x, y, { button: a.button ?? "left" }); if (a.double) await e.click(x, y, { button: a.button ?? "left" }); return;
    case "type": return void await e.type(String(a.text ?? ""));
    case "key": return void await e.key((Array.isArray(a.keys) ? a.keys : String(a.keys).split("+")).map((k) => HK[String(k).toLowerCase()] ?? k).join("+"));
    case "scroll": return void await e.scroll(x, y, { dy: (a.direction === "up" ? -1 : 1) * Number(a.amount ?? 3) });
  }
}
async function shot() {
  const e = await engine();
  if (!e) { const r = await run("import", ["-display", DISPLAY, "-window", "root", "-quality", "70", "jpeg:-"], { encoding: "buffer", timeout: 20_000 }); if (r.code !== 0) throw new Error(`captura falhou: ${String(r.stderr).slice(0, 200)}`); return { mime: "image/jpeg", data: r.stdout }; }
  const png = Buffer.from(await e.screenshot());
  // a smaller image reaches the brain sooner; without ImageMagick the PNG goes as it is
  const jpg = await new Promise((res) => { const p = spawn("convert", ["png:-", "-quality", "70", "jpeg:-"]); const out = []; p.on("error", () => res(null)); p.stdout.on("data", (d) => out.push(d)); p.on("close", (c) => res(c === 0 ? Buffer.concat(out) : null)); p.stdin.on("error", () => {}); p.stdin.end(png); });
  return jpg?.length ? { mime: "image/jpeg", data: jpg } : { mime: "image/png", data: png };
}

// ---------- Chrome from the inside (its debugging port only listens on 127.0.0.1) ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function pages() { try { const r = await fetch(`http://127.0.0.1:${CDP}/json/list`, { signal: AbortSignal.timeout(1500) }); return (await r.json()).filter((t) => t.type === "page" && !/^(devtools|chrome-extension|chrome):\/\/(?!newtab)/.test(t.url)); } catch { return null; } }
let tab = null; // { id, ws, seq, wait, on }
async function attach() {
  const list = await pages();
  if (!list?.length) return null;
  const t = list.find((p) => !p.url.startsWith("devtools://")) ?? list[0]; // Chrome lists the most recently used tab first
  if (tab?.id === t.id && tab.ws.readyState === 1) return tab;
  tab?.ws.close();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error("o Chrome não respondeu")); setTimeout(() => no(new Error("o Chrome não respondeu")), 3000); });
  const me = { id: t.id, ws, seq: 0, wait: new Map(), on: new Set() };
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { const w = me.wait.get(d.id); me.wait.delete(d.id); if (w) d.error ? w.no(new Error(d.error.message)) : w.ok(d.result); } else for (const f of me.on) f(d); };
  ws.onclose = () => { for (const w of me.wait.values()) w.no(new Error("a aba fechou")); me.wait.clear(); if (tab === me) tab = null; };
  tab = me; await cdp("Page.enable");
  return me;
}
function cdp(method, params = {}, ms = 10_000) {
  const t = tab; if (!t) return Promise.reject(new Error("navegador fechado"));
  return new Promise((ok, no) => { const i = ++t.seq; const timer = setTimeout(() => { t.wait.delete(i); no(new Error(`${method} demorou demais`)); }, ms); t.wait.set(i, { ok: (v) => { clearTimeout(timer); ok(v); }, no: (e) => { clearTimeout(timer); no(e); } }); t.ws.send(JSON.stringify({ id: i, method, params })); });
}
let starting = null; // the warm start and a first order at the same instant open one Chrome, not two
function startChrome(url) { return (starting ??= openChrome(url).finally(() => { starting = null; })); }
async function openChrome(url) {
  const args = ["--no-first-run", "--no-default-browser-check", "--disable-dev-shm-usage", "--disable-session-crashed-bubble", "--start-maximized", "--lang=pt-BR", "--hide-crash-restore-bubble", "--accept-lang=pt-BR,pt,en",
    `--remote-debugging-port=${CDP}`, `--user-data-dir=${HOME}/.config/nomad-chromium`, ...(conf.chromeArgs ?? []), url ?? "about:blank"];
  const p = spawn(CHROME, args, { cwd: WORK, env: { ...process.env, DISPLAY, HOME, ...(conf.xauthority ? { XAUTHORITY: conf.xauthority } : {}) }, detached: true, stdio: "ignore" });
  p.on("error", (e) => console.error("[nomad-node] chrome", e.message)); p.unref();
  for (let i = 0; i < 100; i++) { if ((await pages())?.length) return; await sleep(100); }
  throw new Error("o Chrome não abriu em 10 s");
}
/** Go to an address and wait until the page can be used (its document is ready), not until every ad has loaded. */
async function goto(url) {
  if (!(await pages())) await startChrome();
  await attach();
  let ready; const done = new Promise((r) => { ready = r; });
  const on = (d) => { if (d.method === "Page.domContentEventFired" || d.method === "Page.loadEventFired") ready(); };
  tab.on.add(on);
  try {
    const r = await cdp("Page.navigate", { url }, 20_000);
    if (r.errorText) throw new Error(`a página não abriu: ${r.errorText}`);
    await Promise.race([done, sleep(8000)]);
  } finally { tab?.on.delete(on); }
}
// Where the page really is on the screen. Window borders, shadows and info bars differ from machine to machine, so it is
// MEASURED, never computed: the real mouse moves and the page says where it arrived. Kept while the window's shape is
// the same.
const GEO = `[screenX, screenY, outerWidth, outerHeight, innerWidth, innerHeight].join()`;
const EAR = `(() => { if (!window.__nomadEar) { window.__nomadEar = true; addEventListener("mousemove", (e) => { window.__nomadAt = [e.clientX, e.clientY, performance.now()]; }, true); } window.__nomadAt = null; return ${GEO}; })()`;
const js = async (expression, ms = 3000) => (await cdp("Runtime.evaluate", { expression, returnByValue: true }, ms)).result?.value;
let offset = { key: "", x: 0, y: 0 };
/** The mouse travels to the point (short and eased), so whoever watches sees where it goes; about 0.15 s. */
let mouse = { x: REL.width / 2, y: REL.height / 2 };
async function glide(x, y) {
  const from = mouse, far = Math.hypot(x - from.x, y - from.y), steps = far < 8 ? 0 : Math.min(12, Math.max(4, Math.round(far / 60)));
  const t0 = Date.now(), total = steps * 12;
  for (let i = 1; i < steps; i++) { const k = i / steps, e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; await hand({ type: "move", x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e }); const wait = t0 + total * k - Date.now(); if (wait > 0) await sleep(wait); }
  mouse = { x, y };
}
/** Moves the real mouse and returns where the page felt it (null: over a frame of another site, or not over the page). */
async function feel(x, y) {
  await glide(x, y); await js(EAR); await hand({ type: "move", x: x + 3, y }); await hand({ type: "move", x, y });
  for (let i = 0; i < 25; i++) { const at = await js("window.__nomadAt"); if (at) return at; await sleep(8); }
  return null;
}
async function calibrate() {
  const key = await js(GEO); if (key === offset.key) return offset;
  const [, , , , w, h] = key.split(",").map(Number);
  for (const [fx, fy] of [[0.5, 0.6], [0.3, 0.8], [0.7, 0.4]]) {
    const sx = Math.round(REL.width * fx), sy = Math.round(REL.height * fy), at = await feel(sx, sy);
    if (at && at[0] <= w && at[1] <= h) { await sleep(20); const last = (await js("window.__nomadAt")) ?? at; offset = { key, x: sx - last[0], y: sy - last[1] }; return offset; }
  }
  throw new Error("não consegui localizar a página na tela");
}
const LOOK = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return null; const s = getComputedStyle(e); if (s.visibility === "hidden" || s.display === "none" || s.opacity === "0") return null;
    const x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), y = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)); const top = document.elementFromPoint(x, y); return top && (e === top || e.contains(top) || top.contains(e)) ? [x, y] : null; };
  const name = (e) => (e.getAttribute("aria-label") || (e.labels && e.labels[0] && e.labels[0].innerText) || e.placeholder || e.innerText || e.title || e.alt || (e.type === "password" ? "" : e.value) || e.name || "").replace(/\\s+/g, " ").trim().slice(0, 90);
  const ox = OX, oy = OY;
  const out = [];
  for (const e of document.querySelectorAll('a[href],button,input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=combobox],[contenteditable=true],summary')) {
    const p = vis(e); if (!p) continue; const n = name(e); const tag = e.tagName.toLowerCase(); const role = e.getAttribute("role") || (tag === "a" ? "link" : tag === "input" ? (e.type || "text") : tag); if (!n && !/text|search|email|textarea|password/.test(role)) continue;
    out.push({ role, name: n, x: Math.round(ox + p[0]), y: Math.round(oy + p[1]) }); if (out.length >= 80) break;
  }
  return { url: location.href, title: document.title, elements: out };
})()`;
/** The browser's real address, title and what can be clicked now (screen coordinates). */
async function look() {
  try {
    if (!(await attach())) return null;
    const o = await calibrate().catch(() => null);
    const v = await js(LOOK.replace("OX", o?.x ?? 0).replace("OY", o?.y ?? 0), 4000);
    if (v && !o) v.elements = []; // positions unknown: better none than wrong ones
    return v ?? null;
  } catch { return null; }
}
const plain = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
async function find(target) {
  const want = plain(target);
  for (let i = 0; i < 12; i++) { // a page still drawing: look again for up to 3 s
    const v = await look(), els = v?.elements ?? [];
    const hit = els.find((e) => plain(e.name) === want) ?? els.find((e) => plain(e.name).startsWith(want)) ?? els.find((e) => plain(e.name).includes(want));
    if (hit) return hit;
    await sleep(250);
  }
  throw new Error(`não achei "${target}" na página`);
}

/** The mouse on that element, for sure: moved there, felt by the page, and the element under it is the one named. */
async function aim(target) {
  for (let i = 0; i < 3; i++) {
    const e = await find(target);
    const at = await feel(e.x, e.y);
    const under = at && await js(`(() => { let n = document.elementFromPoint(${at[0]}, ${at[1]}); for (; n; n = n.parentElement) { const l = (n.getAttribute("aria-label") || (n.labels && n.labels[0] && n.labels[0].innerText) || n.placeholder || n.innerText || n.title || n.alt || (n.type === "password" ? "" : n.value) || n.name || "").replace(/\\s+/g, " ").trim().slice(0, 90); if (l === ${JSON.stringify(e.name)}) return true; if (n === document.body) break; } return false; })()`);
    if (under) return e;
    offset.key = ""; await sleep(120); // the page moved or the window changed: measure again
  }
  throw new Error(`não consegui pôr o mouse sobre "${target}" com certeza; não cliquei`);
}
/** After a click: a short breath, and if a new page is loading, until it can be used. */
async function settled() {
  await sleep(70);
  for (let i = 0; i < 40; i++) { const st = await js("document.readyState", 1500).catch(() => "loading"); if (st !== "loading") return; await sleep(50); }
}

/**
 * Search YouTube and return the first real videos (no ad, no Short), one per line: address, tab, title. It does not play
 * here: YouTube asks a server's visitor to sign in, and this computer has no sound. The owner's own player does it.
 */
async function findVideos(query) {
  await goto(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`);
  const LIST = `[...document.querySelectorAll("ytd-video-renderer a#video-title, ytm-video-with-context-renderer a")].filter((a) => !a.closest("ytd-ad-slot-renderer, ytd-promoted-video-renderer") && /\\/watch\\?v=/.test(a.href)).slice(0, 6).map((a) => a.href.replace(/&.*$/, "") + "\\t" + (a.title || a.innerText || "").replace(/\\s+/g, " ").trim())`;
  for (let i = 0; i < 50; i++) {
    const l = await js(LIST).catch(() => null);
    if (l?.length) { const o = await calibrate().catch(() => null), at = o && await js(`(() => { const a = document.querySelector("ytd-video-renderer a#video-title"); if (!a) return null; const r = a.getBoundingClientRect(); return [r.left + Math.min(r.width, 200) / 2, r.top + 10]; })()`).catch(() => null); if (at) await glide(o.x + at[0], o.y + at[1]).catch(() => {}); return l.join("\n"); }
    await sleep(120);
  }
  throw new Error(`o YouTube não mostrou vídeos para "${query}"`);
}
/** One action of a batch. Throws with the reason; the batch stops there. */
async function step(a) {
  switch (a.do) {
    case "screenshot": case "look": return;
    case "open": await goto(String(a.url)); return (await look())?.url;
    case "back": await attach(); await cdp("Runtime.evaluate", { expression: "history.back()" }); await sleep(400); return;
    case "click": {
      let { x, y } = a; let what;
      if (a.target) { await attach(); const e = await aim(a.target); x = e.x; y = e.y; what = e.name; }
      else await glide(x, y);
      await hand({ type: "click", x, y, button: a.button, double: a.double }); return what;
    }
    case "move": await glide(a.x, a.y); return hand({ type: "move", x: a.x, y: a.y });
    case "type": {
      if (a.target) { await attach(); const e = await aim(a.target); if (e.role === "password") throw new Error("senha: só o dono digita, assumindo o controle"); await hand({ type: "click", x: e.x, y: e.y }); await sleep(80); }
      else if (tab && (await cdp("Runtime.evaluate", { expression: "document.activeElement?.type === 'password'", returnByValue: true }, 2000).catch(() => null))?.result?.value) throw new Error("senha: só o dono digita, assumindo o controle");
      if (a.clear) { await hand({ type: "key", keys: ["ctrl", "a"] }); await hand({ type: "key", keys: "backspace" }); }
      // in the browser the text goes whole into the focused field (accents and capitals included) and is read back;
      // anywhere else it is typed key by key
      if (tab && await js("document.hasFocus() && !!document.activeElement && document.activeElement !== document.body", 2000).catch(() => false)) {
        await cdp("Input.insertText", { text: String(a.text) });
        const has = await js(`(() => { const e = document.activeElement; const v = e?.value ?? e?.innerText; return typeof v !== "string" ? null : v.replace(/\\s+/g, " ").includes(${JSON.stringify(String(a.text).replace(/\s+/g, " "))}); })()`, 2000).catch(() => null);
        if (has === false && !a.submit) return "digitado, mas o campo mostra outra coisa (pode ter máscara): confira";
      } else await hand({ type: "type", text: a.text });
      if (a.submit) { await sleep(40); await hand({ type: "key", keys: "enter" }); await settled(); }
      return;
    }
    case "press": return hand({ type: "key", keys: a.keys });
    case "scroll": return hand({ type: "scroll", direction: a.direction, amount: a.amount });
    case "wait": return void await sleep(Math.min(Number(a.ms) || 0, 10_000));
    case "launch": {
      if (/chrom|browser|navegador/i.test(a.app)) { await (a.uri ? goto(String(a.uri)) : pages().then((p) => p ? undefined : startChrome())); return; }
      const p = spawn(String(a.app), a.uri ? [String(a.uri)] : [], { cwd: WORK, env: { ...process.env, DISPLAY, HOME }, detached: true, stdio: "ignore" });
      await new Promise((ok, no) => { p.on("error", () => no(new Error(`não achei o programa ${a.app}`))); p.on("spawn", ok); }); p.unref(); return;
    }
    case "video": return findVideos(String(a.query));
    case "window": return (await look())?.title ?? "";
    case "read": { if (!(await attach())) return ""; return String(await js("(document.body?.innerText ?? '').replace(/[ \\t]+/g, ' ').replace(/\\n\\s*\\n+/g, '\\n').slice(0, 6000)", 4000).catch(() => "")); }
    case "run": { const r = await exec(String(a.cmd), Math.min(Number(a.timeout_s ?? 60) * 1000, 120_000)); const output = `exit ${r.exitCode}\n${r.stdout.slice(-3000)}${r.stderr ? `\n[stderr] ${r.stderr.slice(-1500)}` : ""}`; if (r.exitCode !== 0) throw Object.assign(new Error(`comando saiu com ${r.exitCode}`), { output }); return output; }
    default: throw new Error(`ação desconhecida: ${a.do}`);
  }
}
let busy = Promise.resolve(); // one batch at a time: two never fight over the same mouse
function act(a) {
  const job = busy.then(async () => {
    const t0 = performance.now(), done = [];
    for (const x of (a.actions ?? []).slice(0, 20)) {
      if (owner.holding) { done.push({ ok: false, ms: 0, error: "o dono assumiu o controle" }); break; }
      const t = performance.now();
      try { const output = await step(x); done.push({ ok: true, ms: Math.round(performance.now() - t), ...(output ? { output } : {}) }); }
      catch (e) { done.push({ ok: false, ms: Math.round(performance.now() - t), error: String(e.message).slice(0, 300), ...(e.output ? { output: e.output } : {}) }); break; }
    }
    const last = a.actions?.[a.actions.length - 1]?.do;
    if (["click", "press", "back"].includes(last)) await settled(); // let the click show before looking
    const page = await look();
    const image = a.image ? await shot().then((i) => ({ mime: i.mime, data: i.data.toString("base64") })).catch(() => null) : null;
    return { done, page, image, ms: Math.round(performance.now() - t0) };
  });
  busy = job.catch(() => {});
  return job;
}

// ---------- the live view: noVNC page and its WebSocket, behind a short ticket ----------
function ticket(t) {
  const [exp, scope, sig] = String(t ?? "").split(".");
  if (!exp || !sig || !["watch", "control"].includes(scope) || Date.now() > Number(exp) || Number(exp) - Date.now() > 16 * 60_000) return null;
  return same(sig, mac(`${exp}.${scope}`)) ? scope : null;
}
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".woff": "font/woff", ".woff2": "font/woff2" };

function signedOk(req, body) {
  const h = req.headers["x-nomad-node"];
  if (typeof h !== "string") return false;
  const [ts, sig] = h.split(".");
  if (!ts || !sig || Math.abs(Date.now() - Number(ts)) > 60_000) return false;
  return same(sig, mac(`${ts}.${req.method}.${req.url}.${body}`));
}
const json = (res, code, v) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(v)); };

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://node");
  try {
    // live view page: the noVNC files are public open-source code and carry no secret; the video only flows
    // through /websockify with a valid ticket. Framed only by the NOMAD.
    if (req.method === "GET" && url.pathname.startsWith("/view/")) {
      const rel = url.pathname.slice("/view/".length) || "vnc.html";
      const file = normalize(join(NOVNC, rel));
      if (!file.startsWith(NOVNC) || !existsSync(file) || statSync(file).isDirectory()) return json(res, 404, { error: "não encontrado" });
      res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "private, max-age=300",
        "content-security-policy": `frame-ancestors ${ORIGINS || "'none'"}`, "referrer-policy": "no-referrer" });
      const f = createReadStream(file);
      f.on("error", () => res.destroy());
      return void f.pipe(res);
    }
    if (!url.pathname.startsWith("/api/")) return json(res, 404, { error: "não encontrado" });
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 30 * 1024 * 1024) return json(res, 413, { error: "grande demais" }); chunks.push(c); }
    const body = Buffer.concat(chunks).toString("utf8");
    if (!signedOk(req, body)) return json(res, 401, { error: "Assinatura inválida." });
    const a = body ? JSON.parse(body) : {};
    const kind = url.pathname.split("/")[2];
    if (limited(kind)) return json(res, 429, { error: "Muitas chamadas; espere um pouco." });
    const agentBlocked = () => { if (!owner.holding) return false; json(res, 409, { error: "O dono está no controle deste computador.", reason: "owner_control" }); return true; };

    switch (url.pathname) {
      case "/api/status": {
        const m = memory(), d = await disk();
        return json(res, 200, { ok: true, hostname: os.hostname(), arch: process.arch, cpus: os.cpus().length, cpu: cpuPercent(), load: os.loadavg(), memory: m, disk: d,
          uptime: Math.round(os.uptime()), owner, week: week(), version: 1 });
      }
      case "/api/screenshot": {
        const i = await shot();
        res.writeHead(200, { "content-type": i.mime, "cache-control": "no-store" }); return res.end(i.data);
      }
      case "/api/act": { if (agentBlocked()) return; return json(res, 200, await act(a)); }
      case "/api/screen": { const r = await run("xdotool", ["getdisplaygeometry"]); const [w, h] = r.stdout.trim().split(/\s+/).map(Number); return json(res, 200, { width: w, height: h }); }
      case "/api/files/list": { const dir = inWork(a.path); return json(res, 200, { path: dir.slice(WORK.length) || "/", entries: readdirSync(dir, { withFileTypes: true }).slice(0, 500).map((e) => ({ name: e.name, dir: e.isDirectory(), size: e.isFile() ? statSync(join(dir, e.name)).size : undefined })) }); }
      case "/api/files/write": { if (agentBlocked()) return; const f = inWork(a.path); mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, Buffer.from(String(a.base64 ?? ""), "base64")); return json(res, 200, { ok: true, bytes: statSync(f).size }); }
      case "/api/files/read": { const f = inWork(a.path); const st = statSync(f); if (st.size > 20 * 1024 * 1024) return json(res, 413, { error: "arquivo grande demais (máx. 20 MB)" }); return json(res, 200, { path: a.path, bytes: st.size, base64: readFileSync(f).toString("base64") }); }
      case "/api/control": { owner = { holding: !!a.owner, since: Date.now() }; return json(res, 200, { ok: true, owner }); }
      default: return json(res, 404, { error: "não encontrado" });
    }
  } catch (e) {
    console.error("[nomad-node]", req.method, url.pathname, e);
    if (!res.headersSent) json(res, e.status ?? 500, { error: String(e.message ?? e).slice(0, 300) }); else res.destroy();
  }
});
process.on("uncaughtException", (e) => console.error("[nomad-node] erro não tratado", e)); // one bad request never takes the machine's agent down

// WebSocket of the live view: the ticket's scope decides which VNC it reaches (watch = a view-only server)
server.on("upgrade", (req, sock, head) => {
  const url = new URL(req.url, "http://node");
  const scope = url.pathname === "/websockify" ? ticket(url.searchParams.get("t")) : null;
  if (!scope) { sock.end("HTTP/1.1 401 Unauthorized\r\n\r\n"); return; }
  const up = connect(WS[scope], "127.0.0.1", () => {
    const lines = [`GET /websockify HTTP/1.1`, ...Object.entries(req.headers).filter(([k]) => k !== "host").map(([k, v]) => `${k}: ${v}`), `host: 127.0.0.1:${WS[scope]}`, "", ""];
    up.write(lines.join("\r\n")); if (head?.length) up.write(head);
    sock.pipe(up).pipe(sock);
  });
  const end = () => { sock.destroy(); up.destroy(); };
  up.on("error", end); sock.on("error", end);
});

const HOST = conf.bind ?? "127.0.0.1";
server.listen(PORT, HOST, () => { console.log(`nomad-node ouvindo em ${HOST}:${PORT}`); if (conf.warm) startChrome().catch((e) => console.error("[nomad-node]", e.message)); });
export { mac, ticket };
