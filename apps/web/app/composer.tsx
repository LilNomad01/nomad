"use client";
import { chime } from "./voice";
import { useEffect, useRef, useState } from "react";
import { filesFrom, prepare } from "./attach";
import { Icon } from "./icons";
import { useApp } from "./ui";

export function Composer({ autoFocus, suggestions }: { autoFocus?: boolean; suggestions?: { label: string; text: string }[] }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const { data, send, voice } = useApp();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [workspace, setWorkspace] = useState<string | null>(null);
  const [projectId, setProjectId] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [note, setNote] = useState("");
  const previews = useRef(new Map<File, string>());
  useEffect(() => () => { previews.current.forEach((u) => URL.revokeObjectURL(u)); }, []);
  const urlOf = (f: File) => { let u = previews.current.get(f); if (!u) { u = URL.createObjectURL(f); previews.current.set(f, u); } return u; };
  /** Paste, drop or pick: up to 4 files, big photos resized so they fit. */
  async function add(raw: File[]) {
    if (!raw.length) return;
    const ready: File[] = [], problems: string[] = [];
    for (const f of raw) { const r = await prepare(f); if (r instanceof File) ready.push(r); else problems.push(r.error); }
    setFiles((cur) => { const all = [...cur, ...ready]; if (all.length > 4) problems.push("Até 4 arquivos por mensagem."); return all.slice(0, 4); });
    setNote(problems.join(" "));
    area.current?.focus();
  }
  const drop = (f: File) => { const u = previews.current.get(f); if (u) URL.revokeObjectURL(u); previews.current.delete(f); setFiles((cur) => cur.filter((x) => x !== f)); };
  const folder = workspace ?? data.engine.workspaces[0] ?? "";

  const sending = useRef(false); // state updates are not instant: a ref stops Enter + click (or dictation) from sending twice
  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (sending.current || busy || (!text.trim() && !files.length)) return;
    sending.current = true; setBusy(true);
    const form = new FormData();
    form.set("message", text); form.set("workspace", folder); form.set("projectId", projectId); form.set("nonce", crypto.randomUUID());
    files.forEach((f) => form.append("files", f));
    // inside the Mac app: wake the engine on this Mac right away instead of waiting for its next check
    try { (window as any).webkit?.messageHandlers?.nomad?.postMessage("wake"); } catch {}
    // the box clears at once; if sending fails, what you wrote comes back
    const keep = { text, files };
    setText(""); setFiles([]); setNote(""); if (area.current) area.current.style.height = "auto";
    if (await send(form)) { chime("send"); keep.files.forEach((f) => { const u = previews.current.get(f); if (u) URL.revokeObjectURL(u); previews.current.delete(f); }); }
    else { setText((t) => t || keep.text); setFiles((f) => (f.length ? f : keep.files)); }
    setBusy(false); sending.current = false;
  }

  return (
    <div className="ask">
      <form onSubmit={submit} className="composer glass" data-drag={drag}
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrag(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false); }}
        onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setDrag(false); void add(filesFrom(e.dataTransfer.files)); }}>
        <textarea ref={area} autoFocus={autoFocus} value={text} rows={2} aria-label="Pedido para o NOMAD" placeholder="Pergunte ou peça algo ao NOMAD (cole ou arraste fotos aqui)"
          onChange={(e) => { setText(e.target.value); dispatchEvent(new Event("nomad-typing")); e.target.style.height = "auto"; e.target.style.height = `${e.target.scrollHeight}px`; }}
          onPaste={(e) => { const got = filesFrom(e.clipboardData?.items); if (got.length) { e.preventDefault(); void add(got); } }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }} />
        {files.length > 0 && <div className="files">{files.map((f, i) => (
          <span key={`${f.name}-${i}`} className="file-chip">
            {f.type.startsWith("image/") ? <img src={urlOf(f)} alt="" /> : null}<span className="truncate">{f.name}</span>
            <button type="button" aria-label={`Remover ${f.name}`} onClick={() => drop(f)}>×</button>
          </span>))}</div>}
        {note && <p className="hint" role="status">{note}</p>}
        <div className="bar">
          <label className="btn cursor-pointer" title="Anexar arquivos"><Icon name="Anexar" size={15} /><span className="hide-phone">Anexar</span>
            <input type="file" multiple hidden accept="image/*,.txt,.md,.csv,.json,.ts,.tsx,.js,.py,.html,.css" onChange={(e) => { void add(filesFrom(e.target.files)); e.target.value = ""; }} /></label>
          {data.engine.workspaces.length > 0 && (
            <select className="btn" value={folder} onChange={(e) => setWorkspace(e.target.value)} aria-label="Pasta autorizada para os agentes">
              <option value="">Sem pasta</option>{data.engine.workspaces.map((w: string) => <option key={w} value={w}>Pasta {w}</option>)}
            </select>
          )}
          {data.projects.length > 0 && (
            <select className="btn" value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Projeto">
              <option value="">Sem projeto</option>{data.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          <span className="ml-auto" />
          {voice.listening && <span className="rec" role="status">Microfone ligado</span>}
          <button type="button" className="btn voice-btn" aria-pressed={voice.talk} onClick={() => voice.setTalk(!voice.talk)} title="Conversar por voz: ouve, responde falando e ouve de novo">
            <Icon name="Onda" size={15} /><span className="hide-phone">{voice.talk ? "Encerrar conversa" : "Conversar"}</span></button>
          <button type="button" className="btn mic" data-on={voice.listening} aria-label={voice.listening ? "Parar de ouvir" : "Ditar mensagem"} title="Falar em vez de digitar"
            onClick={() => voice.listening ? voice.stopListening() : voice.dictate((t, final) => { setText(t); if (final && t) setTimeout(() => area.current?.form?.requestSubmit(), 250); })}><Icon name="Microfone" size={15} /></button>
          <button className="btn primary send" disabled={busy || (!text.trim() && !files.length)} aria-label="Enviar"><Icon name="Enviar" size={15} /></button>
        </div>
      </form>
      {suggestions && !text && (
        <div className="chips">{suggestions.map((s) => <button key={s.label} className="chip" onClick={() => { setText(s.text); area.current?.focus(); }}>{s.label}</button>)}</div>
      )}
    </div>
  );
}

/** Honest line about who will pick the request up. The cloud brain is the brain; the Mac is optional. */
export function EngineNotice() {
  const { data, go } = useApp();
  if (data.engine.cloudBrain) return null; // a coordinator in the cloud is subscribed: it is told about each message at once
  if (data.engine.localBrain && data.engine.online && data.engine.brainOk) return null; // the owner chose the Mac as backup and it is on
  return (
    <p className="notice" role="status">
      Nenhum GPT na nuvem está inscrito nos eventos do NOMAD: a mensagem fica guardada e ninguém assume ainda.{" "}
      <button className="underline" onClick={() => go("Ajustes")}>Concluir a ligação do dot</button>
    </p>
  );
}
