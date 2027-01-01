"use client";
// the last button pressed, so an action in flight can mark it busy (Safari does not focus buttons on click)
const lastPress: { el: Element | null; at: number } = { el: null, at: 0 };
if (typeof document !== "undefined") document.addEventListener("pointerdown", (e) => { lastPress.el = (e.target as Element | null)?.closest?.("button, [role=button]") ?? null; lastPress.at = Date.now(); }, true);
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { coreState, type CoreState } from "../lib/agent-state";
import { shouldFollowConsole } from "../lib/console-activity";
import { CORE_LABEL } from "./core";
import { Icon } from "./icons";
import { callNative, native, startBridge } from "./desktop";
import { presentationContext, presentationIntent, type PresentationLight } from "./stage";
import { Clock } from "./chrome";
import { Feed } from "./feed";
import { Call, callCamera } from "./call";
import { voiceApproval, type Held } from "../lib/voice-approval";
import { isImportantProactive } from "../lib/insights";
import { chime, isSpeaking, listen, logDiag, onVoiceStatus, speakText, stopSpeaking, voiceStatus, watchBargeIn, type HeardTiming, type VoiceStatus } from "./voice";
import { AppContext, type App, type Data } from "./ui";
import Agents from "./views/agents";
import Approvals from "./views/approvals";
import Automations from "./views/automations";
import Chat from "./views/chat";
import Command from "./views/command";
import Memory from "./views/memory";
import Operations from "./views/operations";
import Projects from "./views/projects";
import { Intelligence, Logs, Settings } from "./views/system";
import Proactive, { useProactiveNews } from "./views/proactive";
import { lsGet, lsSet } from "./store";
import { SceneBoundary, retryImport } from "./scene-boundary";
import { labBridge } from "./lab/bridge";
import { FOLLOW_MS, isEcho as isOwnWords, wakeGate } from "./wake";
import { desktopIntent } from "./desktop-intent";
import { loadGestures } from "./lab/load";

const ComputerPanel = dynamic(() => import("./computer-panel"), { ssr: false });
const NeuralMap = dynamic(() => import("./views/map"), { ssr: false, loading: () => <p className="page hint">Abrindo o Neural Map</p> });
// one import site per 3D module: the background load below and the views use the very same loader
const loadLab = () => import("./views/lab"), loadStage = () => import("./stage");
const Lab = dynamic(retryImport(loadLab), { ssr: false, loading: () => <p className="page hint">Abrindo o laboratório 3D</p> });
// the 3D table of a presentation directed by the brain (three.js loads only when one exists)
const Stage = dynamic(retryImport(() => loadStage().then((m) => m.Stage)), { ssr: false });
/**
 * The 3D code is fetched once the app is idle, so it is already in memory when the lab or a presentation opens:
 * a version published while this screen stays open (its code files replaced on the server) can no longer leave
 * the 3D views without their code in the middle of a conversation.
 */
let preloaded = false;
function preload3d() {
  if (preloaded) return; preloaded = true;
  const go = () => { void loadLab().catch(() => { preloaded = false; }); void loadStage().catch(() => { preloaded = false; }); void loadGestures().catch(() => {}); };
  const idle = (globalThis as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  if (idle) idle(go, { timeout: 4000 }); else setTimeout(go, 1500);
}
const VIEWS = ["Command Center", "Conversa", "Neural Map", "Autônoma", "Atividade", "Agentes", "Operações", "Aprovações", "Projetos", "Laboratório 3D", "Memória", "Automações", "Inteligência", "Registros", "Ajustes"] as const;
// what stays on the phone's tab bar; the rest sits behind "Mais"
const TABS: readonly string[] = ["Command Center", "Conversa", "Neural Map", "Aprovações"];
type View = (typeof VIEWS)[number];
const FOOT: readonly string[] = ["Inteligência", "Registros", "Ajustes"];

export default function Console() {
  const [data, setData] = useState<Data>(null);
  const [view, setView] = useState<View>("Command Center");
  const [focus, setFocus] = useState("");
  const [error, setError] = useState("");
  const [palette, setPalette] = useState(false);
  const [more, setMore] = useState(false);
  const [side, setSide] = useState<"open" | "closed">(() => { try { return lsGet("nomad-side") === "closed" ? "closed" : "open"; } catch { return "open"; } });
  const [immersive, setImmersive] = useState(false);
  useEffect(() => { try { lsSet("nomad-side", side); } catch {} }, [side]);
  const [faceLock, setFaceLock] = useState(false);
  const lock = useCallback(async () => { await fetch("/api/login", { method: "DELETE" }); location.reload(); }, []);
  // NOMAD Desktop: only inside the Mac app; carries signed commands while the NOMAD is in use
  useEffect(() => startBridge(), []);
  useEffect(() => { fetch("/api/face").then((r) => r.json()).then((r) => setFaceLock(!!r.enrolled)).catch(() => {}); }, []);
  // with face unlock on this device, getting back in is quick, so 15 idle minutes lock it, also across closing and reopening
  useEffect(() => {
    if (!faceLock) return;
    const KEY = "nomad-active";
    const read = () => { try { return Number(lsGet(KEY)) || Date.now(); } catch { return Date.now(); } };
    let last = read(), saved = 0;
    const idle = () => Date.now() - last > 15 * 60_000;
    const touch = () => {
      if (idle()) return void lock(); // first movement after the Mac slept must not count as activity
      last = Date.now();
      if (last - saved > 10_000) { saved = last; try { lsSet(KEY, String(last)); } catch {} }
    };
    const events = ["pointerdown", "pointermove", "keydown"] as const;
    touch();
    events.forEach((e) => addEventListener(e, touch, { passive: true }));
    const timer = setInterval(() => { if (idle()) void lock(); }, 20_000);
    return () => { clearInterval(timer); events.forEach((e) => removeEventListener(e, touch)); };
  }, [faceLock, lock]);
  const [speak, setSpeak] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(""), 12_000); return () => clearTimeout(t); }, [notice]);
  const held = useRef<Held>(null);
  const dataRef = useRef<any>(null);
  const [speaking, setSpeaking] = useState(false);
  const query = useRef("");
  const spoken = useRef("");
  const busy = useRef(false);
  dataRef.current = data;
  busy.current = !!data && (data.tasks.some((t: any) => t.status === "running") || data.requests.some((r: any) => r.status === "thinking" || r.status === "pending"));

  // one state read at a time: a burst of change notices becomes one read now and at most one right after,
  // and an older answer can never overwrite a newer one
  const loading = useRef<Promise<void> | null>(null), again = useRef(false), stamp = useRef(0);
  const reload = useCallback(async (q?: string): Promise<void> => {
    if (q !== undefined) query.current = q;
    if (loading.current) { again.current = true; return loading.current; }
    const mine = ++stamp.current;
    loading.current = (async () => {
      try {
        const res = await fetch(`/api/state?q=${encodeURIComponent(query.current)}`);
        if (res.status === 401) return location.reload();
        if (!res.ok) return setError((await res.json().catch(() => ({})))?.error ?? `Não consegui ler o estado do sistema (erro ${res.status}).`);
        const next = await res.json();
        if (mine === stamp.current) { setData(next); setError((e) => (e.startsWith("Sem conexão") || e.startsWith("Não consegui") ? "" : e)); }
      } catch { setError("Sem conexão com o servidor. Tentando de novo…"); }
    })();
    await loading.current;
    loading.current = null;
    if (again.current) { again.current = false; return reload(); }
  }, []);

  useEffect(() => {
    void reload();
    let es: EventSource | null = null, touched = Date.now();
    const close = () => { es?.close(); es = null; };
    // live updates only while someone is looking or work is in progress, so the server and database can sleep
    const sync = () => {
      const awake = shouldFollowConsole(document.hidden, busy.current, touched, Date.now());
      if (!awake) return close();
      if (!es) { es = new EventSource("/api/stream"); es.addEventListener("change", () => { void reload(); dispatchEvent(new Event("nomad-live")); }); }
    };
    const touch = () => { touched = Date.now(); if (!es && !document.hidden) { void reload(); sync(); } };
    const visible = () => { document.documentElement.dataset.hidden = String(document.hidden); return document.hidden ? close() : touch(); };
    const events = ["pointerdown", "keydown", "wheel", "touchstart", "focus", "nomad-touch"] as const;
    events.forEach((e) => addEventListener(e, touch, { passive: true }));
    document.addEventListener("visibilitychange", visible);
    sync();
    // states such as "no recent communication" change with time, not only with writes
    const timer = setInterval(() => { sync(); if (es) { void reload(); dispatchEvent(new Event("nomad-live")); } }, 30_000);
    return () => { close(); clearInterval(timer); events.forEach((e) => removeEventListener(e, touch)); document.removeEventListener("visibilitychange", visible); };
  }, [reload]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); }
      else if (mod && e.key === "\\") { e.preventDefault(); setSide((s) => (s === "open" ? "closed" : "open")); }
      else if (mod && e.key === ".") { e.preventDefault(); setImmersive((v) => !v); }
      else if (e.key === "Escape") setImmersive(false);
      // ⌘1…⌘9 jump between sections, like a native Mac app
      else if (mod && /^[1-9]$/.test(e.key)) { const v = VIEWS[Number(e.key) - 1]; if (v) { e.preventDefault(); setView(v); setFocus(""); } }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  // voice: ElevenLabs out, device recognition in; "talk" is hands-free conversation (listen, send, speak, listen)
  const [listening, setListening] = useState(false);
  // the core leans in while you type: it shows attention, not invented work
  const [typing, setTyping] = useState(false);
  useEffect(() => { let t: ReturnType<typeof setTimeout>; const on = () => { setTyping(true); clearTimeout(t); t = setTimeout(() => setTyping(false), 1600); }; addEventListener("nomad-typing", on); return () => { removeEventListener("nomad-typing", on); clearTimeout(t); }; }, []);
  const [talk, setTalkState] = useState(false);
  const talkRef = useRef(false);
  const stopRec = useRef<() => void>(() => {});
  const stop = useCallback(() => { stopSpeaking(); setSpeaking(false); }, []);
  // the call screen shows the real step: opening the microphone, listening, hearing words, closing the turn, stalled
  const [heard, setHeard] = useState(""), [phase, setPhase] = useState<string>(""), [turnStatus, setTurnStatus] = useState("");
  const dictate = useCallback((onText: (t: string, final: boolean, heard?: HeardTiming) => void, onEnd?: () => void, quiet = false, endAfterMs?: number) => {
    stopSpeaking(); setSpeaking(false); setListening(true); setHeard(""); setTurnStatus("");
    let failed = false; // a refused microphone must not be reopened in a loop (a stalled recognizer may)
    stopRec.current = listen({ partial: (t) => { setHeard(t); onText(t, false); }, final: (t, heard) => onText(t, true, heard), end: () => { setListening(false); if (!failed) onEnd?.(); },
      error: (m, retry) => { failed = !retry; setError(m); }, phase: setPhase }, { quiet, endAfterMs });
  }, []);
  // the system's speech recognition stops and restarts by itself every few seconds; in an open conversation the buttons
  // show the conversation's state (microphone open), not each of those restarts, so they do not blink
  const [recent, setRecent] = useState(false);
  useEffect(() => { if (listening) { setRecent(true); return; } const t = setTimeout(() => setRecent(false), 2500); return () => clearTimeout(t); }, [listening]);
  const stopListening = useCallback(() => { stopRec.current(); setListening(false); }, []);
  const mine = useRef(new Set<string>());
  const pendingTurn = useRef<string | null>(null);
  const lastSpoken = useRef<{ text: string; at: number } | null>(null);
  const lastTurn = useRef<{ text: string; nonce: string; at: number } | null>(null);
  const sendText = useRef<(t: string) => void | Promise<void>>(() => {});
  const [calling, setCalling] = useState(false);
  const [closedStage, setClosedStage] = useState<string | null>(null);
  // one call turn, measured for real: speech end → sent → the request's own server times → reply on screen → first audio
  const turn = useRef<{ id?: string; heard?: HeardTiming; sentAt?: number; posted?: number; replyAt?: number } | null>(null);
  // a call is an open line: the microphone keeps listening by itself until you mute it.
  // It pauses only while the NOMAD thinks or talks (and resumes after), so nothing you say is sent twice.
  const [muted, setMutedState] = useState(false);
  const mutedRef = useRef(false), waiting = useRef(false), restarts = useRef(0);
  /** The tail of the NOMAD's own voice, heard by the microphone right after it spoke: same words, a few seconds later. */
  const isEcho = (t: string) => {
    const last = lastSpoken.current; if (!last || Date.now() - last.at > FOLLOW_MS) return false; // as long as the follow-up (OpenUltron: 20 s)
    const norm = (x: string) => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
    const heard = norm(t), said = norm(last.text);
    return (heard.split(" ").length >= 3 && said.includes(heard)) || isOwnWords(t, [last.text]);
  };
  // the wake word: after a short follow-up the line only takes sentences with "NOMAD" in them (switchable)
  const [wake, setWakeState] = useState(() => lsGet("nomad-wake") !== "off");
  const wakeRef = useRef(wake); wakeRef.current = wake;
  const followUntil = useRef(0);
  const [awake, setAwake] = useState(true);
  const awakeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const follow = useCallback(() => {
    followUntil.current = Date.now() + FOLLOW_MS; setAwake(true);
    clearTimeout(awakeTimer.current); awakeTimer.current = setTimeout(() => setAwake(false), FOLLOW_MS);
  }, []);
  const setWake = useCallback((on: boolean) => { lsSet("nomad-wake", on ? "on" : "off"); setWakeState(on); if (!on) setAwake(true); }, []);
  const handsFree = useCallback((quiet = false) => {
    if (!talkRef.current || mutedRef.current || waiting.current) return;
    let heardSomething = false;
    dictate((t, final, heard) => {
      if (final && t && isEcho(t)) { logDiag(`Eco da própria voz ignorado: "${t.slice(0, 60)}"`); return; }
      if (final && t) {
        const g = wakeGate(t, { required: wakeRef.current, followUntil: followUntil.current, now: Date.now() });
        if (!g.take) { logDiag(`Ignorado (${g.why}): "${t.slice(0, 60)}"`); return; }
        // every sentence taken keeps the conversation open (the name is needed only after a real pause)
        follow();
        // only the name: it answers with a short sound and keeps listening for the order
        if (!g.text) { chime("listen"); return; }
        t = g.text;
      }
      if (final && t) {
        heardSomething = true; restarts.current = 0; waiting.current = true;
        turn.current = { heard }; void sendText.current(t);
        // if no answer comes back, the line opens again instead of staying silent forever
        setTimeout(() => { if (waiting.current) { waiting.current = false; handsFreeRef.current(true); } }, 60_000);
      }
    }, () => {
      // the recognizer closed on silence: open it again, quietly (no chime every few seconds)
      if (!heardSomething && talkRef.current && !mutedRef.current && !waiting.current && restarts.current++ < 400) setTimeout(() => handsFreeRef.current(true), 250);
    }, quiet, 650);
  }, [dictate]);
  const handsFreeRef = useRef(handsFree); handsFreeRef.current = handsFree;
  useEffect(() => {
    const on = (e: Event) => {
      if (!talkRef.current || mutedRef.current) return;
      if ((e as CustomEvent).detail?.on) {
        stopRec.current(); setListening(false);
        bargeIn.current(); bargeIn.current = watchBargeIn(() => { loadStage().then((m) => m.stageControl.director?.pause()); handsFreeRef.current(true); });
      } else {
        bargeIn.current(); bargeIn.current = () => {};
        // a reply that interrupted the narration keeps the floor; otherwise the line opens again
        setTimeout(() => { if (talkRef.current && !mutedRef.current && !waiting.current && !isSpeaking()) handsFreeRef.current(true); }, 120);
      }
    };
    addEventListener("nomad-presenting", on);
    return () => removeEventListener("nomad-presenting", on);
  }, []);
  useEffect(() => {
    const back = () => {
      if (document.hidden || !talkRef.current || mutedRef.current || waiting.current || isSpeaking()) return;
      restarts.current = 0; setTimeout(() => { if (talkRef.current && !mutedRef.current && !waiting.current && !isSpeaking()) handsFreeRef.current(true); }, 300);
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  const bargeIn = useRef<() => void>(() => {});
  const say = useCallback((text: string) => {
    lastSpoken.current = { text: text.toLowerCase(), at: Date.now() };
    setSpeaking(true); setTurnStatus(""); follow();
    const measured = turn.current?.replyAt ? turn.current : null;
    turn.current = null;
    // in a call your voice cuts the answer off, like on a phone
    bargeIn.current();
    waiting.current = false;
    // talking over the NOMAD needs no name (it is mid-conversation), as in OpenUltron
    if (talkRef.current && !mutedRef.current) bargeIn.current = watchBargeIn(() => { stopSpeaking(); setSpeaking(false); follow(); handsFree(true); });
    const speakStart = performance.now();
    void speakText(text, () => { if (lastSpoken.current) lastSpoken.current.at = Date.now(); follow(); bargeIn.current(); bargeIn.current = () => {}; setSpeaking(false); handsFree(true); }, (t) => {
      if (!measured?.id || !measured.heard) return;
      const h = measured.heard;
      void fetch("/api/voice/metrics", { method: "POST", body: JSON.stringify({
        request_id: measured.id, provider: t.provider, streamed: t.streamed,
        // the recognizer closes the turn after a pause: from the last words heard to that moment
        end_of_speech_ms: h.lastPartialAt ? Math.round(h.endAt - h.lastPartialAt) : null,
        send_ms: measured.sentAt ? Math.round(measured.sentAt - h.endAt) : null,
        reply_seen_ms: measured.replyAt && measured.posted ? Math.round(measured.replyAt - measured.posted) : null,
        tts_first_byte_ms: t.firstByteMs, play_ms: t.playMs,
        total_ms: t.playMs !== null ? Math.round(speakStart + t.playMs - h.endAt) : null,
      }) }).catch(() => {});
    });
  }, [handsFree]);
  const [voiceInfo, setVoiceInfo] = useState<VoiceStatus>(voiceStatus());
  useEffect(() => onVoiceStatus(setVoiceInfo), []);
  const setTalk = useCallback((v: boolean) => {
    talkRef.current = v; setTalkState(v); setSpeak(v || speak);
    if (v) { mutedRef.current = false; setMutedState(false); waiting.current = false; restarts.current = 0; follow(); handsFree(); }
    else { waiting.current = false; stopListening(); bargeIn.current(); bargeIn.current = () => {}; stop(); }
  }, [handsFree, stopListening, stop, speak]);
  /** The microphone button in a call: mute stops listening; unmute opens the line again. */
  const setMuted = useCallback((m: boolean) => {
    mutedRef.current = m; setMutedState(m);
    // turning the microphone back on is the owner's attention: the follow-up opens (no "NOMAD" needed right away)
    if (m) { stopListening(); bargeIn.current(); } else { waiting.current = false; restarts.current = 0; follow(); handsFree(); }
  }, [stopListening, handsFree, follow]);
  useEffect(() => {
    const last = data?.chat.at(-1);
    if (!last) return;
    if (spoken.current && spoken.current !== last.id && last.role !== "user") {
      if (turn.current?.id && !turn.current.replyAt) turn.current.replyAt = performance.now();
      chime("reply"); if (speak || talkRef.current) say(last.content);
    }
    spoken.current = last.id;
  }, [data, speak, say]);

  // important autonomous findings are spoken while the app is open, like an assistant that thinks and speaks up.
  // Important = the agent marked it urgent, it reports a problem, or the GPT turned it into a task. Each one once.
  const opened = useRef(Date.now()), alerted = useRef(new Set<string>());
  useEffect(() => {
    if (!data?.proactive) return;
    let on = true; try { on = lsGet("nomad-speak-alerts") !== "0"; } catch {}
    const name = (slug: string) => data.agents.find((a: any) => a.slug === slug)?.name ?? slug;
    for (const m of data.proactive as any[]) {
      if (!m.status || m.kind === "coordinator_reply" || alerted.current.has(m.id)) continue;
      if (!isImportantProactive(m)) continue;
      alerted.current.add(m.id);
      // only what arrived (or was decided) since the app opened; old history stays silent
      if (Math.max(new Date(m.createdAt).getTime(), m.processedAt ? new Date(m.processedAt).getTime() : 0) < opened.current || !on) continue;
      const first = (t: string) => (t.replace(/^Pensamento proativo d[ao] [^:]+:\s*/i, "").match(/^[\s\S]{10,220}?[.!?](\s|$)/)?.[0] ?? t.slice(0, 200)).trim();
      const line = `${name(m.fromAgent)} ${m.kind === "problem" ? "avisou de um problema" : "trouxe algo importante"}: ${first(m.body)}${m.coordinatorReply ? ` Minha decisão: ${first(m.coordinatorReply)}` : ""}`;
      chime("reply");
      // in a call the line is open: pause listening so it does not hear itself, then the line reopens after it speaks
      if (!speaking && !waiting.current) { if (listening) stopListening(); say(line); }
      break; // one at a time; the next one is spoken on a later update
    }
  }, [data?.proactive]); // eslint-disable-line react-hooks/exhaustive-deps

  const app = useMemo<Omit<App, "data">>(() => ({
    focus, reload, fail: setError, faceChanged: setFaceLock,
    voice: { wake, setWake, awake: !wake || awake, listening: listening || (talk && recent && !muted && !speaking), speaking, talk, setTalk, dictate, stopListening, say, stop, info: voiceInfo, muted, setMuted, heard, phase, turnStatus, setTurnStatus },
    go: (v, f = "") => { setFocus(f); setView(v as View); setPalette(false); setMore(false); },
    act: async (body) => {
      setError("");
      // the click answers at once (pressed look + progress cursor); the screen refreshes in the background, not before
      const root = document.documentElement; root.dataset.acting = String(Number(root.dataset.acting ?? 0) + 1);
      const pressed = lastPress.el && Date.now() - lastPress.at < 800 ? lastPress.el : null; // the button you just pressed: busy until done, so no double send
      pressed?.setAttribute("aria-busy", "true");
      try {
        const res = await fetch("/api/actions", { method: "POST", body: JSON.stringify(body) });
        const out = await res.json();
        if (!res.ok) setError(out.error);
        void reload();
        return res.ok ? out : null;
      } catch { setError("Sem conexão com o servidor."); return null; }
      finally { pressed?.removeAttribute("aria-busy"); const n = Number(root.dataset.acting ?? 1) - 1; if (n > 0) root.dataset.acting = String(n); else delete root.dataset.acting; }
    },
    send: async (form) => {
      setError("");
      const said0 = String(form.get("message") ?? "");
      if (dataRef.current?.presentation) {
        const did = !form.getAll("files").length && said0 ? presentationIntent(said0) : null;
        if (did) { chime("send"); waiting.current = false; if (talkRef.current) setTimeout(() => handsFreeRef.current(true), 300); return true; }
        const ctx = presentationContext(); if (ctx) form.set("spatial", ctx);
      }
      // a plain order for the Mac or the app ("abre o Spotify", "próxima música", "abre o laboratório 3D"): done at once
      const desk = !dataRef.current?.presentation && said0 && !form.getAll("files").length ? desktopIntent(said0) : null;
      if (desk && desk.kind !== "cloud") { // the cloud computer is ordered through the server (/api/chat), not this Mac
        waiting.current = false;
        if (desk.kind === "view") { setView(desk.view as View); chime("done"); follow(); }
        else if (desk.kind === "stop") {
          // "para tudo": the action running on the Mac is killed now (same as Esc twice on the Mac); control stays on
          if (native()) void callNative({ type: "interrupt" }).catch(() => {});
          const r = await fetch("/api/desktop/stop", { method: "POST", body: JSON.stringify({ interrupt: true, from: form.get("voice") === "1" ? "voz" : "texto" }) }).then((x) => x.json()).catch(() => ({ error: "Sem conexão com o NOMAD." }));
          const text = r.error ? r.error : r.interrupted ? `Interrompi ${r.interrupted === 1 ? "a ação" : `${r.interrupted} ações`} no Mac.` : "Nada estava rodando no Mac.";
          chime(r.error ? "error" : "done"); follow(); setNotice(text);
          if (talkRef.current && r.error) { say(text); return true; }
        } else if (desk.kind === "pilot") {
          // done INSIDE the app by the NOMAD Pilot; the answer is what the app's own screen shows afterwards
          setNotice("Fazendo no Mac…");
          const r = await fetch("/api/desktop/pilot", { method: "POST", body: JSON.stringify(desk.input) }).then((x) => x.json()).catch(() => ({ ok: false, result: "Sem conexão com o NOMAD." }));
          const text = r.ok ? desk.say : (r.result ?? "O Mac não respondeu.");
          chime(r.ok ? "done" : "error"); follow(); setNotice(text);
          if (talkRef.current || form.get("voice") === "1") say(text);
        } else {
          const r = await fetch("/api/desktop/action", { method: "POST", body: JSON.stringify(desk.input) }).then((x) => x.json()).catch(() => ({ ok: false, result: "Sem conexão com o NOMAD." }));
          // success is a short sound; a refusal (Mac offline, category off, approval needed) is said, never hidden
          if (r.ok) { chime("done"); follow(); setNotice(desk.say); }
          else { chime("error"); setNotice(r.result); if (talkRef.current) { say(r.result); return true; } }
        }
        if (talkRef.current) setTimeout(() => handsFreeRef.current(true), 250);
        return true;
      }
      if (dataRef.current?.presentation) { /* handled above */ } else if (labBridge.intent && said0 && !form.getAll("files").length) {
        // the 3D lab is open: a plain command is done on the spot; anything else goes to the brain with the real scene
        const did = labBridge.intent(said0);
        if (did) { chime("done"); follow(); waiting.current = false; if (talkRef.current) setTimeout(() => handsFreeRef.current(true), 250); return true; }
        const ctx = labBridge.context?.(); if (ctx) form.set("spatial", ctx);
      }
      // "aprova", "recusa a segunda", "confirmo": decided here, at once, without waking the brain
      const said = form.get("message");
      // the NOMAD's own voice picked up by the mic ("posso enviar?") is never taken as your approval
      const echo = typeof said === "string" && !!lastSpoken.current && Date.now() - lastSpoken.current.at < 15_000 && lastSpoken.current.text.includes(said.toLowerCase().trim());
      if (typeof said === "string" && !echo && !form.getAll("files").length && dataRef.current) {
        const out = voiceApproval(said, dataRef.current.approvals ?? [], held.current);
        if (out.kind !== "none") {
          if (out.kind === "say") held.current = out.hold === undefined ? held.current : out.hold;
          else {
            held.current = null;
            for (const id of out.ids) await fetch("/api/actions", { method: "POST", body: JSON.stringify({ type: "approval", id, approve: out.approve, via: form.get("voice") === "1" ? "voice" : "chat" }) }).catch(() => null);
            void reload();
          }
          waiting.current = false;
          setNotice(out.text);
          if (talkRef.current || form.get("voice") === "1" || speak) say(out.text);
          return true;
        }
      }
      // the message shows in the conversation at once; the server's copy replaces it on the next update
      const text = String(said ?? "").trim();
      const local = `local-${String(form.get("nonce") ?? Math.random())}`;
      if (text) setData((d: Data) => (d ? { ...d, chat: [...d.chat, { id: local, role: "user", content: text, createdAt: new Date().toISOString(), channel: form.get("voice") === "1" ? "voice" : "app", local: true }] } : d));
      const unshow = () => setData((d: Data) => (d ? { ...d, chat: d.chat.filter((m: any) => m.id !== local) } : d));
      try {
        // a dropped connection is retried once with the same form, so the same turn id: never a second request
        const res = await fetch("/api/chat", { method: "POST", body: form }).catch(() => new Promise((r) => setTimeout(r, 800)).then(() => fetch("/api/chat", { method: "POST", body: form })));
        const out = await res.json();
        if (!res.ok) { unshow(); setError(out.error); return false; }
        if (form.get("voice") === "1" && turn.current && !turn.current.id) { turn.current.id = out.id; turn.current.sentAt = performance.now(); turn.current.posted = performance.now(); }
        if (out.local) { chime(out.ok ? "done" : "error"); waiting.current = false; if (form.get("voice") === "1") say(out.result); }
        if (out.id) mine.current.add(out.id); // the moment its answer shows on this screen is measured (once)
        void reload(); // the box is free right away; the conversation refreshes in the background
        return true;
      } catch { unshow(); setError("Sem conexão com o servidor. Seu texto continua aqui."); return false; }
    },
  }), [focus, reload, listening, recent, speaking, talk, setTalk, dictate, stopListening, say, stop, voiceInfo, muted, setMuted, heard, phase, turnStatus]);
  // "Apresentação da resposta": when the answer to a request sent from this screen first appears, report it once
  useEffect(() => {
    for (const m of data?.chat ?? []) {
      if (m.role !== "nomad" || !m.requestId || !mine.current.has(m.requestId)) continue;
      mine.current.delete(m.requestId);
      void fetch("/api/chat/seen", { method: "POST", body: JSON.stringify({ request_id: m.requestId }) }).catch(() => null);
    }
  }, [data?.chat]);
  sendText.current = async (t: string) => {
    // the recognizer sometimes hands the same final text twice: within 2.5 s it is the same turn (same id), later it is you repeating
    const prev = lastTurn.current, sameTurn = prev && prev.text === t.trim() && Date.now() - prev.at < 2500;
    const nonce = sameTurn ? prev!.nonce : crypto.randomUUID();
    lastTurn.current = { text: t.trim(), nonce, at: Date.now() };
    if (sameTurn) return;
    const f = new FormData(); f.set("message", t); f.set("nonce", nonce);
    if (talkRef.current) f.set("voice", "1");
    if (talkRef.current && pendingTurn.current) f.set("replaces", pendingTurn.current);
    dispatchEvent(new Event("nomad-touch")); // keeps live updates open while you talk without touching the screen
    const shot = await callCamera.grab(); // in a call with the camera on, the NOMAD sees what you see
    if (shot) f.append("files", new File([shot], `camera-${Date.now()}.jpg`, { type: "image/jpeg" }));
    chime("send");
    if (talkRef.current) setTurnStatus("");
    await app.send(f);
    // in a call, ask for the answer directly (a tiny query every 350 ms) and speak the moment it exists
    const id = talkRef.current ? turn.current?.id : undefined;
    if (!id) { if (talkRef.current) setTurnStatus(""); return; }
    const sentAt = Date.now();
    // if the answer is not there in under a second, a short "deixa eu ver" fills the silence, as a person would
    let took = false, warned = false;
    for (let i = 0; i < 260 && talkRef.current && turn.current?.id === id; i++) {
      await new Promise((r) => setTimeout(r, 350));
      const out = await fetch(`/api/chat/reply?id=${id}`).then((r) => r.json()).catch(() => null);
      // the call shows plain states; the technical detail lives in Settings → Diagnóstico
      if (!out) { if (i > 8) setTurnStatus("Sem conexão"); continue; }
      if (out.status === "thinking") {
        if (!took) { took = true; logDiag(`Fala assumida por ${out.claimedBy ?? "?"} após ${((Date.now() - sentAt) / 1000).toFixed(1)} s`); }
        pendingTurn.current = null; setTurnStatus("Pensando"); continue;
      }
      if (out.status === "pending") {
        pendingTurn.current = id; // a next sentence while this one waits replaces it (one run on the whole sentence)
        const d = dataRef.current, waited = Date.now() - sentAt;
        const noBrain = d && !d.engine?.cloudBrain && !(d.engine?.localBrain && d.engine?.online);
        // a real unavailability is said once, plainly; otherwise just "Aguardando" (never "Pensando" before a brain took it)
        if (noBrain && waited > 3000 && !warned) { warned = true; logDiag("Nenhum GPT na nuvem inscrito: ninguém assume as falas. Ajustes → Cérebro na nuvem."); }
        setTurnStatus(noBrain && waited > 3000 ? "Sem cérebro disponível agora" : "Aguardando");
        continue;
      }
      pendingTurn.current = null;
      setTurnStatus("");
      if (out.reply && spoken.current !== out.reply.id) {
        spoken.current = out.reply.id;
        if (!turn.current.replyAt) turn.current.replyAt = performance.now();
        chime("reply"); say(out.reply.content);
      } else if (out.status === "failed" || out.status === "cancelled") {
        say(out.status === "failed" ? "Não consegui responder agora. O motivo está na tela." : "Pedido cancelado.");
      }
      void reload();
      return;
    }
  };

  // a screen left open across a publish kept the old code (old texts on calls): reload once it is safe
  const firstBuild = useRef<string | null>(null);
  useEffect(() => {
    const b = data?.build; if (!b) return;
    if (!firstBuild.current) { firstBuild.current = b; return; }
    if (b !== firstBuild.current && !talkRef.current && !speaking && !listening && !document.querySelector("textarea:focus, input:focus")) location.reload();
  }, [data?.build, speaking, listening]); // eslint-disable-line react-hooks/exhaustive-deps
  const news = useProactiveNews(data);
  const [doneAt, setDoneAt] = useState(0);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const on = () => { setDoneAt(Date.now()); clearTimeout(t); t = setTimeout(() => setDoneAt(0), 1800); };
    addEventListener("nomad-done", on); return () => { removeEventListener("nomad-done", on); clearTimeout(t); };
  }, []);
  useEffect(() => { if (data) preload3d(); }, [!!data]); // eslint-disable-line react-hooks/exhaustive-deps
  // a presentation closed on this screen stays closed here (on the narrating device, closing ends it for all)
  const presentation = data?.presentation && data.presentation.id !== closedStage ? (data.presentation as PresentationLight) : null;
  if (!data) return <main className="boot"><span className="working" aria-label="Carregando"><i /></span>{error && <p role="alert">{error}</p>}</main>;

  const state: CoreState = coreState({
    speaking, listening: listening || typing, doneRecently: doneAt > 0,
    requests: data.requests.map((r: any) => r.status), tasks: data.tasks.map((t: any) => t.status), approvals: data.approvals.length,
    failedRecently: data.requests[0]?.status === "failed" || (data.tasks[0]?.status === "failed" && Date.now() - new Date(data.tasks[0].updatedAt).getTime() < 600_000),
  });
  // without an engine, queued work is not "being delegated": do not animate something that is not happening
  const cloud = !!data.engine.cloudBrain;
  const localBrain = data.engine.localBrain && data.engine.online && data.engine.brainOk;
  // nothing is "thinking" unless an intelligence actually took the request
  const shown: CoreState = !cloud && !localBrain && (state === "delegating" || state === "thinking") ? "idle" : state;

  const fallback = /usando Claude/.test(data.engine.brainDetail);
  const engineTone = cloud ? (shown === "thinking" || shown === "executing" ? "cyan" : "green") : localBrain ? (fallback ? "amber" : "green") : "amber";
  const engineText = cloud ? "GPT na nuvem inscrito" : localBrain ? (fallback ? "Mac: Claude no lugar do GPT" : "Mac como cérebro reserva") : "GPT na nuvem não inscrito";
  const NavItem = ({ v }: { v: View }) => (
    <button className="nav" data-tab={TABS.includes(v)} aria-current={view === v ? "page" : undefined} onClick={() => app.go(v)} title={v}>
      <Icon name={v} /><span className="label">{v === "Command Center" ? <><span className="long">Command Center</span><span className="short">Início</span></> : v}</span>
      {v === "Aprovações" && data.approvals.length > 0 && <b>{data.approvals.length}</b>}
      {v === "Autônoma" && news.count > 0 && view !== "Autônoma" && <b data-tone={news.high ? "red" : undefined}>{news.count}</b>}
    </button>
  );

  return (
    <AppContext.Provider value={{ ...app, data }}>
      <div className="shell" data-side={side} data-immersive={immersive}>
        <nav aria-label="Seções" data-more={more}>
          <button className="brand" onClick={() => app.go("Command Center")}><i aria-hidden="true" /><span>N.O.M.A.D.</span></button>
          {VIEWS.filter((v) => !FOOT.includes(v)).map((v) => <NavItem key={v} v={v} />)}
          <div className="nav-foot">{FOOT.map((v) => <NavItem key={v} v={v as View} />)}</div>
          <button className="nav more" aria-expanded={more} onClick={() => setMore(!more)}><Icon name="Mais" /><span className="label">Mais</span></button>
        </nav>
        <main>
          <header>
            <button className="icon-btn hide-phone" onClick={() => setSide(side === "open" ? "closed" : "open")} aria-label="Mostrar ou recolher a barra lateral" title="Barra lateral (⌘\\)">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></svg>
            </button>
            <span className="pill"><span className="dot" data-tone={engineTone} /><span role="status"><strong>{engineText}</strong></span></span>
            <span className="hint hide-phone">{CORE_LABEL[shown]}</span>
            <span className="ml-auto" />
            <Clock />
            <button className="icon-btn hide-phone" aria-pressed={immersive} onClick={() => setImmersive(!immersive)} aria-label="Modo imersivo" title="Modo imersivo (⌘.)">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
            </button>
            <button className="btn call-start" onClick={() => setCalling(true)} aria-label="Ligar para o NOMAD" title="Ligar para o NOMAD"><Icon name="Telefone" size={14} /><span className="hide-phone">Ligar</span></button>
            {faceLock && <button className="icon-btn" onClick={lock} aria-label="Travar o NOMAD" title="Travar"><Icon name="Cadeado" size={15} /></button>}
            <button className="btn search" onClick={() => setPalette(true)} aria-label="Buscar ou agir"><Icon name="Buscar" size={14} /><span>Buscar ou agir</span> <kbd>⌘K</kbd></button>
          </header>
          {error && <p role="alert" className="alert">{error} <button className="underline" onClick={() => setError("")}>fechar</button></p>}
          {notice && <p role="status" className="alert notice-msg">{notice} <button className="underline" onClick={() => setNotice("")}>fechar</button></p>}
          <div className="work">
          <div className="content" key={view}>
            {view === "Command Center" ? <Command state={shown} />
              : view === "Conversa" ? <Chat speak={speak} setSpeak={(v) => { setSpeak(v); if (!v) stop(); }} speaking={speaking} say={say} stop={stop} />
              : view === "Neural Map" ? <NeuralMap />
              : view === "Autônoma" ? <Proactive />
              : view === "Atividade" ? <div className="page wide"><div className="head"><h1>Atividade</h1><span className="hint">Ações registradas pelo sistema e chamadas MCP feitas pelos agentes</span></div><Feed /></div>
              : view === "Agentes" ? <Agents />
              : view === "Operações" ? <Operations />
              : view === "Aprovações" ? <Approvals />
              : view === "Projetos" ? <Projects />
              : view === "Laboratório 3D" ? <SceneBoundary label="Laboratório 3D"><Lab /></SceneBoundary>
              : view === "Memória" ? <Memory />
              : view === "Automações" ? <Automations />
              : view === "Inteligência" ? <Intelligence />
              : view === "Registros" ? <Logs />
              : <Settings />}
          </div>
            <ComputerPanel />
          </div>
        </main>
        {calling && <Call state={shown} onEnd={() => setCalling(false)}
          stage={presentation && <SceneBoundary key={presentation.id} label="Apresentação 3D" onGiveUp={() => setClosedStage(presentation.id)}><Stage light={presentation} inCall onClose={() => setClosedStage(presentation.id)} /></SceneBoundary>} />}
        {!calling && presentation && <SceneBoundary key={presentation.id} label="Apresentação 3D" onGiveUp={() => setClosedStage(presentation.id)}><Stage light={presentation} inCall={false} onClose={() => setClosedStage(presentation.id)} /></SceneBoundary>}
        {palette && <Palette data={data} app={{ ...app, data }} onClose={() => setPalette(false)} />}
      </div>
    </AppContext.Provider>
  );
}

function Palette({ data, app, onClose }: { data: Data; app: App; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [index, setIndex] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  const items: { label: string; hint: string; run: () => void }[] = [
    ...VIEWS.map((v) => ({ label: v, hint: "abrir", run: () => app.go(v) })),
    ...data.agents.map((a: any) => ({ label: a.name, hint: `agente, ${a.connection.toLowerCase()}`, run: () => app.go("Agentes", a.slug) })),
    ...data.tasks.slice(0, 40).map((t: any) => ({ label: t.objective, hint: "tarefa", run: () => app.go("Operações", t.id) })),
    ...data.projects.map((p: any) => ({ label: p.name, hint: "projeto", run: () => app.go("Projetos") })),
  ];
  const found = items.filter((i) => `${i.label} ${i.hint}`.toLowerCase().includes(q.toLowerCase())).slice(0, 8);
  if (q.trim().length > 3) found.push({ label: `Pedir ao NOMAD: ${q}`, hint: "enviar", run: async () => { const f = new FormData(); f.set("message", q); f.set("workspace", data.engine.workspaces[0] ?? ""); if (await app.send(f)) app.go("Conversa"); } });
  const run = (i: number) => { const item = found[i]; if (item) { item.run(); onClose(); } };
  return (
    <dialog ref={ref} className="palette glass" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-label="Command Palette">
      <input autoFocus value={q} placeholder="Ir para, buscar ou pedir algo" aria-label="Comando" onChange={(e) => { setQ(e.target.value); setIndex(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => Math.min(i + 1, found.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
          if (e.key === "Enter") { e.preventDefault(); run(index); }
        }} />
      <ul>{found.map((item, i) => <li key={`${item.hint}-${i}`}><button aria-selected={i === index} onMouseEnter={() => setIndex(i)} onClick={() => run(i)}><span className="clamp">{item.label}</span><span className="hint">{item.hint}</span></button></li>)}</ul>
    </dialog>
  );
}
