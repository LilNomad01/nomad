"use client";
import { useMemo, useState } from "react";
import { EVENT } from "./tasks";
import { Empty, useApp } from "./ui";

const TOOL: Record<string, string> = {
  agent_heartbeat: "Heartbeat", store_memory: "Gravou memória", update_memory: "Atualizou memória", search_memory: "Consultou memória", list_memories: "Leu memórias",
  submit_result: "Entregou resultado", claim_task: "Assumiu tarefa", create_task: "Criou tarefa", delegate_task: "Delegou tarefa", update_task_status: "Atualizou tarefa",
  request_approval: "Pediu aprovação", get_approval_status: "Consultou aprovação", send_agent_message: "Enviou mensagem", read_agent_messages: "Leu mensagens",
  share_file: "Compartilhou arquivo", register_artifact: "Registrou artefato", report_error: "Reportou erro", list_tasks: "Listou tarefas", get_task: "Leu tarefa",
  get_agent_permissions: "Leu permissões", get_allowed_actions: "Leu permissões", list_agents: "Listou agentes", get_project_context: "Leu projeto", request_task_context: "Pediu contexto",
};
const LABEL: Record<string, string> = { ...EVENT, "brain.claimed": "Coordenador assumiu pedido", "brain.fallback": "Cérebro reserva assumiu", "task.discarded": "Descartada", "schedule.error": "Rotina falhou", "agent.progress": "Ferramenta" };
export const KIND = { task: "Tarefas", delegation: "Delegações", tool: "Chamadas MCP", memory: "Memória", heartbeat: "Heartbeats", brain: "Cérebro", error: "Erros" } as const;
type Kind = keyof typeof KIND;

export type FeedItem = { id: string; at: string; agent: string; op: string; kind: Kind; tone: string; project?: string; taskId?: string | null; detail?: string };

/** Everything that really happened, merged: task events written by the system and MCP calls made by the agents. */
export function useFeed() {
  const { data } = useApp();
  return useMemo<FeedItem[]>(() => {
    const project = (id?: string | null) => data.projects.find((p: any) => p.id === id)?.name;
    const tasks = new Map<string, any>(data.tasks.map((t: any) => [t.id, t]));
    const fromEvents: FeedItem[] = data.events.map((e: any) => {
      const t = e.taskId ? tasks.get(e.taskId) : null;
      const kind: Kind = e.type.startsWith("brain.") ? (e.type === "brain.delegated" ? "delegation" : "brain") : /failed|error|blocked/.test(e.type) ? "error" : e.type === "task.assigned" ? "delegation" : "task";
      return { id: `e${e.id}`, at: e.createdAt, agent: e.type === "agent.progress" ? (t?.assignedAgent ?? e.actor) : e.actor, kind,
        op: e.type === "agent.progress" ? `${LABEL[e.type]}: ${e.payload?.detail ?? ""}` : `${LABEL[e.type] ?? e.type}${t ? `: ${t.objective}` : ""}`,
        tone: /failed|error/.test(e.type) ? "red" : /completed/.test(e.type) ? "green" : /running|progress|delegated|assigned/.test(e.type) ? "cyan" : "gray",
        project: project(t?.projectId ?? e.projectId), taskId: e.taskId, detail: Object.keys(e.payload ?? {}).length ? JSON.stringify(e.payload, null, 2) : undefined };
    });
    const fromAudit: FeedItem[] = data.audit.filter((l: any) => l.action.startsWith("mcp.")).map((l: any) => {
      const tool = l.action.slice(4);
      const kind: Kind = tool === "agent_heartbeat" ? "heartbeat" : /memory/.test(tool) ? "memory" : l.outcome !== "ok" ? "error" : "tool";
      return { id: `a${l.id}`, at: l.createdAt, agent: l.actor, kind, op: `${TOOL[tool] ?? tool}${l.outcome !== "ok" ? ` (${l.outcome === "denied" ? "negado" : "erro"})` : ""}`,
        tone: l.outcome === "ok" ? (tool === "submit_result" ? "green" : "gray") : "red", detail: l.detail ? String(l.detail) : undefined };
    });
    return [...fromEvents, ...fromAudit].sort((a, b) => +new Date(b.at) - +new Date(a.at));
  }, [data]);
}

export function Feed({ compact = false, limit = 200 }: { compact?: boolean; limit?: number }) {
  const { data } = useApp();
  const items = useFeed();
  const [kinds, setKinds] = useState<Set<Kind>>(new Set());
  const [agent, setAgent] = useState("");
  const [open, setOpen] = useState("");
  const shown = items.filter((i) => (!kinds.size || kinds.has(i.kind)) && (!agent || i.agent === agent)).slice(0, limit);
  const agents = [...new Set(items.map((i) => i.agent))];
  const who = (slug: string) => (slug === "nomad-core" || slug === "orchestrator" || slug === "nomad" ? "NOMAD" : data.agents.find((x: any) => x.slug === slug)?.name ?? slug);
  return (
    <>
      {!compact && (
        <div className="flex flex-wrap items-center gap-2 mb-3">
          {(Object.keys(KIND) as Kind[]).map((k) => (
            <button key={k} className="chip" aria-pressed={kinds.has(k)} onClick={() => { const n = new Set(kinds); n.has(k) ? n.delete(k) : n.add(k); setKinds(n); }}>{KIND[k]}</button>
          ))}
          <select className="btn ml-auto" value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Agente">
            <option value="">Todos os agentes</option>{agents.map((a) => <option key={a} value={a}>{who(a)}</option>)}
          </select>
        </div>
      )}
      {!shown.length ? <Empty>Nenhuma atividade registrada{kinds.size || agent ? " com esses filtros" : " ainda"}.</Empty> : (
        <ol className={compact ? "feed feed-compact" : "feed"}>
          {shown.map((i) => (
            <li key={i.id}>
              <button aria-expanded={open === i.id} onClick={() => setOpen(open === i.id ? "" : i.id)}>
                <time>{new Date(i.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", ...(compact ? {} : { second: "2-digit" }) })}</time>
                <span className="dot" data-tone={i.tone} />
                <span className="min-w-0 truncate">{i.op}{i.project && <span className="hint"> · {i.project}</span>}</span>
                {!compact && <span className="who">{who(i.agent)}</span>}
              </button>
              {open === i.id && (i.detail ? <pre className="output">{i.detail}</pre> : <p className="hint pb-2 pl-1">{compact ? `${i.agent}, ${new Date(i.at).toLocaleString("pt-BR")}` : "Sem detalhes registrados."}</p>)}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
