/**
 * NOMAD Pilot: operating INSIDE an app on the owner's Mac, one signed command at a time, without a model here.
 * The GPT (in the cloud) decides the steps; this file does each one the careful way and reports what macOS shows:
 *
 *   observe (Peekaboo `see`, accessibility tree, no screenshot) → find the target element → safety gate →
 *   act (Peekaboo click / set-value / type / press / scroll / menu) → observe again → check the change and the
 *   expected text → next step, or stop with the reason. The final observation goes back to the GPT.
 *
 * Ideas adapted from Freefall (MIT, see THIRD_PARTY_NOTICES.md): a mutating step that changes nothing is tried once
 * another way and then stops (no endless repetition); Return in a chat box, send shortcuts, typed line breaks and
 * buttons named Send/Delete/Pay ask the owner; password fields are never typed or read. Peekaboo (MIT) does the work.
 * The NOMAD cursor on screen (desktop.swift) is drawn only from the events this file prints for real actions.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const PILOT_LIMITS = { stepsPerCall: 12, waitMaxMs: 5000, elementsReturned: 90, textMax: 2000 };
const MUTATING = new Set(["click", "type", "set_value", "press", "scroll", "menu"]);
// Freefall's floor: a target whose own name is one of these asks the owner, whatever else is true
export const RISKY_NAME = /\b(enviar|envie|send|submit|submeter|publicar|publish|postar|post|tweet|excluir|delete|apagar|remover|remove|deletar|pagar|pay|payment|pagamento|comprar|buy|purchase|checkout|finalizar compra|assinar|sign|transferir|transfer|pix|confirmar pedido|place order)\b/i;
// Return in these sends (chat, mail, browsers' web forms); documents and editors are not here on purpose
const DOCUMENT_APPS = /^(notes|notas|textedit|pages|microsoft word|obsidian|bear|visual studio code|cursor|xcode|zed)$/i;
const TERMINALS = /^(terminal|iterm|iterm2|warp|alacritty|kitty|hyper|ghostty)$/i;
const SEND_COMBOS = new Set(["cmd+return", "cmd+enter", "cmd+shift+d"]);
const TEXT_ROLES = /textfield|textarea|text field|text area|searchfield|search field|combobox|combo box/i;
const SEARCH_LIKE = /search|pesquis|busca|buscar|address|endereço|url|enter address|search or enter/i;
const SECURE = /secure|password|senha/i;

const lc = (s) => String(s ?? "").toLowerCase();
const names = (el) => [el.label, el.title, el.description, el.identifier, el.help, el.role_description].filter(Boolean).map(String);
export const isSecure = (el) => SECURE.test(`${el.role ?? ""} ${el.ax_role ?? ""} ${el.role_description ?? ""}`) || /secure/i.test(String(el.subrole ?? ""));

/**
 * Safety gate for one step, before it runs. "deny": never (passwords, terminals). "confirm": only with the owner's
 * explicit yes for this exact call (the server signs `confirmed` after the approval). "allow": inside the session.
 */
export function gate(step, el, app, focused) {
  if (TERMINALS.test(app)) return { verdict: "deny", why: "Terminal não é pilotado pelo NOMAD." };
  if (el && isSecure(el) && (step.do === "type" || step.do === "set_value")) return { verdict: "deny", why: "Campo de senha: o NOMAD nunca digita nem lê senhas." };
  if ((step.do === "type" || step.do === "set_value") && /[\r\n]|\\[nr]/.test(step.text ?? "")) return { verdict: "confirm", why: "o texto tem quebra de linha (Enter pode enviar)" };
  if (step.do === "press") {
    const k = lc(step.keys).replace(/\s+/g, "");
    if (SEND_COMBOS.has(k)) return { verdict: "confirm", why: `${step.keys} costuma enviar` };
    if (/(^|\+)(return|enter)$/.test(k) && !DOCUMENT_APPS.test(app)) {
      const f = focused ?? el;
      const searchy = f && (/searchfield/i.test(`${f.role} ${f.ax_role}`) || names(f).some((n) => SEARCH_LIKE.test(n)));
      if (!searchy) return { verdict: "confirm", why: `Enter no ${app} pode enviar ou confirmar algo` };
    }
  }
  if (step.do === "click" && el && names(el).some((n) => RISKY_NAME.test(n))) return { verdict: "confirm", why: `o botão “${names(el)[0]}” envia, apaga, publica ou paga` };
  if (step.do === "menu" && RISKY_NAME.test(step.menu_path ?? "")) return { verdict: "confirm", why: `o menu “${step.menu_path}” envia, apaga, publica ou paga` };
  return { verdict: "allow" };
}

/** Peekaboo's JSON, whatever the envelope ({success,data} or bare). */
function parseSee(stdout) {
  let j; try { j = JSON.parse(stdout); } catch { return null; }
  const d = j?.data ?? j;
  if (!d || !Array.isArray(d.ui_elements)) return null;
  const ctx = d.coordinate_context ?? {};
  const lb = ctx.logical_bounds ?? ctx.logicalBounds ?? ctx.viewport?.logical_bounds ?? null;
  const origin = Array.isArray(lb) ? { x: lb[0]?.[0] ?? 0, y: lb[0]?.[1] ?? 0 } : lb && typeof lb === "object" ? { x: lb.x ?? lb.origin?.x ?? 0, y: lb.y ?? lb.origin?.y ?? 0 } : null;
  return { snapshot: d.snapshot_id ?? null, window: d.window_title ?? null, focused: d.focused_element ?? null, origin, elements: d.ui_elements, raw: d };
}
/** What changed between two observations: a short fingerprint of what the owner would see. */
const fingerprint = (o) => (o ? `${o.window}|${o.elements.map((e) => `${e.role}:${e.label ?? e.title ?? ""}=${isSecure(e) ? "*" : e.value ?? ""}`).join("|")}` : "");

/**
 * Finds the step's target in the current observation: an exact element id ("elem_12"), an AX identifier,
 * "role:label", or the visible name (exact first, then contains), preferring what can be acted on.
 */
export function findElement(obs, target) {
  if (!obs || !target) return null;
  const t = String(target).trim(), tl = lc(t);
  const els = obs.elements;
  let hit = els.find((e) => e.id === t) ?? els.find((e) => e.identifier && e.identifier === t);
  if (hit) return hit;
  const rl = t.match(/^([a-z ]+):(.+)$/i);
  if (rl) hit = els.find((e) => lc(e.role).includes(lc(rl[1]).trim()) && names(e).some((n) => lc(n) === lc(rl[2]).trim()));
  if (hit) return hit;
  const score = (e) => (e.is_actionable ? 2 : 0) + (e.is_enabled === false ? -3 : 0);
  const exact = els.filter((e) => names(e).some((n) => lc(n) === tl) || lc(e.value) === tl).sort((a, b) => score(b) - score(a));
  if (exact.length) return exact[0];
  const part = els.filter((e) => names(e).some((n) => lc(n).includes(tl))).sort((a, b) => score(b) - score(a));
  return part[0] ?? null;
}
/** The element's rectangle in global screen points, for the cursor on screen (null when not knowable). */
function globalRect(obs, el) {
  const b = el?.bounds; if (!b) return null;
  const o = obs.origin ?? { x: 0, y: 0 };
  return [Math.round(b.x + o.x), Math.round(b.y + o.y), Math.round(b.width), Math.round(b.height)];
}
/** What goes back to the GPT: the window, the focus and the elements that matter, never a password's value. */
export function summarize(obs) {
  if (!obs) return null;
  const keep = obs.elements.filter((e) => e.is_actionable || e.value || e.label || e.title).slice(0, PILOT_LIMITS.elementsReturned);
  return {
    window: obs.window, focused: obs.focused ? { role: obs.focused.role, title: obs.focused.title } : null,
    elements: keep.map((e) => ({ id: e.id, role: e.role, name: (e.label ?? e.title ?? e.description ?? "").slice(0, 80) || undefined,
      value: isSecure(e) ? "[protegido]" : e.value != null ? String(e.value).slice(0, 200) : undefined, actionable: e.is_actionable || undefined, enabled: e.is_enabled === false ? false : undefined })),
    total: obs.elements.length,
  };
}
const textOf = (obs) => (obs ? obs.elements.filter((e) => !isSecure(e)).map((e) => [e.value, e.label, e.title, e.description].filter(Boolean).join(" ")).join("\n") : "");

/**
 * Runs the steps. ctx: { pb, run, why, open, osascript, emit, confirmed }.
 * Returns { ok, text, data } with data = JSON { steps: [...], observation, stopped? }.
 */
export async function pilot(a, ctx) {
  const { pb, run, why, emit } = ctx;
  if (!pb) return { ok: false, text: "O NOMAD Pilot usa o Peekaboo, que o app NOMAD não encontrou neste Mac (Ajustes → Mac → Instalar Peekaboo)." };
  const app = String(a.app ?? "").trim();
  if (!app) return { ok: false, text: "Pilot sem app." };
  if (TERMINALS.test(app)) return { ok: false, text: "Terminal não é pilotado pelo NOMAD." };
  const fg = a.mode === "visible" ? ["--foreground"] : [];
  const steps = (a.steps ?? []).slice(0, PILOT_LIMITS.stepsPerCall);
  const log = [];
  emit({ kind: "start", app, goal: String(a.goal ?? "").slice(0, 120) });

  const see = async () => {
    const r = await run(pb, ["see", "--app", app, "--tree", "--no-screenshot", "--json", "--max-elements", "600"], 25_000);
    let o = r.code === 0 ? parseSee(r.stdout) : null;
    if (!o && /minimi[sz]ed|not found|no shareable|no window/i.test(`${r.stderr} ${r.stdout}`)) {
      // a minimized or hidden window cannot be read: bring it back once (the owner sees it come up), then read again
      await run(pb, ["window", "focus", "--app", app], 8000);
      const r2 = await run(pb, ["see", "--app", app, "--tree", "--no-screenshot", "--json", "--max-elements", "600"], 25_000);
      o = r2.code === 0 ? parseSee(r2.stdout) : null;
      if (!o) return { error: why(r2) };
    } else if (!o) return { error: why(r) };
    return o;
  };

  // the app must be open; "open" also brings it up when it was closed
  const running = await run(ctx.osascript, ["-e", `application ${JSON.stringify(app)} is running`], 5000);
  if (running.stdout.trim() !== "true" || steps[0]?.do === "open") {
    const o = await run(ctx.open, ["-a", app]);
    if (o.code !== 0) return { ok: false, text: `Não abri o ${app}: ${why(o)}` };
    await new Promise((ok) => setTimeout(ok, 900));
  }
  let obs = await see();
  if (obs.error) { emit({ kind: "end" }); return { ok: false, text: `Não consegui ler o ${app}: ${obs.error}` }; }
  emit({ kind: "look" });

  let stopped = null;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.do === "open") { log.push({ step: i + 1, do: "open", ok: true, result: `${app} aberto` }); continue; }
    if (s.do === "wait") { await new Promise((ok) => setTimeout(ok, Math.min(PILOT_LIMITS.waitMaxMs, Math.max(100, s.ms ?? 800)))); obs = (await see()); if (obs.error) { stopped = `leitura falhou: ${obs.error}`; break; } log.push({ step: i + 1, do: "wait", ok: true }); continue; }
    if (s.do === "read") {
      obs = await see(); if (obs.error) { stopped = `leitura falhou: ${obs.error}`; break; }
      const found = s.expect ? lc(textOf(obs)).includes(lc(s.expect)) : true;
      log.push({ step: i + 1, do: "read", ok: found, ...(s.expect ? { expect: s.expect, found } : {}) });
      if (!found) { stopped = `não encontrei “${s.expect}” na tela do ${app}`; break; }
      continue;
    }
    const el = s.target ? findElement(obs, s.target) : null;
    if (s.target && !el && s.do !== "press" && s.do !== "menu") { stopped = `não achei “${s.target}” no ${app} (veja os elementos devolvidos)`; log.push({ step: i + 1, do: s.do, target: s.target, ok: false, result: "alvo não encontrado" }); break; }
    const g = gate(s, el, app, obs.focused);
    if (g.verdict === "deny") { stopped = g.why; log.push({ step: i + 1, do: s.do, ok: false, result: g.why }); break; }
    if (g.verdict === "confirm" && !(ctx.confirmed ?? []).includes(i)) {
      stopped = `precisa da confirmação do dono: ${g.why}`;
      log.push({ step: i + 1, do: s.do, target: s.target, ok: false, needs_confirmation: true, why: g.why });
      break;
    }
    const rect = el ? globalRect(obs, el) : null;
    const name = el ? names(el)[0] ?? el.role : s.target ?? s.keys ?? s.menu_path ?? "";
    if (a.mode === "guide") {
      // orientation: the cursor shows where the owner should act; nothing is clicked or typed
      emit({ kind: "guide", rect, label: String(name).slice(0, 60) });
      await new Promise((ok) => setTimeout(ok, 2500));
      log.push({ step: i + 1, do: s.do, target: s.target, ok: !!rect, guided: true });
      continue;
    }
    emit({ kind: s.do === "type" || s.do === "set_value" ? "type" : s.do === "click" ? "click" : "act", rect, label: String(name).slice(0, 60) });
    const snap = obs.snapshot ? ["--snapshot", obs.snapshot] : ["--app", app];
    let r;
    const before = fingerprint(obs);
    const act = async (alt) => {
      switch (s.do) {
        case "click": return el ? run(pb, ["click", "--on", el.id, ...snap, ...(alt ? ["--foreground"] : fg), ...(s.double ? ["--double"] : [])]) : { code: 1, stdout: "", stderr: "sem alvo" };
        case "set_value": return run(pb, ["set-value", String(s.text ?? ""), "--on", el.id, ...snap]);
        case "type": {
          // Peekaboo types into the focused field: focus it first (background click), read again, then type
          if (el && !alt) {
            const c = await run(pb, ["click", "--on", el.id, ...snap, ...fg]);
            if (c.code !== 0) return c;
            const o2 = await see(); if (!o2.error) obs = o2;
            return run(pb, ["type", String(s.text ?? ""), ...(obs.snapshot ? ["--snapshot", obs.snapshot] : ["--app", app]), ...(s.clear ? ["--clear"] : []), ...fg]);
          }
          return run(pb, ["type", String(s.text ?? ""), "--app", app, "--foreground", ...(s.clear ? ["--clear"] : [])]);
        }
        case "press": return run(pb, ["press", String(s.keys ?? ""), "--app", app, ...(alt ? ["--foreground"] : fg)]);
        case "scroll": return run(pb, ["scroll", "--direction", s.direction ?? "down", "--amount", String(Math.min(20, s.amount ?? 3)), ...(el ? ["--on", el.id, ...snap] : ["--app", app, "--foreground"])]);
        case "menu": return run(pb, ["menu", "click", "--app", app, "--path", String(s.menu_path ?? "")]);
        default: return { code: 1, stdout: "", stderr: `passo desconhecido: ${s.do}` };
      }
    };
    r = await act(false);
    await new Promise((ok) => setTimeout(ok, 250));
    let after = await see();
    if (after.error) { stopped = `leitura depois do passo falhou: ${after.error}`; log.push({ step: i + 1, do: s.do, ok: r.code === 0, result: "sem leitura" }); break; }
    let changed = fingerprint(after) !== before;
    // refused or failed: Freefall's rule, one different try (foreground) and then stop instead of repeating.
    // A step that worked but changed nothing visible (an operator key, a field already right) is reported, not
    // retried: repeating a click is how a double send happens. The step's `expect` is what proves the goal.
    if (MUTATING.has(s.do) && r.code !== 0) {
      emit({ kind: "retry", rect, label: String(name).slice(0, 60) });
      obs = after;
      const r2 = await act(true);
      await new Promise((ok) => setTimeout(ok, 300));
      const after2 = await see();
      if (!after2.error) { changed = fingerprint(after2) !== before; after = after2; }
      if (r2.code === 0) r = r2;
    }
    obs = after;
    const expectOk = s.expect ? lc(textOf(obs)).includes(lc(s.expect)) : true;
    const entry = { step: i + 1, do: s.do, target: s.target ?? s.keys ?? s.menu_path, ok: r.code === 0 && expectOk, changed,
      ...(s.do === "type" || s.do === "set_value" ? { typed: `${String(s.text ?? "").length} caracteres` } : {}),
      ...(r.code !== 0 ? { result: why(r) } : {}), ...(s.expect ? { expect: s.expect, found: expectOk } : {}) };
    log.push(entry);
    if (r.code !== 0) { stopped = `o passo ${i + 1} falhou: ${why(r)}`; break; }
    if (!expectOk) { stopped = `depois do passo ${i + 1} não apareceu “${s.expect}”`; break; }
  }

  // an optional picture of the app window, when the brain asked for it (part of the session's authorization)
  let image;
  if (a.observe === "screenshot") {
    const shot = join(tmpdir(), `nomad-pilot-${process.pid}-${Date.now()}.png`);
    try {
      emit({ kind: "look" });
      const r = await run(pb, ["see", "--app", app, "--no-elements", "--json", "--path", shot], 25_000);
      if (r.code === 0 && existsSync(shot)) image = { mime: "image/png", data: readFileSync(shot).toString("base64") };
    } finally { rmSync(shot, { force: true }); }
  }
  emit({ kind: "end" });
  const done = log.filter((x) => x.ok).length;
  const result = { app, goal: a.goal, steps: log, stopped, observation: summarize(obs), screen_text: textOf(obs).slice(0, PILOT_LIMITS.textMax) };
  const text = stopped ? `Pilot no ${app}: ${done} de ${steps.length} passo(s); parou: ${stopped}.` : `Pilot no ${app}: ${done} de ${steps.length} passo(s) feitos e conferidos.`;
  return { ok: !stopped, text, data: JSON.stringify(result), ...(image ? { image } : {}) };
}
