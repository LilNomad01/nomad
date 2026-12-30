"use client";
/**
 * The 3D table of a presentation directed by the brain: the same on the Mac and on the iPhone. The device in the
 * call narrates (leader) and reports each step; the others follow it silently with captions. In a call it fills the
 * call screen without ending it. When the presentation ends, the voice, downloads, GPU and memory are released.
 */
import { useEffect, useRef, useState } from "react";
import { LIBRARY, REPRESENTATION_LABEL, SIMULATION_NOTE, type LibraryModelId, type SceneStep } from "@nomad/shared";
import { LabEngine, type SceneState, type ViewState } from "./lab/engine";
import { Director, type InfoCard, type Presentation } from "./lab/director";

export type PresentationLight = { id: string; title: string; revision: number; step: number; status: string; control: { seq: number; action: string; step?: number }; leader: string | null;
  viewRev?: number; asks?: { id: string; answer: unknown }[] };
type Full = Presentation & { view?: ViewState | null; viewRev?: number; hasTree?: boolean; asks?: { id: string; q: Parameters<LabEngine["measureQuery"]>[0] }[] };

export function deviceId() {
  try { let d = localStorage.getItem("nomad-device"); if (!d) { d = crypto.randomUUID(); localStorage.setItem("nomad-device", d); } return d; }
  catch { return (globalThis as { nomadDevice?: string }).nomadDevice ??= crypto.randomUUID(); }
}
const post = (body: Record<string, unknown>) => fetch("/api/spatial/present", { method: "POST", body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({}));
async function full(): Promise<Full | null> { const r = await fetch("/api/spatial/present", { cache: "no-store" }).then((x) => x.json()).catch(() => null); return r?.presentation ?? null; }

/** The director of the screen that narrates, reachable by the call (pause on your voice, local commands). */
export const stageControl: { director: Director | null; leader: boolean } = { director: null, leader: false };

/**
 * What the owner says during a presentation that the screen can do at once, without waking the brain:
 * pause, go on, show again, go back, put it back together. Anything else goes to the brain with the context.
 */
export function presentationIntent(text: string): string | null {
  const d = stageControl.director; if (!d) return null;
  const t = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[.!?,]/g, "").trim();
  if (/^(pausa|pausar|espera|pera|perai|para ai|segura)\b/.test(t)) { d.pause(); return "pause"; }
  if (/^(pode )?(remontar|remonta|monta de novo|fecha (isso|a apresentacao)|pode fechar)\b/.test(t)) { d.finish(); return "assemble"; }
  if (/\b(mostra (de novo|novamente)|repete|repetir|outra vez)\b/.test(t)) { d.replay(); return "replay"; }
  if (/^(volta|voltar|anterior)\b/.test(t)) { d.goto(d.index - 1); return "back"; }
  if (/^(proxim[ao]|avanca|pula)\b/.test(t)) { d.goto(d.index + 1); return "next"; }
  if (/^(pode )?(continua|continuar|seguir|segue|continue)\b/.test(t)) { d.resume(); return "resume"; }
  // quick table commands on a library model (the brain hears them too, with the context)
  const q = d.quick(t); if (q) return q;
  return null;
}
export const presentationContext = () => stageControl.director?.context() ?? "";

export function Stage({ light, inCall, onClose }: { light: PresentationLight; inCall: boolean; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const dir = useRef<Director | null>(null);
  const demoteRef = useRef<() => void>(() => {});
  const engRef = useRef<LabEngine | null>(null);
  const leadRef = useRef(false);
  const viewRev = useRef(-1);
  const answered = useRef(new Set<string>());
  /** The scene state from the server, applied on this screen; the narrating screen confirms what it shows. */
  const syncView = (f: Full) => {
    const e = engRef.current; if (!e || !e.hasModel) return;
    for (const a of f.asks ?? []) if (leadRef.current && !answered.current.has(a.id)) { answered.current.add(a.id); void post({ op: "answer", id: f.id, ask: a.id, answer: e.measureQuery(a.q) }); }
    const rev = f.viewRev ?? 0; if (rev === viewRev.current || !f.view) return;
    viewRev.current = rev;
    const lib = f.scene.model?.library ? LIBRARY[f.scene.model.library as LibraryModelId] : undefined;
    const mech = lib?.mechanisms.find((m) => m.id === f.view!.mechanism?.mechanism) ?? lib?.mechanisms[0];
    const settle = e.applyView(f.view, mech?.speeds);
    // the confirmation is what this screen shows once every transition has been drawn (a slow device takes longer)
    const confirm = (left: number) => {
      if (viewRev.current !== rev || engRef.current !== e) return;
      if (e.settling && left > 0) { setTimeout(() => confirm(left - 100), 100); return; }
      requestAnimationFrame(() => void post({ op: "applied", id: f.id, device: deviceId(), rev, report: e.viewReport() }));
    };
    if (leadRef.current) setTimeout(() => confirm(8000), settle);
  };
  const rev = useRef(0);
  const [p, setP] = useState<Presentation | null>(null);
  const [leader, setLeader] = useState(false);
  const [step, setStep] = useState<{ i: number; st: SceneStep } | null>(null);
  const [info, setInfo] = useState<InfoCard>(null);
  const [st, setSt] = useState({ playing: false, paused: false, step: 0, steps: 0, voice: "", problem: null as string | null, mechanism: false });
  const [sources, setSources] = useState(false);
  const [loading, setLoading] = useState(true);
  // the GPU can take the 3D context away: the table waits for it, or is rebuilt with the same state (the call goes on)
  const [gen, setGen] = useState(0);
  const [fault, setFault] = useState<string | null>(null);
  const carry = useRef<SceneState | null>(null);

  // one presentation = one engine and one director; everything is released when it goes
  useEffect(() => {
    let alive = true;
    // a refused 3D context is thrown here and handled by the table's own boundary (it tries again; the call stays)
    const engine = new LabEngine(host.current!); engRef.current = engine;
    engine.onContext = (s) => {
      if (s === "lost") setFault("Recuperando a cena 3D…");
      else if (s === "restored") setFault(null);
      else { carry.current = engine.captureState(); setFault("Reconstruindo a cena 3D…"); setGen((g) => g + 1); }
    };
    // diagnostics only when a test or the diagnostics page asked for them (the same switch as the effects trace)
    if ((globalThis as { __nomadCues?: unknown[] }).__nomadCues) (globalThis as { __nomadEngine?: LabEngine }).__nomadEngine = engine;
    const me = deviceId();
    let lead = false, beat: ReturnType<typeof setInterval> | null = null, lastReport: Record<string, unknown> = {};
    let demote = () => {};
    (async () => {
      const pres = await full(); if (!alive || !pres || pres.id !== light.id) return;
      const c = await post({ op: "claim", id: pres.id, device: me, in_call: inCall });
      lead = !!c.leader; leadRef.current = lead; if (!alive) return;
      setLeader(lead); setP(pres); rev.current = pres.revision;
      const d = new Director(engine, {
        step: (i, s) => setStep({ i, st: s }),
        info: setInfo,
        state: (s) => {
          setSt(s);
          if (lead) dispatchEvent(new CustomEvent("nomad-presenting", { detail: { on: s.playing && !s.paused } }));
        },
        report: (r) => { if (!lead) return; lastReport = r; void post({ op: "progress", id: pres.id, device: me, ...r }).then((x) => { if (x && x.ok === false) demote(); }); },
        finished: () => { if (lead) void post({ op: "end", id: pres.id }); onClose(); },
      }, { leader: lead });
      dir.current = d; stageControl.director = lead ? d : null; stageControl.leader = lead;
      // the server says another device narrates now: this one stops talking and follows
      demote = () => { if (!lead) return; lead = false; leadRef.current = false; setLeader(false); if (stageControl.director === d) { stageControl.director = null; stageControl.leader = false; } dispatchEvent(new CustomEvent("nomad-presenting", { detail: { on: false } })); if (beat) clearInterval(beat); void full().then((f) => d.demote(f?.step ?? 0)); };
      demoteRef.current = demote;
      const ok = await d.load(pres); if (!alive) return;
      setLoading(false);
      if (!ok) return;
      // the file's own assembly tree goes to the brain (a library model's is already known); then the saved state
      if (lead && !pres.hasTree) void post({ op: "tree", id: pres.id, device: me, tree: engine.componentTree() });
      syncView(pres);
      if (carry.current) {
        // rebuilt after a lost context: the table comes back as it was (parts, explosion, opacities, camera)
        const lib = pres.scene.model?.library ? LIBRARY[pres.scene.model.library as LibraryModelId] : undefined;
        engine.restoreState(carry.current, lib?.mechanisms[0]?.speeds); carry.current = null; setFault(null);
      }
      if (lead) {
        void d.play(pres.step);
        // still here: the narrating device beats every 8 s, so another one takes over only if this one disappears
        beat = setInterval(() => void post({ op: "progress", id: pres.id, device: me, ...(lastReport as object), camera: engine.cameraPose() }).then((x) => { if (x && x.ok === false) demote(); }), 8000);
      } else d.goto(pres.step);
    })();
    return () => {
      alive = false; if (beat) clearInterval(beat);
      dir.current?.stop(); dir.current = null;
      if (stageControl.director) { stageControl.director = null; stageControl.leader = false; }
      dispatchEvent(new CustomEvent("nomad-presenting", { detail: { on: false } }));
      engRef.current = null; viewRev.current = -1;
      engine.dispose(); // GPU buffers, textures, labels and the model in memory
    };
  }, [light.id, gen]); // eslint-disable-line react-hooks/exhaustive-deps

  // changes from the server: a new script, the brain's controls, or (for a follower) the leader's step
  useEffect(() => {
    const d = dir.current; if (!d || !p) return;
    if (leader && light.leader && light.leader !== deviceId()) { demoteRef.current(); return; }
    (async () => {
      let next: Presentation = { ...p, step: light.step, status: light.status, control: light.control, revision: light.revision };
      if (light.revision !== rev.current) { const f = await full(); if (!f || f.id !== p.id) return; next = f; rev.current = f.revision; setP(f); }
      d.update(next);
    })();
  }, [light.revision, light.step, light.control?.seq, light.status, light.leader]); // eslint-disable-line react-hooks/exhaustive-deps

  // the brain changed the scene (or asked for a measurement): fetch the state and apply it here
  useEffect(() => {
    if (!p) return;
    const pending = (light.asks ?? []).some((a) => !a.answer);
    if ((light.viewRev ?? 0) === viewRev.current && !pending) return;
    void full().then((f) => { if (f && f.id === p.id) syncView(f); });
  }, [light.viewRev, JSON.stringify((light.asks ?? []).map((a) => a.id)), p?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const scene = p?.scene;
  const steps = p?.script.length ?? 0;
  return (
    <div className="pres" data-in-call={inCall} data-mechanism={st.mechanism} aria-label={`Apresentação 3D: ${light.title}`}>
      <div ref={host} className="pres-gl" />
      <header className="pres-top">
        <div>
          <strong>{scene?.object.name ?? light.title}</strong>
          {scene?.object.manufacturer && <span className="hint"> · {scene.object.manufacturer}{scene.object.model ? ` ${scene.object.model}` : ""}</span>}
          {scene && <p className="pres-badge" data-kind={scene.representation}>{REPRESENTATION_LABEL[scene.representation]}</p>}
          {st.mechanism && <p className="pres-badge" data-kind="simulation">{SIMULATION_NOTE}</p>}
        </div>
        {!inCall && <button className="pres-x" onClick={() => { dir.current?.stop(); if (leader && p) void post({ op: "end", id: p.id }); onClose(); }} aria-label="Fechar a apresentação">×</button>}
      </header>

      {info && (
        <aside className="pres-info" key={info.part}>
          <h3>{info.name}</h3>
          {info.facts.length ? <ul>{info.facts.map((f, i) => <li key={i}>{f.text}</li>)}</ul> : <p className="hint">Sem dado técnico verificado sobre esta peça.</p>}
          {info.note && <p className="hint">{info.note}</p>}
          {info.facts[0]?.sources.length ? <p className="pres-src">Fonte: {info.facts[0].sources.map((s) => s.title).join("; ")}</p> : null}
        </aside>
      )}

      <footer className="pres-bottom">
        {loading && <p className="pres-caption">Preparando a mesa…</p>}
        {step && <p className="pres-caption" aria-live="polite">{step.st.say}</p>}
        {st.problem && <p className="pres-warn">{st.problem}</p>}
        {fault && <p className="pres-warn" role="status">{fault}</p>}
        <div className="pres-bar">
          <ol className="pres-dots" aria-label={`Etapa ${(step?.i ?? 0) + 1} de ${steps}`}>
            {p?.script.map((s, i) => <li key={i} data-on={i === step?.i} data-done={i < (step?.i ?? 0)} title={s.title ?? `Etapa ${i + 1}`} />)}
          </ol>
          {leader ? (
            <span className="pres-ctl">
              <button onClick={() => (st.paused ? dir.current?.resume() : dir.current?.pause())} aria-label={st.paused ? "Continuar" : "Pausar"}>{st.paused ? "Continuar" : "Pausar"}</button>
              <button onClick={() => dir.current?.replay()}>Repetir</button>
              <button onClick={() => dir.current?.finish()}>Remontar</button>
            </span>
          ) : <span className="hint">acompanhando o outro aparelho</span>}
          <button className="pres-link" onClick={() => setSources(!sources)} aria-expanded={sources}>Fontes</button>
        </div>
        {sources && scene && <ul className="pres-sources">{[...scene.sources, ...(scene.model?.library ? LIBRARY[scene.model.library as LibraryModelId]?.sources ?? [] : [])]
          .filter((s, i, all) => all.findIndex((x) => x.url === s.url) === i).map((s, i) => <li key={i}><a href={s.url} target="_blank" rel="noreferrer">{s.title}</a></li>)}
          {scene.model?.library ? <li>Modelo: biblioteca NOMAD, CAD próprio (reconstrução de engenharia)</li> : scene.model?.credit ? <li>Modelo: {scene.model.credit} ({scene.model.license})</li> : null}</ul>}
      </footer>
    </div>
  );
}
