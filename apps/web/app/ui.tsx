"use client";
import { createContext, useContext, useEffect, useRef, useState } from "react";

export type Data = any;
export type Act = (body: Record<string, unknown>) => Promise<any>;
export type App = { data: Data; act: Act; go: (view: string, focus?: string) => void; focus: string; send: (form: FormData) => Promise<boolean>; reload: (q?: string) => Promise<void>; fail: (message: string) => void; faceChanged: (enrolled: boolean) => void; voice: Voice };
export type Voice = { wake: boolean; setWake: (on: boolean) => void; awake: boolean; listening: boolean; speaking: boolean; talk: boolean; setTalk: (v: boolean) => void; dictate: (onText: (t: string, final: boolean) => void) => void; stopListening: () => void; say: (t: string) => void; stop: () => void; info: { provider: "elevenlabs" | "system" | "none"; reason?: string; note?: string }; muted: boolean; setMuted: (m: boolean) => void; heard: string; phase: string; turnStatus: string; setTurnStatus: (s: string) => void };
export const AppContext = createContext<App>(null as unknown as App);
export const useApp = () => useContext(AppContext);

export const when = (d: string | null | undefined) => (d ? new Date(d).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "nunca");
export function span(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}
/** A live elapsed time that really ticks every second (not only when the data reloads). */
export function Elapsed({ since }: { since: string | Date | null | undefined }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  return <>{since ? span(Math.max(0, Date.now() - new Date(since).getTime())) : "—"}</>;
}
export const ago = (d: string | null | undefined) => (d ? `há ${span(Date.now() - new Date(d).getTime()).replace(/ \d+ s$/, "")}` : "nunca");

export const TASK: Record<string, string> = { queued: "Na fila", assigned: "Delegada", running: "Executando", waiting_approval: "Aguardando aprovação", blocked: "Bloqueada", completed: "Concluída", failed: "Falhou", cancelled: "Cancelada" };
export const REQUEST: Record<string, string> = { pending: "Na fila", thinking: "Interpretando", answered: "Atendido", failed: "Falhou", cancelled: "Cancelado" };

export type Tone = "cyan" | "green" | "amber" | "red" | "gray";
export const tone = (label: string): Tone =>
  /Executando|Interpretando|Delegada/.test(label) ? "cyan" : /Conectado|Disponível|periódica|Concluíd|Atendido|Aguardando tarefa|Pronto/.test(label) ? "green"
    : /aprovação|autenticação|Autenticado|recente|Bloquead/.test(label) ? "amber" : /Erro|Falh/.test(label) ? "red" : "gray";
export const State = ({ children }: { children: string }) => <span className="state" data-tone={tone(children)}>{children}</span>;

export const Empty = ({ children }: { children: React.ReactNode }) => <p className="empty">{children}</p>;
export const Head = ({ title, children }: { title: string; children?: React.ReactNode }) => (
  <div className="head"><h1>{title}</h1>{children && <div className="flex flex-wrap items-center gap-2">{children}</div>}</div>
);
export const values = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; };

/** A button that asks for a second click before doing something that cannot be undone. */
export function Confirm({ label, confirm, onConfirm }: { label: string; confirm: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(t); }, [armed]);
  return <button className={armed ? "btn danger" : "btn"} onClick={() => { if (armed) { setArmed(false); onConfirm(); } else setArmed(true); }}>{armed ? confirm : label}</button>;
}

export function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="code"><code>{text}</code>
      <button className="btn" onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>{done ? "Copiado" : "Copiar"}</button>
    </div>
  );
}

export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} className="drawer" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()} aria-label={title}>
      <div className="drawer-body">
        <div className="flex items-start justify-between gap-3 mb-3"><h2 className="text-lg">{title}</h2><button className="btn" onClick={() => ref.current?.close()}>Fechar</button></div>
        {children}
      </div>
    </dialog>
  );
}
