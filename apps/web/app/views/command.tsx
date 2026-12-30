"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
// the cloud computer card loads only when a computer is on
const ComputerCards = dynamic(() => import("../computer-card"), { ssr: false });
import { Composer, EngineNotice } from "../composer";
import { CORE_LABEL, Core, type Satellite } from "../core";
import type { CoreState } from "../../lib/agent-state";
import { Feed } from "../feed";
import { Message, OpenRequests, useFollow } from "../thread";
import { Elapsed, Empty, State, TASK, ago, span, useApp, when } from "../ui";
import { lsGet, lsSet } from "../store";
import { Briefing, Diagnosis } from "../briefing";

const SUGGESTIONS = [
  { label: "Revisar a pasta", text: "Veja a pasta do projeto e me diga o que falta para ficar pronto." },
  { label: "Resumir pendências", text: "Resuma o que está pendente no NOMAD e o que eu preciso decidir." },
  { label: "Guardar na memória", text: "Guarde na memória: " },
];
const SHORT: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex", "claude-app": "Claude", "claude-duet": "Duet", chatgpt: "ChatGPT", "openai-dots": "Dots", "meta-muse": "Muse" };
const reachable = (a: any) => ["Conectado e testado", "Autenticado"].includes(a.connection);

/** Agents around the core. A pulse leaves the core toward an agent with work, and comes back when a result arrives. */
export function useSatellites(): Satellite[] {
  const { data } = useApp();
  const now = Date.now();
  return data.agents.filter((a: any) => !a.revokedAt).map((a: any) => {
    const mine = data.tasks.filter((t: any) => t.assignedAgent === a.slug);
    const working = mine.some((t: any) => t.status === "running" || t.status === "assigned");
    const returned = mine.some((t: any) => t.status === "completed" && t.finishedAt && now - new Date(t.finishedAt).getTime() < 25_000);
    return { id: a.slug, label: SHORT[a.slug] ?? a.name, on: reachable(a), live: working ? "out" : returned ? "in" : null };
  });
}

function Rail() {
  const { data, act, go } = useApp();
  const running = data.tasks.filter((t: any) => t.status === "running");
  const open = data.tasks.filter((t: any) => ["queued", "assigned", "running", "waiting_approval", "blocked"].includes(t.status));
  const ops = [...new Set(open.map((t: any) => t.correlationId).filter(Boolean))].slice(0, 5) as string[];
  const failed = data.requests.filter((r: any) => r.status === "failed").slice(0, 2);
  const results = data.tasks.filter((t: any) => t.status === "completed").slice(0, 4);
  const projects = data.projects.map((p: any) => ({ p, n: open.filter((t: any) => t.projectId === p.id).length })).filter((x: any) => x.n).slice(0, 4);
  const next = data.schedules.filter((s: any) => s.status === "active").sort((a: any, b: any) => +new Date(a.nextRunAt) - +new Date(b.nextRunAt)).slice(0, 3);
  const queued = data.tasks.filter((t: any) => t.status === "queued" || t.status === "assigned").slice(0, 3);
  return (
    <aside className="rail" aria-label="Monitoramento">
      <Diagnosis />
      {(data.approvals.length > 0 || failed.length > 0) && (
        <section className="block"><h4>Precisa de você</h4>
          <div className="stack !my-0">
            {data.approvals.slice(0, 3).map((a: any) => (
              <div key={a.id} className="decision">
                <p className="text-sm clamp">{a.summary}</p>
                <p className="hint mt-1">{a.agent ?? a.requestedBy}{a.workspace ? `, pasta ${a.workspace}` : ""}, {ago(a.createdAt)}</p>
                <p className="mt-2 flex gap-2"><button className="btn warn" onClick={() => act({ type: "approval", id: a.id, approve: true })}>Aprovar</button>
                  <button className="btn" onClick={() => act({ type: "approval", id: a.id, approve: false })}>Recusar</button></p>
              </div>
            ))}
            {failed.map((r: any) => (
              <div key={r.id} className="decision">
                <p className="text-sm clamp">{r.error}</p>
                <p className="mt-2"><button className="btn" onClick={() => act({ type: "request.retry", id: r.id })}>Tentar de novo</button></p>
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="block"><h4>Trabalhando agora <button onClick={() => go("Agentes")}>Agentes</button></h4>
        {running.length ? <div className="rows">{running.map((t: any) => (
          <button key={t.id} className="row" onClick={() => go("Operações", t.id)}>
            <span className="dot" data-tone="cyan" /><span className="min-w-0"><span className="block truncate">{t.objective}</span><small>{t.assignedAgent}</small></span>
            <span className="meta"><Elapsed since={t.startedAt ?? t.updatedAt} /></span>
          </button>))}</div> : <Empty>Nenhum agente executando.</Empty>}
      </section>
      <section className="block"><h4>Operações ativas <button onClick={() => go("Operações")}>Todas</button></h4>
        {ops.length ? <div className="rows">{ops.map((id) => {
          const list = data.tasks.filter((t: any) => t.correlationId === id);
          const done = list.filter((t: any) => t.status === "completed").length;
          const first = list.at(-1);
          return (
            <button key={id} className="row" onClick={() => go("Operações", first?.id)}>
              <span className="dot" data-tone={list.some((t: any) => t.status === "running") ? "cyan" : list.some((t: any) => t.status === "waiting_approval") ? "amber" : "gray"} />
              <span className="min-w-0"><span className="block truncate">{first?.objective}</span><small>{[...new Set(list.map((t: any) => t.assignedAgent ?? "sem agente"))].join(", ")}</small></span>
              <span className="meta">{done}/{list.length}</span>
            </button>
          );
        })}</div> : <Empty>Nada em andamento.</Empty>}
      </section>
      {projects.length > 0 && <section className="block"><h4>Projetos em andamento</h4><div className="rows">
        {projects.map(({ p, n }: any) => <button key={p.id} className="row" onClick={() => go("Projetos")}><span className="dot" /><span className="truncate">{p.name}</span><span className="meta">{n} abertas</span></button>)}
      </div></section>}
      <section className="block"><h4>Resultados recentes</h4>
        {results.length ? <div className="rows">{results.map((t: any) => (
          <button key={t.id} className="row" onClick={() => go("Operações", t.id)}>
            <span className="dot" data-tone="green" /><span className="min-w-0"><span className="block truncate">{t.objective}</span><small>{t.assignedAgent}</small></span><span className="meta">{ago(t.finishedAt)}</span>
          </button>))}</div> : <Empty>Nenhum resultado ainda.</Empty>}
      </section>
      <section className="block"><h4>Próximas ações</h4>
        {next.length || queued.length ? <div className="rows">
          {queued.map((t: any) => <button key={t.id} className="row" onClick={() => go("Operações", t.id)}><span className="dot" /><span className="min-w-0"><span className="block truncate">{t.objective}</span><small>{TASK[t.status]}, {t.assignedAgent ?? "sem agente"}</small></span><span /></button>)}
          {next.map((s: any) => <button key={s.id} className="row" onClick={() => go("Automações")}><span className="dot" /><span className="truncate">{s.name}</span><span className="meta">{when(s.nextRunAt)}</span></button>)}
        </div> : <Empty>Nenhuma rotina ou tarefa na fila.</Empty>}
      </section>
      <section className="block"><h4>Atividade <button onClick={() => go("Atividade")}>Ver tudo</button></h4><Feed compact limit={8} /></section>
    </aside>
  );
}

export default function Command({ state }: { state: CoreState }) {
  const { data, go } = useApp();
  const satellites = useSatellites();
  const [rail, setRail] = useState(() => { try { return lsGet("nomad-rail") !== "closed"; } catch { return true; } });
  const [width, setWidth] = useState(() => { try { return Number(lsGet("nomad-rail-w")) || 340; } catch { return 340; } });
  const [drag, setDrag] = useState(false);
  const [brief, setBrief] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const recent = data.chat.slice(-14);
  const working = satellites.filter((s) => s.live === "out").length;
  // scroll only the conversation, never the page around it
  useFollow(list, `${data.chat.at(-1)?.id}:${data.requests[0]?.id}:${data.requests[0]?.status}`);
  useEffect(() => { try { lsSet("nomad-rail", rail ? "open" : "closed"); lsSet("nomad-rail-w", String(width)); } catch {} }, [rail, width]);
  const resize = (e: React.PointerEvent) => {
    const start = e.clientX, from = width;
    setDrag(true);
    const move = (ev: PointerEvent) => setWidth(Math.min(560, Math.max(260, from - (ev.clientX - start))));
    const up = () => { setDrag(false); removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
    addEventListener("pointermove", move); addEventListener("pointerup", up);
  };
  const caption = state === "executing" ? `${working} ${working === 1 ? "agente executando" : "agentes executando"}`
    : state === "waiting_approval" ? `${data.approvals.length} ${data.approvals.length === 1 ? "decisão espera" : "decisões esperam"} por você`
    : state === "error" ? "Veja o que falhou ao lado" : data.engine.cloudBrain ? "GPT na nuvem pronto" : data.engine.localBrain && data.engine.online ? "Mac como cérebro reserva" : "GPT na nuvem ainda não inscrito";

  return (
    <div className="command" data-rail={rail ? "open" : "closed"} style={{ ["--rail" as string]: `${width}px` }}>
      <section className="stage">
        <div className="core-wrap">
          <Core state={state} satellites={satellites} />
          <div className="core-caption"><strong>{CORE_LABEL[state]}</strong><span>{caption}</span></div>
          <div className="core-agents">
            <button className="icon-btn" aria-pressed={rail} onClick={() => setRail(!rail)} aria-label={rail ? "Recolher painel" : "Mostrar painel"} title="Painel lateral">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M15 4v16" /></svg>
            </button>
            <button className="chip" onClick={() => go("Neural Map")}>Neural Map</button>
            <button className="chip" onClick={() => setBrief(true)}>Briefing</button>
          </div>
        </div>
        <div className="dialogue">
          <ol className="messages" ref={list} aria-label="Conversa recente">
            {!recent.length && <li className="hint text-center">Peça qualquer coisa. O NOMAD decide se responde ou delega aos agentes.</li>}
            {recent.map((m: any) => <Message key={m.id} m={m} />)}
            <ComputerCards />
            <OpenRequests />
          </ol>
          <EngineNotice />
          <Composer suggestions={recent.length ? undefined : SUGGESTIONS} />
        </div>
      </section>
      <div className="splitter" data-drag={drag} onPointerDown={resize} role="separator" aria-orientation="vertical" aria-label="Redimensionar painel" />
      {rail && <Rail />}
      {brief && <Briefing onClose={() => setBrief(false)} />}
    </div>
  );
}

export { State };
