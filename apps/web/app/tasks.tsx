"use client";
import { useState } from "react";
import { Confirm, Elapsed, State, TASK, span, useApp, when } from "./ui";

export const EVENT: Record<string, string> = {
  "task.created": "Criada", "task.assigned": "Delegada", "task.running": "Começou a executar", "task.claimed": "Assumida pelo agente", "task.completed": "Concluída",
  "task.failed": "Falhou", "task.cancelled": "Cancelada", "task.blocked": "Bloqueada", "task.retry": "Nova tentativa", "task.reassigned": "Reatribuída", "approval.requested": "Pediu sua aprovação", "brain.delegated": "Coordenador delegou",
};

export function TaskRow({ task, open: initial = false }: { task: any; open?: boolean }) {
  const { data, act } = useApp();
  const [open, setOpen] = useState(initial);
  const events = data.events.filter((e: any) => e.taskId === task.id).reverse();
  const approval = data.approvals.find((a: any) => a.taskId === task.id);
  const took = task.startedAt ? span(new Date(task.finishedAt ?? Date.now()).getTime() - new Date(task.startedAt).getTime()) : null;
  const done = ["completed", "failed", "cancelled"].includes(task.status);
  const project = data.projects.find((p: any) => p.id === task.projectId)?.name;
  return (
    <li className="item">
      <button className="w-full text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="flex items-start justify-between gap-3"><span className="break-words min-w-0">{task.objective}</span><State>{TASK[task.status] ?? task.status}</State></span>
        <span className="hint block">{[task.assignedAgent ?? "sem agente", project, took && `${task.status === "running" ? "há" : "levou"} ${took}`, when(task.createdAt)].filter(Boolean).join(", ")}</span>
        {/* registering a task is not starting it: say whether the agent actually took it */}
        {task.status === "assigned" && task.assignedAgent && <span className="hint block">Registrada e esperando {task.assignedAgent} pegar (<Elapsed since={task.updatedAt ?? task.createdAt} />). Ainda não começou.</span>}
        {task.status === "running" && task.startedAt && <span className="hint block">{task.assignedAgent} confirmou o recebimento {when(task.startedAt)}.</span>}
      </button>
      {approval && (
        <p className="mt-2 flex gap-2"><button className="btn warn" onClick={() => act({ type: "approval", id: approval.id, approve: true })}>Aprovar</button>
          <button className="btn" onClick={() => act({ type: "approval", id: approval.id, approve: false })}>Recusar</button></p>
      )}
      {open && (
        <div className="expand">
          {events.length > 0 && <ol className="timeline">{events.map((e: any) => (
            <li key={e.id}><time>{new Date(e.createdAt).toLocaleTimeString("pt-BR")}</time>
              <span>{e.type === "agent.progress" ? <code>{e.payload.detail}</code> : (EVENT[e.type] ?? e.type)}{e.type !== "agent.progress" && <span className="hint"> por {e.actor}</span>}</span></li>
          ))}</ol>}
          {task.error && <p className="text-red mt-2 break-words">{task.error}</p>}
          {task.result && <pre className="output">{task.result}</pre>}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            {!done && <Confirm label="Cancelar" confirm="Cancelar mesmo?" onConfirm={() => act({ type: "task.cancel", id: task.id })} />}
            {["failed", "cancelled", "blocked"].includes(task.status) && <button className="btn" onClick={() => act({ type: "task.retry", id: task.id })}>Tentar de novo</button>}
            {["queued", "assigned", "waiting_approval"].includes(task.status) && <>
              <select className="btn" value="" aria-label="Reatribuir" onChange={(e) => e.target.value && act({ type: "task.reassign", id: task.id, agent: e.target.value })}>
                <option value="">Reatribuir para</option>{data.agents.filter((a: any) => !a.revokedAt && !a.paused && a.slug !== task.assignedAgent).map((a: any) => <option key={a.slug} value={a.slug}>{a.name}</option>)}
              </select>
              <select className="btn" value={task.priority} aria-label="Prioridade" onChange={(e) => act({ type: "task.priority", id: task.id, priority: Number(e.target.value) })}>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>Prioridade {n}</option>)}
              </select>
            </>}
            {task.status === "completed" && <>
              <button className="btn" onClick={() => act({ type: "task.feedback", id: task.id, score: 5 })}>Ficou bom</button>
              <button className="btn" onClick={() => act({ type: "task.feedback", id: task.id, score: 1 })}>Ficou ruim</button>
            </>}
          </div>
        </div>
      )}
    </li>
  );
}
