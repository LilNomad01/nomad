"use client";
/**
 * NOMAD Desktop, page side. Only inside the native NOMAD app on the Mac (window.webkit.messageHandlers.nomadDesktop).
 * The page is only the carrier: it fetches the commands the server signed, hands them to the app (which checks the
 * signature and runs them) and posts back the answer the app signed. It looks for work only when the live stream
 * sees a change or beats every 30 s, which happens only while the owner is using the NOMAD, so the database sleeps
 * the rest of the time. "Manter pronto" (a choice in Ajustes → Mac) keeps a 20 s beat even with the window hidden.
 */
type Native = { postMessage(m: unknown): void };
export const native = (): Native | null => (typeof window !== "undefined" && (window as any).webkit?.messageHandlers?.nomadDesktop) || null;
// the app answers each message by id through window.__nomadDesktopReply([id, value, error])
const waiting = new Map<string, { ok: (v: any) => void; no: (e: Error) => void }>();
if (typeof window !== "undefined") (window as any).__nomadDesktopReply = ([id, value, error]: [string, any, string | null]) => {
  const w = waiting.get(id); if (!w) return;
  waiting.delete(id);
  if (error) w.no(new Error(error)); else w.ok(value);
};
export function callNative(m: Record<string, unknown>, timeoutMs = 60_000): Promise<any> {
  const n = native();
  if (!n) return Promise.reject(new Error("Só no app NOMAD do Mac."));
  const id = crypto.randomUUID();
  return new Promise((ok, no) => {
    // the pairing waits for the owner on the Mac: no time limit there
    const t = m.type === "pair" ? null : setTimeout(() => { waiting.delete(id); no(new Error("O app do Mac não respondeu.")); }, timeoutMs);
    waiting.set(id, { ok: (v) => { if (t) clearTimeout(t); ok(v); }, no: (e) => { if (t) clearTimeout(t); no(e); } });
    n.postMessage({ ...m, id });
  });
}
export type MacState = { paired: boolean; device_id: string | null; paused: boolean; ready: boolean; info?: Record<string, unknown>; native?: Record<string, unknown>; problem?: string };
const KEEP = "nomad-desktop-keep";
export const keepReady = () => { try { return localStorage.getItem(KEEP) === "1"; } catch { return false; } };
export const setKeepReady = (on: boolean) => { try { localStorage.setItem(KEEP, on ? "1" : "0"); } catch {} dispatchEvent(new Event("nomad-desktop-keep")); };

let busy = false, again = false, lastInfo = 0;
/** Collect and run what is waiting for this Mac. Never two at once; a call during a run triggers one more round. */
export async function pump() {
  if (!native()) return;
  if (busy) { again = true; return; }
  busy = true;
  try {
    const st: MacState = await callNative({ type: "status" });
    if (!st?.paired || !st.device_id) return;
    if (Date.now() - lastInfo > 10 * 60_000) { lastInfo = Date.now(); void report(st.device_id); }
    const r = await fetch(`/api/desktop/commands?device=${st.device_id}`, { cache: "no-store" });
    const out = await r.json().catch(() => ({}));
    if (out.unpaired) { await callNative({ type: "unpair" }); return; }
    if (out.interrupt?.length) await callNative({ type: "interrupt", ids: out.interrupt }).catch(() => {});
    for (const c of out.commands ?? []) {
      const ans = await callNative({ type: "run", payload: c.payload, sig: c.sig }).catch((e: Error) => ({ error: e.message }));
      if (ans?.body) await fetch("/api/desktop/result", { method: "POST", body: JSON.stringify({ device_id: st.device_id, body: ans.body, sig: ans.sig }) });
    }
  } catch { /* the next beat tries again */ }
  finally { busy = false; if (again) { again = false; void pump(); } }
}
/** While a command runs, a change on the server may be an interrupt ("para tudo" from the phone, the GPT's desktop_stop). */
async function watchInterrupt() {
  if (!busy || !native()) return;
  const st: MacState | null = await callNative({ type: "status" }, 5000).catch(() => null);
  if (!st?.device_id) return;
  const out = await fetch(`/api/desktop/commands?device=${st.device_id}&peek=1`, { cache: "no-store" }).then((x) => x.json()).catch(() => ({}));
  if (out.interrupt?.length) await callNative({ type: "interrupt", ids: out.interrupt }).catch(() => {});
}
/** What the app found on this Mac (executor, Node, Peekaboo, macOS permissions read by the app itself) → the panel and the GPT. */
export async function report(device?: string) {
  const st: MacState = await callNative({ type: "status", info: true }).catch(() => null);
  const id = device ?? st?.device_id;
  if (st && id) await fetch("/api/desktop/hello", { method: "POST", body: JSON.stringify({ device_id: id, info: { ...(st.info ?? {}), native: st.native ?? {} } }) }).catch(() => {});
  lastInfo = Date.now();
  return st;
}

/** Started once by the console. Does nothing outside the Mac app. */
export function startBridge() {
  if (!native()) return () => {};
  const live = () => { if (busy) void watchInterrupt(); void pump(); };
  // stopped on the Mac (menu or ⌥⌘.): the server stops too, so nothing waits to run later
  const stopped = (e: Event) => void fetch("/api/desktop/stop", { method: "POST", body: JSON.stringify({ paused: (e as CustomEvent).detail?.paused !== false, from: "mac" }) });
  let beat: ReturnType<typeof setInterval> | null = null;
  const keep = () => { if (beat) clearInterval(beat); beat = keepReady() ? setInterval(live, 20_000) : null; };
  addEventListener("nomad-live", live);
  addEventListener("nomad-desktop-paused", stopped);
  // Esc twice on the Mac (Freefall's kill switch): the app already killed the action; the server cancels the queue
  const interrupted = () => void fetch("/api/desktop/stop", { method: "POST", body: JSON.stringify({ interrupt: true, from: "mac-esc" }) });
  addEventListener("nomad-desktop-interrupt", interrupted);
  // the permissions may have changed in System Settings: tell the server when the window comes back
  const back = () => { if (document.visibilityState === "visible" && Date.now() - lastInfo > 15_000) void report(); };
  document.addEventListener("visibilitychange", back);
  addEventListener("nomad-desktop-keep", keep);
  keep(); void pump();
  return () => { removeEventListener("nomad-live", live); removeEventListener("nomad-desktop-paused", stopped); removeEventListener("nomad-desktop-interrupt", interrupted); document.removeEventListener("visibilitychange", back); removeEventListener("nomad-desktop-keep", keep); if (beat) clearInterval(beat); };
}

/** Pairing: the app asks the owner on the Mac itself, creates the secret, and the server keeps it sealed. */
export async function pairThisMac(): Promise<string> {
  const p = await callNative({ type: "pair" });
  if (!p?.secret) throw new Error(p?.error ?? "Pareamento cancelado no Mac.");
  const st: MacState = await callNative({ type: "status", info: true }).catch(() => null);
  const r = await fetch("/api/desktop/pair", { method: "POST", body: JSON.stringify({ secret: p.secret, name: p.name, info: { ...(st?.info ?? {}), native: st?.native ?? {} } }) }).then((x) => x.json());
  if (!r.device_id) throw new Error(r.error ?? "O servidor não aceitou o pareamento.");
  await callNative({ type: "paired", device_id: r.device_id });
  void pump();
  return r.name;
}
