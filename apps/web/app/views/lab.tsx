"use client";
/**
 * NOMAD Spatial: the 3D lab. Open a GLB/GLTF/STEP/OBJ/STL, take it apart, isolate, see through, measure, pin notes,
 * move parts, and talk to it (typed or by voice; the brain can drive it too through spatial_command).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { LIBRARY, type LibraryModelId, type SpatialCommand } from "@nomad/shared";
import { LabEngine, fingerprint, formatOf, type Note, type PartInfo, type SceneState } from "../lab/engine";
import { CURRENT, parseLocal, runCommand } from "../lab/commands";
import { fetchLibraryModel } from "../lab/director";
import { labBridge } from "../lab/bridge";
import { loadGestures } from "../lab/load";
import { useApp } from "../ui";

const SAMPLE = {
  name: "ChronographWatch.glb", url: "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/ChronographWatch/glTF-Binary/ChronographWatch.glb",
  credit: "Chronograph Watch: © 2025 Darmstadt Graphics Group, CC BY 4.0, adaptado por Eric Chadwick, a partir de \"Chronograph Watch Mudmaster\" de graphiccompressor (CC BY 4.0). Khronos Group glTF Sample Assets.",
};
const IDB = "nomad-lab";
async function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const db = await new Promise<IDBDatabase>((ok, fail) => { const r = indexedDB.open(IDB, 1); r.onupgradeneeded = () => r.result.createObjectStore("files"); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
    return await new Promise<T>((ok, fail) => { const q = run(db.transaction("files", mode).objectStore("files")); q.onsuccess = () => ok(q.result); q.onerror = () => fail(q.error); });
  } catch { return undefined; }
}

export default function Lab() {
  const { voice, send, data } = useApp();
  const host = useRef<HTMLDivElement>(null);
  const eng = useRef<LabEngine | null>(null);
  // the 3D view itself can fail (the browser refuses or takes back the GPU context): only the view says so and recovers
  const [fault, setFault] = useState<{ text: string; retry: boolean } | null>(null);
  const [gen, setGen] = useState(0);
  const lastOpen = useRef<{ data: ArrayBuffer; name: string; credit?: string; lib?: LibraryModelId | null } | null>(null);
  const carry = useRef<SceneState | null>(null);
  const rebuilds = useRef<number[]>([]);
  const [model, setModel] = useState<{ name: string; fp: string; format: string; credit?: string } | null>(null);
  const [parts, setParts] = useState<PartInfo[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [exploded, setExploded] = useState(0);
  const [hidden, setHidden] = useState<string[]>([]);
  const [mode, setMode] = useState<"select" | "annotate" | "move">("select");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState("");
  const [say, setSay] = useState("");
  const [cmd, setCmd] = useState("");
  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState<{ part: string; point: [number, number, number] } | null>(null);
  const [noteText, setNoteText] = useState("");
  const [measure, setMeasure] = useState<string>("");
  const [gestures, setGestures] = useState<"off" | "on" | "starting">("off");
  const [gestureNote, setGestureNote] = useState("");
  const [libId, setLibId] = useState<LibraryModelId | null>(null);
  const [mech, setMech] = useState(false);
  const gestureRun = useRef(0);
  const video = useRef<HTMLVideoElement>(null);
  const stopGestures = useRef<(() => void) | null>(null);
  const modelRef = useRef(model); modelRef.current = model;

  const refresh = useCallback(() => {
    const e = eng.current; if (!e) return;
    setParts(e.partList); setSel(e.selected); setExploded(e.exploded); setHidden(e.hiddenParts());
  }, []);

  const libRef = useRef<LibraryModelId | null>(null); libRef.current = libId;
  /**
   * What is open goes to the server, so the brain knows (names and sizes from the real geometry, never the file),
   * and what the screen shows now: hidden parts, opacities, selection, explosion, camera, mechanism, the outer shell.
   */
  const report = useCallback(() => {
    const e = eng.current, m = modelRef.current;
    void fetch("/api/spatial/state", { method: "POST", body: JSON.stringify(m && e?.hasModel ? {
      modelName: m.name, fingerprint: m.fp, format: m.format, units: e.units.label, selected: e.selected, exploded: Math.min(1, Math.round(e.exploded * 100) / 100),
      parts: e.partList.map((p) => ({ name: p.name, size: p.size, ...(p.material ? { material: p.material } : {}) })), source: m.credit ? SAMPLE.url : null,
      scene: { ...e.labScene(), library: libRef.current, conversation: voice.talk ? (voice.muted ? "silenciada" : "ativa") : "desligada" },
    } : { modelName: null }) }).catch(() => {});
  }, [voice.talk, voice.muted]);

  useEffect(() => {
    let e: LabEngine;
    try { e = new LabEngine(host.current!); }
    catch (err) {
      // the browser refused a 3D context (others open, GPU busy): the page stays; one automatic try a moment later
      const again = gen === 0 || rebuilds.current.length < 3;
      setFault({ text: `${(err as Error).message}${again ? " Tentando de novo…" : ""}`, retry: true });
      if (again) { rebuilds.current.push(Date.now()); const t = setTimeout(() => setGen((g) => g + 1), 1500); return () => clearTimeout(t); }
      return;
    }
    eng.current = e; setFault(null);
    // diagnostics only when a test asked for them (same switch as the presentation's effects trace)
    if ((globalThis as { __nomadCues?: unknown[] }).__nomadCues) (globalThis as { __nomadLab?: LabEngine }).__nomadLab = e;
    e.onChange = () => refresh();
    e.onPick = (part, point) => {
      if (e.mode === "annotate" && part && point) { setDraft({ part, point: e.localPoint(part, point) }); setNoteText(""); return; }
      e.select(part);
    };
    e.onContext = (st) => {
      if (st === "lost") setFault({ text: "A GPU tirou a cena 3D do navegador por um instante. Recuperando…", retry: false });
      else if (st === "restored") { setFault(null); refresh(); }
      else {
        // not given back: a new view is built, with the same model and the same state (parts, explosion, camera)
        const now = Date.now(); rebuilds.current = rebuilds.current.filter((t) => now - t < 60_000);
        if (rebuilds.current.length >= 3) { setFault({ text: "A cena 3D caiu várias vezes seguidas neste aparelho. Toque para tentar de novo.", retry: true }); return; }
        rebuilds.current.push(now);
        carry.current = e.captureState();
        setFault({ text: "Reconstruindo a cena 3D com o mesmo estado…", retry: false });
        setGen((g) => g + 1);
      }
    };
    // after a rebuild the same model comes back from memory; otherwise the last model opened (kept only in this browser)
    if (gen > 0 && lastOpen.current) { const o = lastOpen.current; void open(o.data, o.name, o.credit, { keep: true }).then(() => { if (o.lib) setLibId(o.lib); }); }
    else void idb<{ name: string; data: ArrayBuffer; credit?: string }>("readonly", (s) => s.get("last") as IDBRequest<{ name: string; data: ArrayBuffer; credit?: string }>).then((f) => { if (f) void open(f.data, f.name, f.credit); });
    const beat = setInterval(report, 60_000);
    return () => { clearInterval(beat); e.dispose(); if (eng.current === e) eng.current = null; };
  }, [gen]); // eslint-disable-line react-hooks/exhaustive-deps
  // leaving the lab: the camera, the gestures and the lab's place in the conversation go with it
  useEffect(() => () => { gestureRun.current++; stopGestures.current?.(); labBridge.intent = null; labBridge.context = null; void fetch("/api/spatial/state", { method: "POST", body: JSON.stringify({ modelName: null }) }).catch(() => {}); }, []);

  async function open(data: ArrayBuffer, name: string, credit?: string, o: { keep?: boolean } = {}) {
    const format = formatOf(name); const e = eng.current;
    if (!format || !e) { setBusy(`Formato não suportado: ${name}. Use GLB, GLTF, STEP, OBJ ou STL.`); return; }
    if (!o.keep) setBusy(format === "step" ? "Lendo o STEP (o leitor é baixado na primeira vez)…" : "Abrindo o modelo…");
    try {
      const fp = await fingerprint(data);
      await e.load(data, format, name);
      if (eng.current !== e) return; // the view was rebuilt while this loaded
      // a rebuilt view gets back exactly what was on the table
      if (o.keep && carry.current) { const lib = lastOpen.current?.lib; e.restoreState(carry.current, lib ? LIBRARY[lib]?.mechanisms[0]?.speeds : undefined); carry.current = null; setFault(null); }
      lastOpen.current = { data, name, credit, lib: o.keep ? lastOpen.current?.lib ?? null : null };
      setModel({ name, fp, format, credit }); modelRef.current = { name, fp, format, credit };
      setBusy(""); if (!o.keep) { setSay(""); setMeasure(""); setDraft(null); }
      if (!o.keep) void idb("readwrite", (s) => s.put({ name, data, credit }, "last"));
      const r = await fetch(`/api/spatial/notes?fp=${fp}`).then((x) => x.json()).catch(() => ({ notes: [] }));
      setNotes(r.notes ?? []); e.setNotes(r.notes ?? []);
      refresh(); report();
    } catch (err) { setBusy(`Não consegui abrir ${name}: ${(err as Error).message}`); }
  }
  async function openFile(f: File | undefined) { if (f) await open(await f.arrayBuffer(), f.name); }
  /** A model of the permanent library, opened here to explore by hand (explode in removal order, mechanism). */
  async function openLibrary(id: LibraryModelId) {
    const e = LIBRARY[id]; if (!e) return;
    setBusy(`Abrindo ${e.title}…`); setMech(false);
    try { await open(await fetchLibraryModel(id), `${e.title}.glb`, "Biblioteca NOMAD: reconstrução de engenharia em CAD (fontes na apresentação)"); setLibId(id); if (lastOpen.current) lastOpen.current.lib = id; }
    catch (err) { setBusy(`Não consegui abrir ${e.title}: ${(err as Error).message}`); }
  }
  /** The same presentation the brain opens after recognizing the object on camera, started by hand. */
  async function present(id: LibraryModelId) {
    const e = LIBRARY[id]; if (!e) return;
    setBusy("Preparando a apresentação…");
    const scene = { title: e.title, object: e.object, representation: "engineering_reconstruction", model: { library: id }, sources: e.sources.slice(0, 1) };
    const r = await fetch("/api/spatial/present", { method: "POST", body: JSON.stringify({ op: "create", scene }) }).then((x) => x.json()).catch(() => null);
    setBusy(r?.presentation_id ? "" : `Não abri a apresentação: ${r?.error ?? "sem conexão"}`);
    if (r?.presentation_id) dispatchEvent(new Event("nomad-touch"));
  }
  function toggleMechanism() {
    const e = eng.current; if (!e?.mechanismInfo || !libId) return;
    const on = !mech; e.mechanism(on, LIBRARY[libId]?.mechanisms[0]?.speeds); setMech(on);
  }
  async function openSample() {
    setBusy("Baixando o modelo de exemplo (7 MB)…");
    try { const r = await fetch(SAMPLE.url); if (!r.ok) throw new Error(`HTTP ${r.status}`); await open(await r.arrayBuffer(), SAMPLE.name, SAMPLE.credit); }
    catch (err) { setBusy(`Não consegui baixar o exemplo: ${(err as Error).message}`); }
  }

  /** One command, from the box, the voice or the brain. Explain and annotate need the server; the rest is local. */
  const focusPart = useRef<string | null>(null);
  const run = useCallback(async (c: SpatialCommand): Promise<{ ok: boolean; text: string }> => {
    const e = eng.current; if (!e) return { ok: false, text: "A cena 3D está sendo reconstruída; tente em um instante." };
    if (c.action === "annotate") {
      const p = c.part ? e.find(c.part)?.name : e.selected; const m = modelRef.current;
      if (!p || !m) return { ok: false, text: "Diga em qual peça anotar." };
      const r = await fetch("/api/spatial/notes", { method: "POST", body: JSON.stringify({ fingerprint: m.fp, part: p, point: [0, 0, 0], text: c.text ?? "" }) }).then((x) => x.json());
      if (!r.note) return { ok: false, text: r.error ?? "Não salvei a anotação." };
      setNotes((ns) => { const all = [...ns, r.note]; e.setNotes(all); return all; });
      return { ok: true, text: `Anotei em ${p}.` };
    }
    if (c.action === "explain") return explain(c.part);
    const out = runCommand(e, c, { speeds: libRef.current ? LIBRARY[libRef.current]?.mechanisms[0]?.speeds : undefined });
    if (c.action === "measure" && out.ok) setMeasure(out.text);
    if (out.ok && (c.part || c.parts?.length)) focusPart.current = e.find(c.part ?? c.parts?.[0])?.name ?? focusPart.current;
    refresh(); report();
    return out;
  }, [refresh, report]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * A plain command done here, now, with no wait for the brain ("explode", "isola o virabrequim", "carcaça a 15%").
   * null = not one, or a part this file does not have: then the brain gets it, with the real scene.
   */
  /** "essa peça" → the selected part, or the last one talked about; nothing in focus = ask the brain (it asks you). */
  const pointTo = (c: SpatialCommand): SpatialCommand | null => {
    const cur = eng.current?.selected ?? focusPart.current;
    const fix = (x?: string) => (x === CURRENT ? cur ?? null : x);
    if (c.part === CURRENT && !cur) return null;
    if (c.except?.includes(CURRENT) && !cur) return null;
    return { ...c, part: fix(c.part) ?? undefined, except: c.except?.map((x) => fix(x)!).filter(Boolean) };
  };
  const quick = (text: string): string | null => {
    const raw = parseLocal(text), e = eng.current;
    const c = raw ? pointTo(raw) : null;
    if (!c || !e?.hasModel || c.action === "explain" || c.action === "annotate") return null;
    const out = runCommand(e, c, { speeds: libRef.current ? LIBRARY[libRef.current]?.mechanisms[0]?.speeds : undefined });
    if (!out.ok) return null;
    if (c.part || c.parts?.length) focusPart.current = e.find(c.part ?? c.parts?.[0])?.name ?? focusPart.current;
    if (c.action === "measure") setMeasure(out.text);
    setSay(out.text); refresh(); report();
    return out.text;
  };
  /** The scene for the brain, in one block (the full list of parts is in spatial_state). */
  const context = (): string => {
    const e = eng.current, m = modelRef.current; if (!e?.hasModel || !m) return "";
    const s = e.labScene(), names = e.partList.map((p) => p.name), op = Object.entries(s.opacity);
    const lib = libRef.current ? ` (biblioteca: ${LIBRARY[libRef.current]?.title})` : "";
    const shown = names.slice(0, 40).join(", ") + (names.length > 40 ? ` … (+${names.length - 40}; todas em spatial_state)` : "");
    return [`[Laboratório 3D: ${m.name}${lib}] ${s.parts} peças, ${s.visible} visíveis.`,
      `Selecionada: ${s.selected ?? "nenhuma"}${focusPart.current && focusPart.current !== s.selected ? `; última peça citada: ${focusPart.current}` : ""}. Explosão: ${s.explode}%${s.spread !== 1 ? `, afastamento ${s.spread}x` : ""}.`,
      s.hidden.length ? `Ocultas: ${s.hidden.slice(0, 12).join(", ")}${s.hidden.length > 12 ? ` e mais ${s.hidden.length - 12}` : ""}.` : "",
      op.length ? `Opacidade: ${op.slice(0, 12).map(([k, v]) => `${k} ${v}%`).join(", ")}.` : "",
      s.shell.length ? `Carcaça (camada externa): ${s.shell.join(", ")}.` : "",
      s.mechanism ? `Mecanismo: ${s.mechanism}.` : "",
      `Câmera: ${s.camera.yaw}° de giro, ${s.camera.pitch}° de altura.`,
      `Peças: ${shown}.`,
      "Para mexer: spatial_command (nome exato; parts para várias; opacity com all/except; restore = remontar tudo) e confira a linha Tela do resultado."].filter(Boolean).join(" ");
  };
  const quickRef = useRef(quick); quickRef.current = quick;
  const contextRef = useRef(context); contextRef.current = context;
  useEffect(() => { labBridge.intent = (t) => quickRef.current(t); labBridge.context = () => contextRef.current(); return () => { labBridge.intent = null; labBridge.context = null; }; }, []);

  // a reply of the NOMAD to something asked from here shows on the table (and is spoken; in a conversation the call speaks it)
  const awaiting = useRef<{ since: number; speak: boolean } | null>(null);
  useEffect(() => {
    const w = awaiting.current, last = data?.chat?.at(-1) as { role: string; content: string; createdAt: string } | undefined;
    if (!w || !last || last.role === "user" || new Date(last.createdAt).getTime() < w.since - 2000) return;
    awaiting.current = null; setSay(last.content.replace(/[#*_`>]/g, "").slice(0, 600));
    if (w.speak && !voice.talk) voice.say(last.content);
  }, [data?.chat]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Anything that is not a plain command goes to the brain with the scene (the conversation adds it), like any message. */
  async function askBrain(text: string, speak: boolean) {
    const f = new FormData(); f.set("message", text); f.set("nonce", crypto.randomUUID());
    awaiting.current = { since: Date.now(), speak };
    setSay("Enviado ao NOMAD…");
    const ok = await send(f);
    if (!ok) { awaiting.current = null; setSay("Não consegui enviar ao NOMAD."); }
    return ok;
  }

  /** The brain explains from the file's real data (names, sizes, materials, the scene); the answer is spoken. */
  async function explain(part?: string) {
    const e = eng.current, m = modelRef.current; if (!e || !m) return { ok: false, text: "Nenhum modelo aberto." };
    const p = part ? e.find(part) : e.selected ? e.find(e.selected) : focusPart.current ? e.find(focusPart.current) : undefined;
    const facts = p ? ` Dados do arquivo: ${e.sizeText(p.info.size)}${p.info.material ? `, material "${p.info.material}"` : ""}, ${p.info.triangles} triângulos.` : "";
    const ok = await askBrain(`Me explica ${p ? `a peça "${p.info.name}"` : "este modelo"} em até 3 frases faladas, só com dados reais e dizendo o que o arquivo não traz.${facts}`, true);
    return { ok, text: ok ? "Perguntei ao NOMAD." : "Falhou." };
  }

  // commands from the brain (spatial_command): fetched while this screen is open
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (stop || document.hidden || !eng.current?.hasModel) return;
      const r = await fetch("/api/spatial/commands").then((x) => x.json()).catch(() => null);
      for (const c of r?.commands ?? []) {
        const out = await run(c.command).catch((err) => ({ ok: false, text: (err as Error).message }));
        if (out.text) setSay(out.text);
        // the brain gets what the screen really shows after the command, not only that it was done
        const line = eng.current?.hasModel ? ` ${eng.current.stateLine()}` : "";
        await fetch("/api/spatial/commands", { method: "POST", body: JSON.stringify({ id: c.id, ok: out.ok, result: `${out.text || "feito"}${line}` }) }).catch(() => {});
      }
    };
    // in a conversation the brain's commands are picked up faster (the owner is waiting, hands busy)
    const t = setInterval(tick, voice.talk ? 400 : 1200);
    return () => { stop = true; clearInterval(t); };
  }, [run, voice.talk]);

  async function submit(text: string) {
    const t = text.trim(); if (!t) return; setCmd("");
    if (quick(t)) return;
    const local = parseLocal(t);
    if (local?.action === "explain") { await explain(local.part); return; }
    // not a plain command (or a part this file does not have): the brain gets it with the real scene and drives the lab
    await askBrain(t, false);
  }
  // ---------- hands-free conversation: one click, then it listens, answers and listens again by itself ----------
  const startedTalk = useRef(false);
  const voiceRef = useRef(voice); voiceRef.current = voice;
  function startTalk() { startedTalk.current = true; dispatchEvent(new Event("nomad-touch")); voice.setTalk(true); }
  function endTalk() { startedTalk.current = false; voice.setTalk(false); }
  // a conversation started here ends when the lab closes: no microphone stays open behind another screen
  useEffect(() => () => { if (startedTalk.current && voiceRef.current.talk) voiceRef.current.setTalk(false); }, []);
  const talkState = !voice.talk ? null : voice.muted ? "Silenciado" : voice.speaking ? "Falando" : voice.listening ? (voice.awake ? "Ouvindo" : "Em espera") : "Processando";

  async function saveNote() {
    if (!draft || !noteText.trim() || !model) return;
    const r = await fetch("/api/spatial/notes", { method: "POST", body: JSON.stringify({ fingerprint: model.fp, part: draft.part, point: draft.point, text: noteText.trim() }) }).then((x) => x.json());
    if (r.note) { const all = [...notes, r.note]; setNotes(all); eng.current?.setNotes(all); }
    setDraft(null); setNoteText("");
  }
  async function dropNote(id: string) {
    await fetch(`/api/spatial/notes?id=${id}`, { method: "DELETE" });
    const all = notes.filter((n) => n.id !== id); setNotes(all); eng.current?.setNotes(all);
  }
  async function toggleGestures() {
    // off is immediate, also while it is still starting: the starter sees the new attempt number and releases the camera
    if (gestures !== "off") { gestureRun.current++; stopGestures.current?.(); stopGestures.current = null; setGestures("off"); setGestureNote(""); return; }
    const run = ++gestureRun.current;
    setGestures("starting");
    try {
      const { startGestures } = await loadGestures();
      const stop = await startGestures(video.current!, {
        orbit: (dx, dy) => eng.current?.orbit(dx, dy), zoom: (k) => eng.current?.dolly(k), toggle: () => { const e = eng.current; if (e) { e.explode(e.exploded > 0.5 ? 0 : 1); } }, status: setGestureNote,
      }, () => run !== gestureRun.current);
      if (run !== gestureRun.current) { stop(); return; }
      stopGestures.current = stop; setGestures("on");
    } catch (err) { if (run === gestureRun.current) { setGestureNote(`Gestos indisponíveis: ${(err as Error).message}`); setGestures("off"); } }
  }
  const setM = (m: "select" | "annotate" | "move") => { setMode(m); eng.current?.setMode(m); };
  const selInfo = parts.find((p) => p.name === sel);
  const shown = parts.filter((p) => !filter || p.name.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="lab" onDragOver={(ev) => ev.preventDefault()} onDrop={(ev) => { ev.preventDefault(); void openFile(ev.dataTransfer.files[0]); }}>
      <div ref={host} className="lab-stage" data-mode={mode} />
      <header className="lab-top">
        <strong className="lab-title">{model ? model.name : "Laboratório 3D"}</strong>
        <label className="lab-btn">Abrir modelo<input type="file" accept=".glb,.gltf,.step,.stp,.obj,.stl" hidden onChange={(ev) => { void openFile(ev.target.files?.[0]); ev.target.value = ""; }} /></label>
        <button className="lab-btn" onClick={() => void openSample()}>Exemplo</button>
        <select className="lab-btn" aria-label="Biblioteca 3D" value="" onChange={(ev) => { const id = ev.target.value as LibraryModelId; if (id) void openLibrary(id); }}>
          <option value="">Biblioteca 3D…</option>
          {Object.values(LIBRARY).map((x) => <option key={x!.id} value={x!.id}>{x!.title}</option>)}
        </select>
        {libId && model?.name.startsWith(LIBRARY[libId]?.title ?? "\u0000") && <>
          <button className="lab-btn" onClick={() => void present(libId)} title="Apresentação com voz, como o GPT faz depois de reconhecer o objeto">Apresentar</button>
          {eng.current?.mechanismInfo && <button className="lab-btn" aria-pressed={mech} onClick={toggleMechanism} title="Simulação cinemática ilustrativa, em câmera lenta">{mech ? "Parar mecanismo" : "Mecanismo"}</button>}
        </>}
        <span className="lab-sep" />
        <div className="lab-seg" role="group" aria-label="Modo">
          {(["select", "annotate", "move"] as const).map((m) => <button key={m} aria-pressed={mode === m} onClick={() => setM(m)}>{m === "select" ? "Selecionar" : m === "annotate" ? "Anotar" : "Mover"}</button>)}
        </div>
        <button className="lab-btn" disabled={parts.length < 2} onClick={() => void run({ action: exploded > 0.5 ? "assemble" : "explode", value: 1 }).then((o) => setSay(o.text))}>{exploded > 0.5 ? "Montar" : "Explodir"}</button>
        <button className="lab-btn" disabled={!model} onClick={() => void run({ action: "reset" }).then((o) => setSay(o.text))}>Resetar</button>
        <button className="lab-btn" aria-pressed={gestures === "on"} onClick={() => void toggleGestures()}>{gestures === "on" ? "Desligar gestos" : gestures === "starting" ? "Ligando…" : "Gestos"}</button>
      </header>

      {parts.length > 0 && (
        <aside className="lab-tree">
          <input className="lab-filter" placeholder={`${parts.length} peças`} value={filter} onChange={(ev) => setFilter(ev.target.value)} />
          <ul>{shown.map((p) => (
            <li key={p.name} aria-current={p.name === sel} data-hidden={hidden.includes(p.name)}>
              <button onClick={() => { eng.current?.select(p.name); }}>{p.name}</button>
              <button className="lab-eye" title={hidden.includes(p.name) ? "Mostrar" : "Esconder"} onClick={() => void run({ action: hidden.includes(p.name) ? "show" : "hide", part: p.name })}>{hidden.includes(p.name) ? "○" : "●"}</button>
            </li>))}</ul>
        </aside>
      )}

      {selInfo && (
        <aside className="lab-side">
          <h3>{selInfo.name}</h3>
          <dl>
            <dt>Tamanho</dt><dd>{eng.current?.sizeText(selInfo.size)}</dd>
            {selInfo.material && <><dt>Material</dt><dd>{selInfo.material}</dd></>}
            <dt>Geometria</dt><dd>{selInfo.triangles.toLocaleString("pt-BR")} triângulos{selInfo.meshes > 1 ? ` em ${selInfo.meshes} malhas` : ""}</dd>
          </dl>
          <label className="lab-range">Opacidade<input type="range" min={0.05} max={1} step={0.05} defaultValue={eng.current?.opacityOf(selInfo.name) ?? 1} key={selInfo.name}
            onChange={(ev) => eng.current?.transparent(selInfo.name, Number(ev.target.value))} /></label>
          <div className="lab-actions">
            <button onClick={() => void run({ action: "isolate", part: selInfo.name }).then((o) => setSay(o.text))}>Isolar</button>
            <button onClick={() => void run({ action: "show_all" }).then((o) => setSay(o.text))}>Mostrar tudo</button>
            <button onClick={() => void run({ action: "measure", part: selInfo.name }).then((o) => setSay(o.text))}>Medir</button>
            <button onClick={() => void run({ action: "focus", part: selInfo.name })}>Focar</button>
            <button onClick={() => void explain(selInfo.name)}>Explicar</button>
          </div>
          {notes.filter((n) => n.part === selInfo.name).length > 0 && <ul className="lab-notes">{notes.filter((n) => n.part === selInfo.name).map((n) => <li key={n.id}>{n.text}<button aria-label="Apagar anotação" onClick={() => void dropNote(n.id)}>×</button></li>)}</ul>}
        </aside>
      )}

      {draft && (
        <div className="lab-draft">
          <span>Anotação em <b>{draft.part}</b></span>
          <input autoFocus value={noteText} onChange={(ev) => setNoteText(ev.target.value)} onKeyDown={(ev) => { if (ev.key === "Enter") void saveNote(); if (ev.key === "Escape") setDraft(null); }} placeholder="Escreva e Enter" />
          <button onClick={() => void saveNote()}>Salvar</button><button onClick={() => setDraft(null)}>Cancelar</button>
        </div>
      )}

      {fault && (
        <div className="lab-fault" role="alert">
          <p>{fault.text}</p>
          {fault.retry && <button className="lab-btn" onClick={() => { rebuilds.current = []; carry.current = eng.current?.hasModel ? eng.current.captureState() : carry.current; setFault(null); setGen((g) => g + 1); }}>Tentar de novo</button>}
        </div>
      )}
      {!model && !busy && !fault && (
        <div className="lab-empty">
          <p>Arraste um modelo para cá ou use Abrir modelo.</p>
          <p className="hint">GLB, GLTF, STEP, OBJ e STL. O arquivo fica só neste navegador; o NOMAD recebe apenas os nomes e as medidas das peças.</p>
        </div>
      )}

      <footer className="lab-bottom">
        {(busy || say || measure) && <p className="lab-say" role="status">{busy || say || measure}</p>}
        <form onSubmit={(ev) => { ev.preventDefault(); void submit(cmd); }} className="lab-cmd">
          <input value={cmd} onChange={(ev) => setCmd(ev.target.value)} placeholder='Diga ou escreva: "explode", "isola o Bezel Frame", "deixa o Glass Face transparente", "mede o modelo"' />
          {!talkState ? <button type="button" className="lab-mic" aria-label="Iniciar conversa" title="Conversar com o NOMAD: ele fica ouvindo até você encerrar" onClick={startTalk}>●</button>
            : <div className="lab-talk" data-state={talkState} role="group" aria-label="Conversa com o NOMAD">
                <span className="lab-talk-state" aria-live="polite"><i aria-hidden />{talkState}</span>
                <button type="button" aria-pressed={voice.muted} aria-label={voice.muted ? "Ativar microfone" : "Silenciar microfone"} onClick={() => voice.setMuted(!voice.muted)}>{voice.muted ? "Ativar" : "Silenciar"}</button>
                <button type="button" aria-label="Encerrar conversa" onClick={endTalk}>Encerrar</button>
              </div>}
        </form>
        {model?.credit && <p className="lab-credit">{model.credit}</p>}
      </footer>

      <div className="lab-cam" data-on={gestures !== "off"}>
        <video ref={video} muted playsInline />
        {gestures === "on" && <span className="lab-rec">câmera ligada</span>}
        {gestureNote && <small>{gestureNote}</small>}
      </div>
    </div>
  );
}
