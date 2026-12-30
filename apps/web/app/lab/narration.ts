"use client";
/**
 * The voice of a presentation and where it is in the text, so the 3D table follows the words:
 *  - ElevenLabs with character timestamps (the authorized voice): position = the character being spoken now;
 *  - the device's voice when ElevenLabs is not available: position from the "boundary" events of each word;
 *  - silent (a follower device, or no voice at all): an estimate of 14 characters per second, shown as captions.
 * A narration knows only about time and characters; the Director decides what happens at each word.
 */
import { narrationAudio } from "../voice";

export type Narration = {
  provider: "elevenlabs" | "system" | "silent";
  note?: string;
  /** index of the character being spoken (text.length once finished) */
  position(): number;
  /** seconds of speech played so far (stops while paused) */
  time(): number;
  play(): Promise<void>; pause(): void; resume(): void; stop(): void;
  readonly ended: Promise<void>;
  readonly paused: boolean;
};
const CPS = 14;

function silent(text: string): Narration {
  let started = 0, acc = 0, running = false, done = false, finish!: () => void;
  const ended = new Promise<void>((r) => (finish = r));
  const elapsed = () => acc + (running ? (performance.now() - started) / 1000 : 0);
  const total = Math.max(1.2, text.length / CPS);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const arm = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => { if (running && elapsed() >= total) { running = false; done = true; finish(); } else if (running) arm(); }, Math.max(50, (total - elapsed()) * 1000)); };
  return {
    provider: "silent", ended,
    get paused() { return !running && !done; },
    position: () => (done ? text.length : Math.min(text.length, Math.floor(elapsed() * CPS))),
    time: () => elapsed(),
    play: async () => { started = performance.now(); running = true; arm(); },
    pause: () => { if (running) { acc = elapsed(); running = false; } },
    resume: () => { if (!running && !done) { started = performance.now(); running = true; arm(); } },
    stop: () => { running = false; if (timer) clearTimeout(timer); if (!done) { done = true; finish(); } },
  };
}

function system(text: string): Narration | null {
  if (typeof speechSynthesis === "undefined") return null;
  const u = new SpeechSynthesisUtterance(text); u.lang = "pt-BR"; u.rate = 1.05;
  let pos = 0, done = false, finish!: () => void, paused = false, started = 0, acc = 0;
  const ended = new Promise<void>((r) => (finish = r));
  u.onboundary = (e) => { pos = e.charIndex; };
  u.onend = u.onerror = () => { pos = text.length; if (!done) { done = true; finish(); } };
  return {
    provider: "system", ended,
    get paused() { return paused; },
    position: () => pos,
    time: () => acc + (paused || done ? 0 : (performance.now() - started) / 1000),
    play: async () => { speechSynthesis.cancel(); started = performance.now(); speechSynthesis.speak(u); },
    pause: () => { if (!paused) acc += (performance.now() - started) / 1000; paused = true; speechSynthesis.pause(); },
    resume: () => { paused = false; started = performance.now(); speechSynthesis.resume(); },
    stop: () => { speechSynthesis.cancel(); if (!done) { done = true; finish(); } },
  };
}

/** Asks the server for the ElevenLabs voice with timestamps; falls back to the device's voice, then to silence. */
export async function narrate(text: string, o: { silent?: boolean; signal?: AbortSignal } = {}): Promise<Narration> {
  if (o.silent) return silent(text);
  try {
    const r = await fetch("/api/voice/speak", { method: "POST", body: JSON.stringify({ text, align: true }), signal: o.signal });
    const j = (await r.json().catch(() => null)) as { audio?: string; alignment?: { chars: string[]; starts: number[] }; note?: string; error?: string } | null;
    if (!r.ok || !j?.audio) throw new Error(j?.error ?? `voz ${r.status}`);
    const bytes = Uint8Array.from(atob(j.audio), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }));
    const starts = j.alignment?.starts ?? [];
    return eleven(url, text, starts, j.note);
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    return system(text) ?? silent(text);
  }
}

function eleven(url: string, text: string, starts: number[], note?: string): Narration {
  let a: ReturnType<typeof narrationAudio> | null = null, done = false, finish!: () => void, stopped = false;
  const ended = new Promise<void>((r) => (finish = r));
  const end = () => { if (!done) { done = true; a?.release(); URL.revokeObjectURL(url); finish(); } };
  // the alignment is per character of the text sent; if its length differs (rare), positions scale to the text
  const scale = starts.length && starts.length !== text.length ? text.length / starts.length : 1;
  const at = (t: number) => {
    if (!starts.length) return Math.floor((t / Math.max(a?.el.duration || 1, 0.1)) * text.length);
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid]! <= t) lo = mid; else hi = mid - 1; }
    return Math.floor(lo * scale);
  };
  return {
    provider: "elevenlabs", note, ended,
    get paused() { return !!a && a.el.paused && !done; },
    position: () => (done ? text.length : a ? at(a.el.currentTime) : 0),
    time: () => a?.el.currentTime ?? 0,
    play: async () => {
      a = narrationAudio(url);
      // where the voice is, readable by tests and the diagnostics (seconds of audio played)
      (globalThis as { __nomadVoiceTime?: () => number }).__nomadVoiceTime = () => a?.el.currentTime ?? 0;
      a.el.onended = end; a.el.onerror = end;
      // stopped from outside (a reply, the end of the call): the narration is over, not paused
      a.el.onpause = () => { if (stopped) end(); };
      await a.el.play(); a.metering();
    },
    pause: () => a?.el.pause(),
    // speaking again: it is again what a reply or the end of the call stops
    resume: () => { if (!a || done) return; a.claim(); void a.el.play().then(() => a!.metering()).catch(() => {}); },
    stop: () => { stopped = true; a?.el.pause(); end(); },
  };
}
