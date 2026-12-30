#!/usr/bin/env node
// Fake Peekaboo for tests: records each call and answers like the real CLI (JSON on stdout, errors on stderr, exit code).
import { appendFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(process.env.FAKE_LOG, JSON.stringify({ bin: "peekaboo", args }) + "\n");
const has = (x) => args.includes(x);
const after = (x) => (args.includes(x) ? args[args.indexOf(x) + 1] : undefined);
if (has("--version")) { console.log("Peekaboo 4.9.12"); process.exit(0); }
if (args[0] === "permissions") { console.log(JSON.stringify({ accessibility: true, screenRecording: true })); process.exit(0); }
if (args[0] === "app" && args[1] === "list") { console.log(JSON.stringify({ apps: [{ name: "Safari", active: true }, { name: "Mail" }] })); process.exit(0); }
if ((args[0] === "app" && after("--to") === "Inexistente") || after("--app") === "Inexistente") { console.error(JSON.stringify({ error: { code: "APP_NOT_FOUND", message: "APP_NOT_FOUND: Inexistente" } })); process.exit(1); }
// --- a tiny simulated Mac for the NOMAD Pilot: Calculator and a Discord-like chat, state kept next to the log ---
import { existsSync, readFileSync } from "node:fs";
const UI = `${process.env.FAKE_LOG}.ui.json`;
const ui = () => (existsSync(UI) ? JSON.parse(readFileSync(UI, "utf8")) : { calc: { display: "0", acc: null, op: null, fresh: true }, chat: { draft: "", focused: false, sent: [] }, minimized: {} });
const saveUi = (u) => writeFileSync(UI, JSON.stringify(u));
const appOf = () => after("--app") ?? (after("--snapshot") ?? "").split("_").pop();
const B = (id, label, x, y) => ({ id, role: "button", ax_role: "AXButton", label, is_actionable: true, bounds: { x, y, width: 48, height: 48 } });
function elements(app, u) {
  if (/calc/i.test(app)) return [{ id: "elem_1", role: "text", ax_role: "AXStaticText", label: "Resultado", value: u.calc.display, is_actionable: false, bounds: { x: 10, y: 40, width: 210, height: 40 } },
    ...["0","1","2","3","4","5","6","7","8","9"].map((d, i) => B(`elem_d${d}`, d, 10 + (i % 4) * 54, 140 + Math.floor(i / 4) * 54)),
    B("elem_mul", "Multiplicar", 172, 187), B("elem_eq", "Igual", 172, 349), B("elem_ac", "Limpar Tudo", 64, 133)];
  if (/discord/i.test(app)) return [{ id: "elem_1", role: "textarea", ax_role: "AXTextArea", label: "Mensagem @Jr trovão", value: u.chat.draft, is_actionable: true, is_value_settable: false, bounds: { x: 300, y: 700, width: 600, height: 40 } },
    B("elem_2", "Enviar", 910, 700), { id: "elem_3", role: "textfield", ax_role: "AXSecureTextField", label: "Senha", value: "", is_actionable: true, bounds: { x: 0, y: 0, width: 10, height: 10 } }];
  return [{ id: "elem_1", role: "button", label: "OK", is_actionable: true, bounds: { x: 0, y: 0, width: 10, height: 10 } }];
}
if (args[0] === "see" && has("--tree")) {
  const app = after("--app"), u = ui();
  if (u.minimized[app]) { console.error("Desktop observation target was not found: window minimized"); process.exit(1); }
  console.log(JSON.stringify({ success: true, data: { snapshot_id: `ps1_${app}`, window_title: app, ui_elements: elements(app, u), coordinate_context: { logical_bounds: [[100, 50], [800, 600]] } } }));
  process.exit(0);
}
if (args[0] === "window" && args[1] === "focus") { const u = ui(); delete u.minimized[after("--app")]; saveUi(u); console.log("{}"); process.exit(0); }
if (args[0] === "click" && has("--on")) {
  const id = after("--on"), app = appOf(), u = ui();
  if (/calc/i.test(app)) {
    const c = u.calc, n = (x) => Number(x);
    if (id.startsWith("elem_d")) { const d = id.slice(6); c.display = c.fresh || c.display === "0" ? d : c.display + d; c.fresh = false; }
    else if (id === "elem_mul") { c.acc = n(c.display); c.op = "*"; c.fresh = true; }
    else if (id === "elem_eq" && c.op) { c.display = String(c.acc * n(c.display)); c.op = null; c.fresh = true; }
    else if (id === "elem_ac") Object.assign(c, { display: "0", acc: null, op: null, fresh: true });
  }
  if (/discord/i.test(app)) { if (id === "elem_1") u.chat.focused = true; if (id === "elem_2" && u.chat.draft) { u.chat.sent.push(u.chat.draft); u.chat.draft = ""; } }
  saveUi(u); console.log("{}"); process.exit(0);
}
if (args[0] === "type") {
  const app = appOf(), u = ui();
  if (/calc/i.test(app)) { for (const ch of args[1]) { if (/\d/.test(ch)) { u.calc.display = u.calc.fresh || u.calc.display === "0" ? ch : u.calc.display + ch; u.calc.fresh = false; } else if (ch === "*") { u.calc.acc = Number(u.calc.display); u.calc.op = "*"; u.calc.fresh = true; } else if (ch === "=") { u.calc.display = String(u.calc.acc * Number(u.calc.display)); u.calc.fresh = true; } } }
  if (/discord/i.test(app) && u.chat.focused) u.chat.draft = (has("--clear") ? "" : u.chat.draft) + args[1];
  saveUi(u); console.log("{}"); process.exit(0);
}
if (args[0] === "press" && /discord/i.test(after("--app") ?? "") && /return/i.test(args[1])) { const u = ui(); if (u.chat.draft) { u.chat.sent.push(u.chat.draft); u.chat.draft = ""; } saveUi(u); console.log("{}"); process.exit(0); }
if (args[0] === "see") {
  // a real 1x1 PNG, like a capture
  writeFileSync(after("--path"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  console.log(JSON.stringify(has("--no-elements") ? { ok: true } : { elements: [{ id: "B1", role: "button", label: "Enviar" }] }));
  process.exit(0);
}
console.log(JSON.stringify({ ok: true }));
