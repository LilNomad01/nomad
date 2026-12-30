"use client";
/**
 * Spatial Director, on the device: plays a presentation the brain wrote (scene + script) on the 3D table, step by step,
 * in sync with the narration. Each effect of a step happens at the word it is tied to (at_text), read from the real
 * position of the voice (ElevenLabs timestamps), never from an independent timer. The narrating device (leader)
 * reports each step; the others (followers) replay the same step silently, with captions.
 * Nothing here runs code from the scene: only the validated actions below.
 */
import { LIBRARY, type LibraryEntry, type LibraryModelId, type SceneCue, type SceneStep, type SpatialScene } from "@nomad/shared";
import { EASE_IN, EASE_MOVE, formatOf, type Format, type LabEngine } from "./engine";
import { buildIllustrative } from "./procedural";
import { narrate, type Narration } from "./narration";

export type Presentation = { id: string; revision: number; scene: SpatialScene; script: SceneStep[]; step: number; status: string; control: { seq: number; action: string; step?: number } };
export type InfoCard = { part: string; name: string; facts: { text: string; sources: { title: string; url: string }[] }[]; note?: string } | null;
export type DirectorEvents = {
  step: (i: number, st: SceneStep) => void;
  info: (card: InfoCard) => void;
  state: (s: { playing: boolean; paused: boolean; step: number; steps: number; voice: string; problem: string | null; mechanism: boolean }) => void;
  report: (r: { step: number; status: "loading" | "playing" | "paused" | "failed"; problem?: string | null; camera?: Record<string, number | string> }) => void;
  finished: () => void;
};
/** For tests and diagnostics: when each effect fired, at which character of the speech (only if a page asked for it). */
const trace = (c: SceneCue, pos: number) => { const t = (globalThis as { __nomadCues?: unknown[] }).__nomadCues; if (t) t.push({ action: c.action, part: "part" in c ? c.part : null, pos, voice: (globalThis as { __nomadVoiceTime?: () => number }).__nomadVoiceTime?.() ?? null }); };
const strip = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const MAX_MODEL = 80 * 1024 * 1024;

/** Phones and small or slow devices get the lighter file of a library model (same parts, fewer triangles). */
export function liteDevice() {
  const n = navigator as Navigator & { deviceMemory?: number };
  const small = Math.min(screen.width, screen.height) < 820 && matchMedia("(pointer: coarse)").matches;
  return small || (n.hardwareConcurrency ?? 8) <= 4 || (n.deviceMemory ?? 8) <= 4;
}
/** A library model file: gzip on top of meshopt, opened here (works whatever the server does with .gz files). */
export async function fetchLibraryModel(id: string, signal?: AbortSignal) {
  const res = await fetch(`/models/library/${id}${liteDevice() ? ".lite" : ""}.glb.gz`, { signal });
  if (!res.ok) throw new Error(`a biblioteca respondeu ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf[0] !== 0x1f || buf[1] !== 0x8b) return buf.buffer; // already decompressed on the way
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).arrayBuffer();
}

export class Director {
  private token = 0;
  private narration: Narration | null = null;
  private prefetch = new Map<number, Promise<Narration>>();
  private abort = new AbortController();
  private partMap = new Map<string, string>();
  private problems = new Set<string>();
  private i = 0;
  private pausedByUser = false;
  private appliedSeq = 0;
  private mech = false;
  private mechToken = 0;
  /** effects that come a moment after a word (the technical card 700 ms after its part), timed on the voice too */
  private soon: { t: number; fn: () => void }[] = [];
  private later(ms: number, fn: () => void) { const n = this.narration; if (n) this.soon.push({ t: n.time() + ms / 1000, fn }); else setTimeout(fn, ms); }
  p!: Presentation;

  constructor(private e: LabEngine, private on: DirectorEvents, private o: { leader: boolean }) {}

  // ---------- loading ----------
  async load(p: Presentation) {
    this.p = p; this.appliedSeq = p.control?.seq ?? 0;
    this.on.report({ step: p.step, status: "loading" });
    const sc = p.scene;
    let loaded = false;
    if (sc.model?.library) {
      try {
        // the permanent library: the device keeps it in its HTTP cache; nothing is written anywhere else
        await this.e.load(await fetchLibraryModel(sc.model.library, this.abort.signal), "glb", sc.object.name);
        loaded = true;
      } catch (err) {
        if ((err as Error).name === "AbortError") return false;
        this.problem(`O modelo da biblioteca não carregou (${(err as Error).message}).`);
      }
    } else if (sc.model?.url) {
      try {
        const res = await fetch(sc.model.url, { signal: this.abort.signal });
        if (!res.ok) throw new Error(`o site respondeu ${res.status}`);
        const len = Number(res.headers.get("content-length") ?? 0); if (len > MAX_MODEL) throw new Error("arquivo maior que 80 MB");
        const data = await res.arrayBuffer(); if (data.byteLength > MAX_MODEL) throw new Error("arquivo maior que 80 MB");
        const fmt = (sc.model.format ?? formatOf(new URL(sc.model.url).pathname)) as Format | null;
        if (!fmt) throw new Error("formato não reconhecido");
        // kept only in memory for this session: never saved on the device
        await this.e.load(data, fmt, sc.object.name, sc.model.url);
        for (const m of sc.model.part_map ?? []) { const hit = this.e.find(m.match); if (hit) this.partMap.set(m.id, hit.name); else this.problem(`Peça "${m.match}" não existe no modelo.`); }
        loaded = true;
      } catch (err) {
        if ((err as Error).name === "AbortError") return false;
        // a site that does not allow loading from another page (CORS) fails here too: said plainly, never hidden
        this.problem(`O modelo não carregou (${(err as Error).message}).${sc.parts?.length ? " Mostrando a representação ilustrativa." : ""}`);
      }
    }
    if (!loaded && sc.parts?.length) { this.e.loadObject(buildIllustrative(sc), sc.object.name, { label: "mm", toMm: 1 }); loaded = true; }
    if (!loaded) { this.on.report({ step: p.step, status: "failed", problem: this.problemText() }); this.emit(false); return false; }
    this.e.setStage(true); this.e.leaderLines(true);
    return true;
  }
  private problem(t: string) { this.problems.add(t); }
  private problemText() { return this.problems.size ? [...this.problems].join(" ") : null; }
  private part(id: string) { return this.partMap.get(id) ?? id; }

  // ---------- playing ----------
  /** From a step to the end. A new call (goto, replay, a new script) cancels the one running. */
  async play(from = 0) {
    const mine = ++this.token;
    this.pausedByUser = false;
    for (let i = from; i < this.p.script.length; i++) {
      if (mine !== this.token) return;
      this.i = i;
      const ok = await this.runStep(i, mine);
      if (!ok || mine !== this.token) return;
      // a follower never runs ahead of the narrating device: the next step comes when the leader reports it
      if (!this.o.leader) return;
      // 500-800 ms between parts: the next step's first move overlaps the end of this one
      if (i < this.p.script.length - 1) await this.wait(600, mine);
    }
    // an interactive table stays open for the brain to work on it, until it is ended
    if (mine === this.token) { this.emit(false); if (this.p.scene.mode !== "interactive") this.on.finished(); }
  }
  private async runStep(i: number, mine: number) {
    const st = this.p.script[i]!;
    const n = await this.voice(i).catch(() => null);
    if (!n || mine !== this.token) { n?.stop(); return false; }
    await this.wait(0, mine); // a pause asked between two parts holds here
    this.narration = n;
    // where in the speech each effect happens (a word given by the brain), else at the start
    const cues = st.cues.map((c) => {
      let at = 0;
      if (c.at_text) { const k = strip(st.say).indexOf(strip(c.at_text)); at = k >= 0 ? k : 0; }
      return { c, at, done: false };
    }).sort((a, b) => a.at - b.at);
    const intro = cues.some((x) => x.c.action === "intro");
    const t0 = performance.now();
    if (i + 1 < this.p.script.length) void this.voice(i + 1).catch(() => {}); // the next sentence is made while this one plays
    await n.play().catch(() => {});
    // the caption (here and on the other devices) shows when the voice really starts, not before;
    // the previous part's card leaves with its step
    this.on.step(i, st); this.on.info(null);
    this.on.report({ step: i, status: "playing", problem: this.problemText(), camera: this.e.cameraPose() });
    this.emit(true);
    await new Promise<void>((resolve) => {
      let wasPaused = false;
      // a 25 ms clock, not the drawing loop: the word decides, even if the 3D is slow to draw on this device
      const clock = setInterval(() => {
        if (mine !== this.token) { clearInterval(clock); return resolve(); }
        const pos = n.position();
        for (const x of cues) if (!x.done && x.at <= pos) { x.done = true; trace(x.c, pos); this.cue(x.c); }
        const now = n.time(); for (const d of this.soon.filter((d) => d.t <= now)) { this.soon.splice(this.soon.indexOf(d), 1); d.fn(); }
        if (n.paused !== wasPaused) { wasPaused = n.paused; this.emit(true); } // a reply or your voice paused it
      }, 25);
      void n.ended.then(() => {
        clearInterval(clock);
        if (mine === this.token) { for (const x of cues) if (!x.done) { x.done = true; this.cue(x.c); } for (const d of this.soon.splice(0)) setTimeout(d.fn, Math.max(0, (d.t - n.time()) * 1000)); }
        resolve();
      });
    });
    if (mine !== this.token) return false;
    // the opening sequence lasts 5.4 s even if its sentence is shorter (the motion is the point there)
    if (intro) await this.wait(Math.max(0, 4600 - (performance.now() - t0)), mine);
    // the last step lets the reassembly finish (1.8 s + 0.4 s framing)
    if (cues.some((x) => x.c.action === "assemble")) await this.wait(Math.max(0, 2200 - (performance.now() - t0)), mine);
    this.prefetch.delete(i);
    return mine === this.token;
  }
  private voice(i: number) {
    let v = this.prefetch.get(i);
    if (!v) { v = narrate(this.p.script[i]!.say, { silent: !this.o.leader, signal: this.abort.signal }); this.prefetch.set(i, v); }
    return v;
  }
  /** Waits a time, and for as long as the presentation is paused (a pause between two parts holds there). */
  private wait(ms: number, mine: number) {
    return new Promise<void>((r) => { let t0 = performance.now(); const f = () => { if (this.pausedByUser) t0 = performance.now() - Math.min(ms, performance.now() - t0); if (mine !== this.token || (!this.pausedByUser && performance.now() - t0 >= ms)) r(); else setTimeout(f, 40); }; f(); });
  }

  /** One validated action on the table. */
  cue(c: SceneCue) {
    const e = this.e, missing = (id: string) => { if (!e.find(this.part(id))) { this.problem(`A cena não tem a peça "${id}".`); return true; } return false; };
    switch (c.action) {
      case "intro":
        // 0-800 ms framing, 800-2200 ms cinematic turn, 2200-4200 ms disassembly in removal order,
        // 3500-4600 ms names one after another; from 4600 ms the narration leads
        e.enter(800);
        e.turn(40, 1400, 800);
        e.explode(1, { delay: 2200, dur: 2000, ease: EASE_IN, labelStart: 3500, labelSpan: 1100 });
        break;
      case "frame": e.frameTo(900); break;
      case "rotate": e.turn(c.degrees, 1200); break;
      case "orbit": e.orbitTo(c.yaw, c.pitch, 900); break;
      case "explode": e.explode(c.amount ?? 1, { delay: 0, dur: 2000, ease: EASE_IN, labelStart: 1300, labelSpan: 1100 }); break;
      case "assemble": this.on.info(null); e.reassemble(1800); break;
      case "present": if (missing(c.part)) break; e.present(this.part(c.part)); this.later(700, () => { trace({ action: "info", part: c.part }, -1); this.on.info(this.card(c.part)); }); break;
      case "highlight": if (!missing(c.part)) e.highlight(this.part(c.part)); break;
      case "isolate": if (!missing(c.part)) e.isolate(this.part(c.part)); break;
      case "show_all": e.showAll(); e.dimOthers(null, 1); break;
      case "dim_others": if (!missing(c.part)) e.dimOthers(this.part(c.part), c.opacity); break;
      case "focus": if (!missing(c.part)) e.cameraTo(this.part(c.part), 650); break;
      case "labels": e.showLabels(c.mode === "all"); break;
      case "info": if (!missing(c.part)) this.on.info(c.text ? { part: c.part, name: e.find(this.part(c.part))!.name, facts: [{ text: c.text, sources: [] }] } : this.card(c.part)); break;
      case "demonstrate":
        if (!missing(c.part)) e.demonstrate(this.part(c.part), c.motion);
        for (const w of c.with ?? []) if (!missing(w.part)) e.demonstrate(this.part(w.part), w.motion);
        break;
      case "mechanism": this.mechanism(c.run, c.mechanism, c.gear, c.seconds); break;
      case "transparent":
        if (/^(carca[cç]a|exterior|externas?|casca)$/i.test(c.part)) e.shell(c.opacity);
        else if (!missing(c.part)) e.transparent(this.part(c.part), c.opacity);
        break;
      case "remove": if (!missing(c.part)) e.removePart(this.part(c.part)); break;
      case "restore": e.restorePart(c.part ? this.part(c.part) : null); break;
      case "spread": e.spreadTo(c.factor); break;
      case "compare": void this.compare(c.library); break;
    }
  }
  /**
   * Table commands the owner says during a library presentation, done at once on this screen:
   * "deixa a carcaça transparente", "remove a bateria", "separa mais as peças", "isola o virabrequim",
   * "mostra como os pistões funcionam", "remonta tudo". Part names are matched against the model's own parts.
   */
  quick(t: string): string | null {
    const e = this.e;
    const partIn = (s: string) => { const w = s.replace(/^(o|a|os|as|esse|essa|esses|essas|do|da|dos|das)\s+/, "").trim(); return w ? e.find(w) ?? e.find(w.replace(/s$/, "")) ?? e.find(w.replace(/oes$/, "ao")) : undefined; };
    let m: RegExpMatchArray | null;
    if (/\b(carca[cç]a|capa|casca)\b.*\btranspar/.test(t) || /\btranspar\w*\b.*\b(carca[cç]a|capa|casca)\b/.test(t)) { e.shell(0.12); return "shell"; }
    if (/\b(separa|afasta|abre)\b.*\bmais\b/.test(t)) { e.spreadTo(e.spreadFactor * 1.35); return "spread"; }
    if (/^(remonta|monta) tudo\b/.test(t)) { this.finish(); return "assemble"; }
    if ((m = t.match(/^(isola|mostra so|so)\s+(.+)$/))) { const p = partIn(m[2]!); if (p) { e.isolate(p.name); return "isolate"; } }
    if ((m = t.match(/^(remove|tira)\s+(.+)$/))) { const p = partIn(m[2]!); if (p) { e.removePart(p.name); return "remove"; } }
    if ((m = t.match(/^(deixa|faz)\s+(.+?)\s+transparente/))) { const p = partIn(m[2]!); if (p) { e.transparent(p.name, 0.15); return "transparent"; } }
    if ((m = t.match(/^mostra como (.+?) (funciona|funcionam|trabalha|gira|giram|se move|se movem)\b/))) {
      const p = partIn(m[1]!); if (p) e.present(p.name);
      if (e.mechanismInfo) { this.mechanism(true, undefined, undefined, 8); return "mechanism"; }
    }
    return null;
  }
  /** The library entry of what is on the table (facts, sources, mechanisms), if it is a library model. */
  private lib(): LibraryEntry | undefined { const id = this.p?.scene.model?.library; return id ? LIBRARY[id as LibraryModelId] : undefined; }
  /** Runs (or stops) the model's own kinematics; a gearbox engages the gear first. Timed on the voice. */
  mechanism(run = true, id?: string, gear?: string, seconds?: number) {
    const e = this.e, lib = this.lib();
    if (!e.mechanismInfo) { this.problem("Este modelo não tem mecanismo para mostrar."); return; }
    const tok = ++this.mechToken;
    if (!run) { e.mechanism(false); this.mech = false; this.emit(!!this.narration); return; }
    const m = lib?.mechanisms.find((x) => x.id === id) ?? lib?.mechanisms[0];
    const g = gear ?? m?.gear; if (g) e.engage(/^n/i.test(g) ? null : g.toUpperCase() === "R" ? "R" : g);
    e.mechanism(true, m?.speeds);
    this.mech = true; this.emit(!!this.narration);
    if (seconds) this.later(seconds * 1000, () => { if (tok !== this.mechToken) return; e.mechanism(false); this.mech = false; this.emit(!!this.narration); });
  }
  /** Two library models side by side at real scale (the one on the table and another). */
  async compare(other: LibraryModelId) {
    const a = this.p.scene.model?.library; if (!a) { this.problem("Comparação só entre modelos da biblioteca."); return; }
    try {
      const [da, db] = await Promise.all([fetchLibraryModel(a, this.abort.signal), fetchLibraryModel(other, this.abort.signal)]);
      await this.e.loadMany([{ data: da, name: LIBRARY[a as LibraryModelId]?.title ?? a }, { data: db, name: LIBRARY[other]?.title ?? other }]);
      this.e.setStage(true); this.e.leaderLines(true); this.e.frameTo(900);
    } catch (err) { if ((err as Error).name !== "AbortError") this.problem(`Não consegui carregar a comparação (${(err as Error).message}).`); }
  }
  /** The technical card of a part: only what the scene says, with its sources. */
  private card(id: string): InfoCard {
    const sc = this.p.scene, lib = this.lib();
    if (lib) { // library: the facts written with the model, each with its sources
      const f = lib.facts[id], name = this.e.find(id)?.name ?? id, src = (f?.sources ?? []).map((k) => lib.sources[k]).filter(Boolean) as { title: string; url: string }[];
      return { part: id, name, facts: (f?.facts ?? []).map((text) => ({ text, sources: src })), note: "Reconstrução de engenharia: medidas documentadas, formas reconstruídas." };
    }
    const sp = sc.parts?.find((x) => x.id === id), mp = sc.model?.part_map?.find((x) => x.id === id);
    const name = sp?.name ?? mp?.name ?? this.e.find(this.part(id))?.name ?? id;
    const src = (sp?.sources ?? mp?.sources ?? []).map((k) => sc.sources[k]).filter(Boolean) as { title: string; url: string }[];
    const facts = (sp?.facts ?? mp?.facts ?? []).map((text) => ({ text, sources: src }));
    return { part: id, name, facts, note: facts.length && !src.length ? "Sem fonte informada: não verificado." : undefined };
  }

  // ---------- control ----------
  pause() { this.pausedByUser = true; this.narration?.pause(); this.e.mechanism(false); this.mech = false; this.emit(true); this.on.report({ step: this.i, status: "paused", problem: this.problemText() }); }
  resume() {
    this.pausedByUser = false;
    if (this.narration?.paused) this.narration.resume();
    this.emit(true); this.on.report({ step: this.i, status: "playing" });
  }
  replay() { this.soon = []; this.narration?.stop(); this.prefetch.delete(this.i); void this.play(this.i); }
  goto(step: number) { this.soon = []; this.narration?.stop(); void this.play(Math.max(0, Math.min(step, this.p.script.length - 1))); }
  /** Puts it all back together and ends ("pode remontar"). */
  finish() { this.token++; this.narration?.stop(); this.on.info(null); this.e.mechanism(false); this.mech = false; this.e.restorePart(null); this.e.reassemble(1800); this.emit(false); setTimeout(() => this.on.finished(), 2300); }
  /** A newer version of the presentation from the server: script changes and the brain's or owner's controls. */
  update(p: Presentation) {
    const scriptChanged = p.revision !== this.p.revision;
    this.p = { ...this.p, script: p.script, revision: p.revision, status: p.status, step: p.step, control: p.control };
    if (scriptChanged) this.prefetch.clear();
    if (!this.o.leader) {
      // a follower plays the step the narrating device is on
      if (p.step !== this.i || scriptChanged) this.goto(p.step);
      return;
    }
    if ((p.control?.seq ?? 0) <= this.appliedSeq) return;
    this.appliedSeq = p.control.seq;
    switch (p.control.action) {
      case "pause": this.pause(); break;
      case "resume": this.resume(); break;
      case "goto": case "replace_script": this.goto(p.control.step ?? 0); break;
      case "replay": this.replay(); break;
      case "append": if (!this.narration || this.i >= this.p.script.length - 1) void this.play(this.i + 1); break;
    }
  }
  private emit(playing: boolean) {
    this.on.state({ playing, paused: this.pausedByUser || !!this.narration?.paused, step: this.i, steps: this.p?.script.length ?? 0, voice: this.narration?.provider ?? "", problem: this.problemText(), mechanism: this.mech });
  }
  /** Another device took the narration (the one in the call): this one goes quiet and follows from the given step. */
  demote(step: number) {
    if (!this.o.leader) return;
    this.o.leader = false; this.token++;
    this.narration?.stop();
    for (const v of this.prefetch.values()) void v.then((n) => n.stop()).catch(() => {});
    this.prefetch.clear();
    this.goto(step);
  }
  get presenting() { return !!this.narration && !this.narration.paused && !this.pausedByUser; }
  get index() { return this.i; }
  /** One line the brain reads with whatever the owner says during the presentation. */
  context() {
    const st = this.p?.script[this.i]; if (!st) return "";
    const c = st.cues.find((x) => "part" in x) as { part?: string } | undefined;
    const name = c?.part ? this.e.find(this.part(c.part))?.name ?? c.part : null;
    return `[Apresentação 3D "${this.p.scene.title}": etapa ${this.i + 1} de ${this.p.script.length}${st.title ? ` (${st.title})` : ""}${name ? `, peça na tela: ${name} (id ${c!.part})` : ""}, ${this.pausedByUser || this.narration?.paused ? "pausada" : "em andamento"}. Use spatial_direct ou spatial_present.]`;
  }
  /** End of the session: voice, downloads, timers stop; the engine (GPU, memory) is released by its owner. */
  stop() { this.token++; this.mechToken++; this.e.mechanism(false); this.abort.abort(); this.narration?.stop(); for (const v of this.prefetch.values()) void v.then((n) => n.stop()).catch(() => {}); this.prefetch.clear(); }
}
