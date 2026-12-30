"use client";
import { lsGet } from "./store";
/**
 * Voice: the NOMAD speaks with ElevenLabs (key stays on the server) and listens with the device's own
 * speech recognition (free, on-device or the OS service). Audio level is published for the core to react.
 */

type Listener = (level: number) => void;
const levelListeners = new Set<Listener>();
export const onLevel = (f: Listener) => { levelListeners.add(f); return () => { levelListeners.delete(f); }; };
const emitLevel = (v: number) => levelListeners.forEach((f) => f(v));

let ctx: AudioContext | null = null, current: HTMLAudioElement | null = null, raf = 0;
const audio = () => (ctx ??= new (window.AudioContext || (window as any).webkitAudioContext)());

/** Splits a reply so the first sentence can start playing while the rest is still being made. */
export function voiceChunks(text: string): string[] {
  const m = text.match(/^[\s\S]{20,180}?[.!?…](\s|$)/);
  if (!m || m[0].length >= text.length - 10) return [text];
  return [m[0].trim(), text.slice(m[0].length).trim()];
}

/** Which voice is really speaking, and why, so a worse voice never takes over without saying so. */
export type VoiceStatus = { provider: "elevenlabs" | "system" | "none"; reason?: string; note?: string };
const statusListeners = new Set<(s: VoiceStatus) => void>();
export const onVoiceStatus = (f: (s: VoiceStatus) => void) => { statusListeners.add(f); return () => { statusListeners.delete(f); }; };
let lastStatus: VoiceStatus = { provider: "elevenlabs" };
const setStatus = (s: VoiceStatus) => {
  const line = s.provider === "elevenlabs" ? (s.note ? `Voz: ${s.note}` : "") : s.provider === "system" ? `Voz do aparelho: ${s.reason ?? ""}` : `Sem voz: ${s.reason ?? ""}`;
  if (line && line !== diagLog[0]?.text) logDiag(line);
  lastStatus = s; statusListeners.forEach((f) => f(s));
};

/** Technical detail of calls (which voice, who took a turn, waits): shown in Settings → Diagnóstico, never on the call screen. */
const diagLog: { at: number; text: string }[] = [];
export function logDiag(text: string) { if ((globalThis as { __nomadCues?: unknown }).__nomadCues) console.debug(`[nomad] ${text}`); diagLog.unshift({ at: Date.now(), text }); diagLog.length = Math.min(diagLog.length, 40); }
export const diagLines = () => diagLog.slice();
export const voiceStatus = () => lastStatus;

/** Timings of one spoken reply, measured in the browser (ms from the moment speaking was asked). */
export type SpeakTiming = { provider: "elevenlabs" | "system" | "none"; firstByteMs: number | null; playMs: number | null; streamed: boolean };

let session = 0;
const MSE: any = typeof window !== "undefined" ? ((window as any).ManagedMediaSource ?? (window as any).MediaSource) : null;
const canStream = () => !!MSE && typeof MSE.isTypeSupported === "function" && MSE.isTypeSupported("audio/mpeg");

async function requestVoice(text: string) {
  const res = await fetch("/api/voice/speak", { method: "POST", body: JSON.stringify({ text }), keepalive: false });
  if (!res.ok || !res.body) {
    const reason = res.status === 503 ? "chave da ElevenLabs não configurada no servidor" : ((await res.json().catch(() => ({}))) as any).error ?? `ElevenLabs respondeu ${res.status}`;
    throw Object.assign(new Error(reason), { provider: true, unconfigured: res.status === 503 });
  }
  return res;
}

/** Wires an <audio> to the analyser that drives the core, so the orb moves with the real sound. */
function meter(el: HTMLAudioElement) {
  const ac = audio();
  void ac.resume().catch(() => {});
  const src = ac.createMediaElementSource(el), an = ac.createAnalyser();
  an.fftSize = 256; src.connect(an); an.connect(ac.destination);
  const buf = new Uint8Array(an.frequencyBinCount);
  const tick = () => { an.getByteTimeDomainData(buf); let s = 0; for (const v of buf) s += ((v - 128) / 128) ** 2; emitLevel(Math.min(1, Math.sqrt(s / buf.length) * 4)); raf = requestAnimationFrame(tick); };
  return tick;
}

/**
 * Narration of a 3D presentation: a normal <audio> on the same analyser as the replies (the core moves with it), and
 * registered as what is speaking, so a reply or the end of the call stops it like any other speech.
 */
export function narrationAudio(url: string) {
  stopSpeaking();
  const el = new Audio(url);
  (el as any).disableRemotePlayback = true;
  current = el;
  const tick = meter(el);
  return { el, metering: () => tick(), claim: () => { stopSpeaking(); current = el; }, release: () => { cancelAnimationFrame(raf); emitLevel(0); if (current === el) current = null; } };
}

/** Progressive playback: audio starts with the first bytes from ElevenLabs instead of after the whole file. */
function playStreaming(res: Response, mine: number, t0: number, timing: SpeakTiming): Promise<void> {
  return new Promise((resolve, reject) => {
    const ms = new MSE();
    const el = new Audio();
    (el as any).disableRemotePlayback = true;
    el.src = URL.createObjectURL(ms);
    current = el;
    const tick = meter(el);
    const done = () => { cancelAnimationFrame(raf); emitLevel(0); URL.revokeObjectURL(el.src); if (current === el) current = null; resolve(); };
    el.onended = done; el.onerror = () => (timing.playMs === null ? reject(new Error("reprodução falhou")) : done());
    ms.addEventListener("sourceopen", async () => {
      const sb = ms.addSourceBuffer("audio/mpeg");
      const reader = res.body!.getReader();
      const queue: Uint8Array[] = [];
      let ended = false;
      const pump = () => {
        if (sb.updating) return;
        if (queue.length) sb.appendBuffer(queue.shift()!);
        else if (ended && ms.readyState === "open") { try { ms.endOfStream(); } catch {} }
      };
      sb.addEventListener("updateend", () => {
        pump();
        if (timing.playMs === null && mine === session) el.play().then(() => { timing.playMs ??= Math.round(performance.now() - t0); tick(); }).catch(reject);
      });
      try {
        for (;;) {
          const { value, done: fin } = await reader.read();
          if (mine !== session) { reader.cancel().catch(() => {}); return done(); }
          if (fin) { ended = true; pump(); break; }
          timing.firstByteMs ??= Math.round(performance.now() - t0);
          queue.push(value); pump();
        }
      } catch (e) { reject(e); }
    }, { once: true });
  });
}

function playBlob(url: string, mine: number, t0: number, timing: SpeakTiming): Promise<void> {
  return new Promise((resolve, reject) => {
    if (mine !== session) return resolve();
    const el = new Audio(url);
    current = el;
    const tick = meter(el);
    const done = () => { cancelAnimationFrame(raf); emitLevel(0); URL.revokeObjectURL(url); if (current === el) current = null; resolve(); };
    el.onended = done; el.onerror = done;
    el.onpause = () => { if (mine !== session) done(); };
    el.play().then(() => { timing.playMs ??= Math.round(performance.now() - t0); tick(); }, reject);
  });
}

/**
 * Speaks with the ElevenLabs voice. When the browser can, the audio plays while it arrives (streaming);
 * otherwise the first sentence is fetched apart so it starts sooner. If ElevenLabs fails, the reply stays on
 * screen and onVoiceStatus says why; the device voice is used only when ElevenLabs is not configured at all.
 */
export async function speakText(text: string, onEnd: () => void, timingCb?: (t: SpeakTiming) => void) {
  // the system voice fires both "end" and "error" (and cancel fires "error"): report and finish only once
  let reported = false, finished = false;
  const onTiming = (t: SpeakTiming) => { if (!reported) { reported = true; timingCb?.(t); } };
  const endOnce = onEnd; onEnd = () => { if (!finished) { finished = true; endOnce(); } };
  stopSpeaking();
  const mine = ++session;
  const t0 = performance.now();
  const clean = text.replace(/```[\s\S]*?```/g, " (código na tela) ").replace(/^_.*_$/gm, "").replace(/[*_`#>]/g, "").replace(/https?:\/\/\S+/g, "link").trim().slice(0, 2400);
  const timing: SpeakTiming = { provider: "elevenlabs", firstByteMs: null, playMs: null, streamed: canStream() };
  let played = false, note = "";
  try {
    if (timing.streamed) {
      const res = await requestVoice(clean);
      note = decodeURIComponent(res.headers.get("x-voice-note") ?? "");
      await playStreaming(res, mine, t0, timing);
      played = true;
    } else {
      // both parts are requested at once: the first is short, so it is ready (and playing) sooner
      const urls = voiceChunks(clean).map((p) => requestVoice(p).then(async (r) => { note ||= decodeURIComponent(r.headers.get("x-voice-note") ?? ""); timing.firstByteMs ??= Math.round(performance.now() - t0); return URL.createObjectURL(await r.blob()); }));
      urls.forEach((u) => u.catch(() => {}));
      for (const u of urls) { const url = await u; if (mine !== session) { URL.revokeObjectURL(url); continue; } await playBlob(url, mine, t0, timing); played = true; }
    }
    if (mine !== session) return;
    setStatus({ provider: "elevenlabs", note: note || undefined });
    onTiming?.(timing);
    onEnd();
  } catch (e) {
    if (mine !== session) return;
    if (played) { onTiming?.(timing); return onEnd(); }
    const reason = (e as any).provider ? (e as Error).message : `falha ao tocar o áudio (${(e as Error).message})`;
    // streaming playback failed on this device: one more try with the whole file, still the ElevenLabs voice
    if (timing.streamed && !(e as any).provider) {
      try {
        const r = await requestVoice(clean);
        const url = URL.createObjectURL(await r.blob());
        if (mine !== session) return URL.revokeObjectURL(url);
        timing.streamed = false;
        await playBlob(url, mine, t0, timing);
        if (mine !== session) return;
        setStatus({ provider: "elevenlabs", note: "áudio inteiro (o fluxo falhou neste aparelho)" });
        onTiming?.(timing); return onEnd();
      } catch { /* falls through to the honest failure below */ }
      if (mine !== session) return;
    }
    // the device's robotic voice only stands in when ElevenLabs is not set up at all, and says so;
    // when ElevenLabs is set up but failed, the answer stays on screen and the reason is shown, nothing robotic plays
    if (!(e as any).unconfigured) {
      setStatus({ provider: "none", reason });
      timing.provider = "none";
      chime("error");
      onTiming?.(timing); return onEnd();
    }
    setStatus({ provider: "system", reason });
    timing.provider = "system";
    const u = new SpeechSynthesisUtterance(clean.slice(0, 1500));
    u.lang = "pt-BR";
    let t = 0; const pulse = () => { emitLevel(.25 + .2 * Math.abs(Math.sin((t += .25)))); raf = requestAnimationFrame(pulse); };
    u.onstart = () => { timing.playMs = Math.round(performance.now() - t0); pulse(); };
    u.onend = u.onerror = () => { cancelAnimationFrame(raf); emitLevel(0); onTiming?.(timing); onEnd(); };
    speechSynthesis.speak(u);
  }
}

/**
 * Natural interruption: while the NOMAD speaks in a call, the microphone (with echo cancellation) listens for
 * your voice; a short burst above the noise floor stops the audio so you can talk. Returns a stop function.
 */
export function watchBargeIn(onSpeech: () => void) {
  let stream: MediaStream | null = null, id = 0, alive = true, loud = 0, floor = 0.02;
  navigator.mediaDevices?.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } }).then((s) => {
    if (!alive) return s.getTracks().forEach((t) => t.stop());
    stream = s;
    const ac = audio(), src = ac.createMediaStreamSource(s), an = ac.createAnalyser(); an.fftSize = 512; src.connect(an);
    const buf = new Uint8Array(an.frequencyBinCount), started = performance.now();
    const tick = () => {
      an.getByteTimeDomainData(buf); let sum = 0; for (const v of buf) sum += ((v - 128) / 128) ** 2;
      const rms = Math.sqrt(sum / buf.length);
      // learn the room (and what is left of our own voice after echo cancellation) for the first 600 ms
      if (performance.now() - started < 600) floor = Math.max(floor, rms * 1.4);
      else if (rms > Math.max(0.08, floor * 2.2)) { if (++loud > 12) { alive = false; stop(); return onSpeech(); } } // ~200 ms of real voice
      else loud = Math.max(0, loud - 1);
      id = requestAnimationFrame(tick);
    };
    tick();
  }).catch(() => {});
  const stop = () => { alive = false; cancelAnimationFrame(id); stream?.getTracks().forEach((t) => t.stop()); };
  return stop;
}


/** Something of the NOMAD's is speaking right now (a reply or a narration). */
export const isSpeaking = () => !!current && !current.paused || (typeof speechSynthesis !== "undefined" && speechSynthesis.speaking);
export function stopSpeaking() {
  session++;
  cancelAnimationFrame(raf); emitLevel(0);
  if (current) { current.pause(); current = null; }
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
}

/** Short interface sounds made on the fly (no files): soft, low, under 200 ms. */
export function chime(kind: "send" | "reply" | "done" | "error" | "listen") {
  // an answer arrived or a command finished: the core shows "Concluído" for a moment (a real event, not a timer)
  if (kind === "reply" || kind === "done") try { dispatchEvent(new CustomEvent("nomad-done")); } catch {}
  try { dispatchEvent(new CustomEvent("nomad-pulse", { detail: kind === "error" ? .5 : kind === "listen" ? .5 : 1 })); } catch {}
  try {
    if (lsGet("nomad-sound") === "off") return;
    const ac = audio(), now = ac.currentTime;
    const notes = { send: [660, 880], reply: [523, 784], done: [587, 880, 1175], error: [330, 247], listen: [880] }[kind];
    notes.forEach((f, i) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = "sine"; o.frequency.value = f;
      const t = now + i * .07;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.05, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + .22);
      o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + .25);
    });
  } catch {}
}

type Rec = { start(): void; stop(): void; abort(): void; lang: string; interimResults: boolean; continuous: boolean; onresult: ((e: any) => void) | null; onend: (() => void) | null; onerror: ((e: any) => void) | null };
export const canListen = () => typeof window !== "undefined" && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

/** Listens until a pause. The microphone is on only while this runs, and the caller shows that it is. */
/** Speech timings: when the first words were heard, the last words, and when the recognizer closed the turn. */
export type HeardTiming = { firstPartialAt: number | null; lastPartialAt: number | null; endAt: number };
/** Where a turn stands, for the call screen: each step is reported when it really happens. */
export type ListenPhase = "opening" | "listening" | "hearing" | "closing" | "stalled";
const webkitMobile = () => typeof navigator !== "undefined" && /iPhone|iPad|iPod/.test(navigator.userAgent);
export function listen(on: { partial: (t: string) => void; final: (t: string, timing: HeardTiming) => void; end: () => void; error: (m: string, retry?: boolean) => void; phase?: (p: ListenPhase) => void }, opts: { quiet?: boolean; endAfterMs?: number } = {}) {
  const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  if (!Ctor) { on.error("Este navegador não transcreve voz. No Mac, use o ditado do macOS (tecla Fn duas vezes)."); on.end(); return () => {}; }
  const rec: Rec & { onstart?: (() => void) | null; onaudiostart?: (() => void) | null } = new Ctor();
  rec.lang = "pt-BR"; rec.interimResults = true; rec.continuous = false;
  const finals: string[] = [];
  let text = "", firstPartialAt: number | null = null, lastPartialAt: number | null = null, endTimer: ReturnType<typeof setTimeout> | undefined;
  let done = false, started = false, interimText = "";
  const t0 = performance.now();
  const timers: ReturnType<typeof setTimeout>[] = [];
  // a live level for the core while the microphone is open. On iPhone a second microphone capture can starve the
  // recognizer (it then hears nothing and never ends), so there the core pulses without reading the microphone
  let stream: MediaStream | null = null, stopLevel = () => {};
  if (!webkitMobile()) navigator.mediaDevices?.getUserMedia({ audio: true }).then((s) => {
    if (done) { s.getTracks().forEach((t) => t.stop()); return; }
    stream = s;
    const ac = audio(), src = ac.createMediaStreamSource(s), an = ac.createAnalyser(); an.fftSize = 256; src.connect(an);
    const buf = new Uint8Array(an.frequencyBinCount); let id = 0;
    const tick = () => { an.getByteTimeDomainData(buf); let sum = 0; for (const v of buf) sum += ((v - 128) / 128) ** 2; emitLevel(Math.min(1, Math.sqrt(sum / buf.length) * 5)); id = requestAnimationFrame(tick); };
    tick(); stopLevel = () => { cancelAnimationFrame(id); emitLevel(0); };
  }).catch(() => {});
  /** The only way out: the recognizer's own end, or a watchdog when the recognizer goes quiet without ending. */
  const finish = (why?: string, retry = true) => {
    if (done) return; done = true;
    timers.forEach(clearTimeout); clearTimeout(endTimer); stopLevel(); stream?.getTracks().forEach((t) => t.stop());
    if (why !== undefined) { try { rec.abort(); } catch {} }
    if (text.trim()) on.final(text.trim(), { firstPartialAt, lastPartialAt, endAt: performance.now() });
    else if (why) { on.phase?.("stalled"); on.error(why, retry); }
    on.end();
  };
  const arm = (ms: number, why: string) => { const t = setTimeout(() => finish(why), ms); timers.push(t); return t; };
  const markStarted = () => { if (!started) { started = true; on.phase?.("listening"); } };
  rec.onstart = markStarted; rec.onaudiostart = markStarted;
  rec.onresult = (e) => {
    markStarted();
    let interim = "";
    // finals are kept by their position: a recognizer that hands the same final again (Chrome on Android does) does not double the sentence
    for (let i = e.resultIndex; i < e.results.length; i++) { const r = e.results[i]; if (r.isFinal) finals[i] = r[0].transcript; else interim += r[0].transcript; }
    text = finals.filter(Boolean).join("");
    const now = performance.now(); firstPartialAt ??= now; lastPartialAt = now;
    interimText = interim;
    on.phase?.("hearing");
    on.partial((text + interim).trim());
    // the browser waits well over a second of silence to close a turn; in a call we close it after a short pause
    if (opts.endAfterMs) {
      clearTimeout(endTimer);
      endTimer = setTimeout(() => {
        on.phase?.("closing");
        if (!text.trim()) text = interimText; // the recognizer had not marked it final yet: what was heard still counts
        try { rec.stop(); } catch {}
        // some browsers never send "end" after stop(): close the turn ourselves
        arm(1500, "");
      }, opts.endAfterMs);
    }
  };
  rec.onerror = (e) => {
    if (e.error === "no-speech" || e.error === "aborted") return;
    const m = e.error === "not-allowed" || e.error === "service-not-allowed" ? "Microfone ou reconhecimento de fala não autorizado. Libere nas permissões do navegador e do sistema (Ajustes → Privacidade → Microfone e Reconhecimento de Fala)."
      : e.error === "network" ? "O reconhecimento de fala do aparelho ficou sem conexão." : e.error === "audio-capture" ? "Nenhum microfone disponível." : "Não consegui ouvir. Tente de novo.";
    on.error(m, e.error === "network");
  };
  rec.onend = () => finish();
  // watchdogs: the recognizer must start within 5 s, and a turn never stays open more than 20 s without new words
  // (the call reopens it right away, so a stuck recognizer costs seconds, not the whole call)
  timers.push(setTimeout(() => { if (!started) finish("O reconhecimento de fala não começou. Verifique o microfone; vou tentar de novo."); }, 5000));
  const idle = setInterval(() => { if (done) return clearInterval(idle); if (performance.now() - (lastPartialAt ?? t0) > 20_000) { clearInterval(idle); finish(""); } }, 1000);
  on.phase?.("opening");
  try { rec.start(); } catch (e) { finish(`Não consegui abrir o reconhecimento de fala (${(e as Error).message}).`, false); }
  if (!opts.quiet) chime("listen");
  return () => { try { rec.stop(); } catch {} arm(1500, ""); };
}
