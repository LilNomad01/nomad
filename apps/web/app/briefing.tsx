"use client";
import { useMemo, useState } from "react";
import { BRIEF_SECTIONS, briefing, diagnose, spokenBriefing } from "../lib/insights";
import { Drawer, useApp } from "./ui";
import { lsGet, lsSet } from "./store";

const KEY = "nomad-brief-sections";
const chosen = () => { const v = lsGet(KEY); return v ? v.split(",").filter(Boolean) : BRIEF_SECTIONS.map((s) => s.key); };

/** Personal briefing: only what is stored (tasks, approvals, agents' findings, routines), read on screen or aloud. */
export function Briefing({ onClose }: { onClose: () => void }) {
  const { data, go, voice } = useApp();
  const [keys, setKeys] = useState<string[]>(chosen);
  const [edit, setEdit] = useState(false);
  const sections = useMemo(() => briefing(data, keys), [data, keys]);
  const toggle = (k: string) => { const next = keys.includes(k) ? keys.filter((x) => x !== k) : [...keys, k]; setKeys(next); lsSet(KEY, next.join(",")); };
  return (
    <Drawer title="Briefing" onClose={onClose}>
      <p className="inline">
        <button className="btn primary" onClick={() => voice.say(spokenBriefing(sections))}>{voice.speaking ? "Falando…" : "Ouvir o briefing"}</button>
        {voice.speaking && <button className="btn" onClick={voice.stop}>Parar</button>}
        <button className="btn" aria-pressed={edit} onClick={() => setEdit(!edit)}>Escolher seções</button>
      </p>
      {edit && <div className="flex flex-wrap gap-2 my-3">{BRIEF_SECTIONS.map((s) => <button key={s.key} className="chip" aria-pressed={keys.includes(s.key)} onClick={() => toggle(s.key)}>{s.title}</button>)}</div>}
      <p className="hint">Feito só com o que está registrado no NOMAD, sem gastar o GPT. WhatsApp: não há integração oficial autorizada conectada, então o briefing sai só pelo app e pela voz.</p>
      {sections.map((s) => (
        <section key={s.key} className="brief">
          <h3>{s.title} {s.items.length > 0 && <span className="hint">{s.items.length}</span>}</h3>
          {!s.items.length ? <p className="hint">{s.empty}</p> : (
            <ul>{s.items.slice(0, 8).map((i, n) => (
              <li key={n}><button onClick={() => { if (i.ref) { go(i.ref.view as any, i.ref.focus); onClose(); } }}><span className="dot" data-tone={i.tone ?? "gray"} />{i.text}</button></li>
            ))}{s.items.length > 8 && <li className="hint">e mais {s.items.length - 8}</li>}</ul>
          )}
        </section>
      ))}
    </Drawer>
  );
}

/** Self-diagnosis block for the side panel: what is broken or stuck now, and the fix. Silent when all is well. */
export function Diagnosis() {
  const { data } = useApp();
  const list = diagnose(data).filter((d) => d.severity !== "info");
  const [open, setOpen] = useState<string | null>(null);
  if (!list.length) return null;
  return (
    <section className="block"><h4>Autodiagnóstico</h4>
      <div className="rows">{list.map((d) => (
        <div key={d.key} className="diag" data-sev={d.severity}>
          <button className="row" onClick={() => setOpen(open === d.key ? null : d.key)} aria-expanded={open === d.key}>
            <span className="dot" data-tone={d.severity === "error" ? "red" : "amber"} /><span className="min-w-0"><span className="block truncate">{d.title}</span>{d.recovered && <small>recuperação automática em andamento</small>}</span>
          </button>
          {open === d.key && <div className="diag-body"><p>{d.detail}</p>{d.fix && <p className="hint">Como resolver: {d.fix}</p>}</div>}
        </div>
      ))}</div>
    </section>
  );
}
