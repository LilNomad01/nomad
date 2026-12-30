"use client";
import { useEffect, useMemo, useState } from "react";
import { Empty, Head, TASK, ago, when, useApp } from "../ui";
import { lsGet, lsSet } from "../store";

export const PRO_STATUS: Record<string, string> = {
  received: "Recebido", analyzing: "Em análise", analyzed: "Analisado", accepted: "Aceito", deferred: "Adiado", declined: "Recusado", converted: "Convertido em tarefa", done: "Concluído",
};
const PRO_TONE: Record<string, string> = { received: "amber", analyzing: "cyan", analyzed: "gray", accepted: "green", deferred: "amber", declined: "gray", converted: "cyan", done: "green" };
export const PRO_KIND: Record<string, string> = {
  analysis: "Análise", suggestion: "Sugestão", opportunity: "Oportunidade", problem: "Problema", result: "Resultado", message: "Mensagem", coordinator_reply: "Resposta do coordenador",
};
const SEEN = "nomad-proactive-seen";

/** How many proactive items arrived since you last opened the view. Heartbeats never count. */
export function useProactiveNews(data: any) {
  const [seen, setSeen] = useState(() => { try { return Number(lsGet(SEEN)) || 0; } catch { return 0; } });
  useEffect(() => { const on = () => { try { setSeen(Number(lsGet(SEEN)) || 0); } catch {} }; addEventListener("nomad-proactive-seen", on); return () => removeEventListener("nomad-proactive-seen", on); }, []);
  const items = (data?.proactive ?? []).filter((m: any) => m.status && m.kind !== "coordinator_reply");
  const fresh = items.filter((m: any) => new Date(m.createdAt).getTime() > seen);
  return { count: fresh.length, high: fresh.some((m: any) => m.priority === "high"), waiting: items.filter((m: any) => m.status === "received" || m.status === "analyzing").length };
}

type Row = { type: "item"; m: any } | { type: "group"; id: string; agent: string; items: any[] };

/**
 * What the agents produce on their own (routine findings, suggestions, alerts) and what the coordinator decided.
 * Only messages and decisions really stored: no invented reasoning. Repeated "nothing new" rounds fold into one line.
 */
export default function Proactive() {
  const { data, go, focus } = useApp();
  const [agent, setAgent] = useState(focus && data.agents.some((a: any) => a.slug === focus) ? focus : "");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  useEffect(() => { try { lsSet(SEEN, String(Date.now())); dispatchEvent(new Event("nomad-proactive-seen")); } catch {} }, [data.proactive?.length]);

  const who = (slug: string) => (slug === "nomad-core" ? "NOMAD (GPT)" : data.agents.find((a: any) => a.slug === slug)?.name ?? slug);
  const project = (id?: string | null) => data.projects.find((p: any) => p.id === id)?.name;
  const task = (id?: string | null) => data.tasks.find((t: any) => t.id === id);
  const all: any[] = (data.proactive ?? []).filter((m: any) => m.kind !== "coordinator_reply" && m.fromAgent !== m.toAgent);
  const shown = all.filter((m) => (!agent || m.fromAgent === agent || m.toAgent === agent) && (!status || m.status === status));

  // consecutive routine rounds from the same agent that needed nothing fold together
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const m of shown) {
      const quiet = m.status === "analyzed" && m.priority !== "high" && m.kind === "analysis";
      const last = out.at(-1);
      if (quiet && last?.type === "group" && last.agent === m.fromAgent) last.items.push(m);
      else if (quiet && last?.type === "item" && last.m.status === "analyzed" && last.m.kind === "analysis" && last.m.priority !== "high" && last.m.fromAgent === m.fromAgent)
        out[out.length - 1] = { type: "group", id: `g${last.m.id}`, agent: m.fromAgent, items: [last.m, m] };
      else out.push({ type: "item", m });
    }
    return out;
  }, [shown]);

  const senders = [...new Set(all.map((m) => m.fromAgent))];
  const counts = (slug: string) => all.filter((m) => m.fromAgent === slug);
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const waiting = all.filter((m) => m.status === "received" || m.status === "analyzing").length;

  const Item = ({ m }: { m: any }) => {
    const t = task(m.generatedTaskId);
    const big = m.body.length > 280;
    return (
      <li className="pro-item" data-priority={m.priority}>
        <div className="pro-meta">
          <span className="dot" data-tone={PRO_TONE[m.status] ?? "gray"} />
          <strong>{who(m.fromAgent)}</strong><span className="hint">para {who(m.toAgent)}</span>
          <span className="pro-tag">{PRO_KIND[m.kind] ?? m.kind}</span>
          {m.priority === "high" && <span className="pro-tag" data-tone="red">Prioridade alta</span>}
          {project(m.projectId) && <span className="pro-tag">{project(m.projectId)}</span>}
          <span className="state" data-tone={PRO_TONE[m.status] ?? "gray"}>{PRO_STATUS[m.status] ?? "Mensagem"}</span>
          <time className="hint" title={new Date(m.createdAt).toLocaleString("pt-BR")}>{when(m.createdAt)}</time>
        </div>
        <p className={big && !open.has(m.id) ? "pro-body clamp4" : "pro-body"}>{m.body}</p>
        {big && <button className="link" onClick={() => toggle(m.id)}>{open.has(m.id) ? "Mostrar menos" : "Ler tudo"}</button>}
        {m.coordinatorReply && (
          <div className="pro-reply"><span className="hint">Coordenador ({m.processedBy === "nomad-core" ? "GPT no NOMAD" : who(m.processedBy)}) · {when(m.processedAt)}</span><p>{m.coordinatorReply}</p></div>
        )}
        {m.processedBy === "nomad-regras" && <p className="hint pro-wait">Rotina sem novidade: marcada por regra, sem gastar o GPT e sem aviso.</p>}
        {(m.status === "received" || m.status === "analyzing") && (
          <p className="hint pro-wait">{m.status === "analyzing" ? `${who(m.processedBy)} está analisando.` : (m.priority === "high" || m.kind === "problem" ? "Urgente: o GPT na nuvem foi avisado na hora, por evento. Esperando ele assumir." : m.kind === "opportunity" || m.kind === "suggestion" ? "Oportunidade: o GPT na nuvem foi avisado na hora e avalia assim que pegar." : "Relatório comum: o GPT pode juntar com outros (lote de 5 ou 30 minutos).")}</p>
        )}
        {t && <button className="pro-task" onClick={() => go("Operações", t.id)}>Tarefa gerada: {t.objective.slice(0, 90)} · <span className="hint">{TASK[t.status] ?? t.status}{t.assignedAgent ? ` · ${who(t.assignedAgent)}` : ""}</span></button>}
        <span className="pro-id hint">#{m.id.slice(0, 8)}</span>
      </li>
    );
  };

  return (
    <div className="page wide">
      <Head title="Atividade autônoma">
        <span className="hint">O que os agentes produzem sozinhos e o que o GPT decidiu. {waiting ? `${waiting} esperando análise.` : "Nada esperando análise."}</span>
      </Head>
      {senders.length > 0 && (
        <div className="pro-agents">
          {senders.map((s) => {
            const mine = counts(s);
            const last = mine[0];
            return (
              <button key={s} className="pro-agent" aria-pressed={agent === s} onClick={() => setAgent(agent === s ? "" : s)}>
                <strong>{who(s)}</strong>
                <span className="hint">{mine.length} {mine.length === 1 ? "envio" : "envios"} · último {ago(last?.createdAt)}</span>
                <span className="hint">{((n) => `${n} ${n === 1 ? "virou" : "viraram"} tarefa`)(mine.filter((m) => m.status === "converted").length)} · {mine.filter((m) => m.status === "received").length} na fila</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <button className="chip" aria-pressed={!status} onClick={() => setStatus("")}>Todos</button>
        {Object.entries(PRO_STATUS).map(([k, v]) => <button key={k} className="chip" aria-pressed={status === k} onClick={() => setStatus(status === k ? "" : k)}>{v}</button>)}
      </div>
      {!rows.length ? <Empty>{all.length ? "Nada com esses filtros." : "Nenhum agente enviou análises espontâneas ainda. Quando o Muse, o Duet ou um dot mandarem algo para o coordenador, aparece aqui na hora."}</Empty> : (
        <ol className="pro-list">
          {rows.map((r) => r.type === "item" ? <Item key={r.m.id} m={r.m} /> : (
            <li key={r.id} className="pro-group">
              <button onClick={() => toggle(r.id)} aria-expanded={open.has(r.id)}>
                <span className="dot" data-tone="gray" /><strong>{who(r.agent)}</strong>
                <span>{r.items.length} rodadas de rotina analisadas sem ação</span>
                <span className="hint">{when(r.items.at(-1).createdAt)} até {when(r.items[0].createdAt)}</span>
              </button>
              {open.has(r.id) && <ol className="pro-list nested">{r.items.map((m: any) => <Item key={m.id} m={m} />)}</ol>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
