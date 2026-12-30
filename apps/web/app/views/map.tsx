"use client";
import { useMemo, useRef, useState } from "react";
import { EDGES, EDGE_LABEL, GraphCanvas, MODES, TYPES, useGraph, visible, type GNode, type Mode, type NodeType, type View } from "../graph";
import { Markdown } from "../thread";
import { State, TASK, ago, useApp, when } from "../ui";
import { PRO_STATUS } from "./proactive";

const DATE_KEYS = /^(criad|inicio|fim|entregue|ultim|proxima|teste|decidida)/;
const LABELS: Record<string, string> = { objetivo: "Objetivo", estado: "Estado", prioridade: "Prioridade", agente: "Agente", criadaPor: "Criada por", criada: "Criada", inicio: "Início", fim: "Fim", erro: "Erro",
  dependencias: "Dependências", conteudo: "Conteúdo", tipo: "Tipo", origem: "Origem", registradaPor: "Registrada por", confiavel: "Escrita por você", pedido: "Pedido", resposta: "Resposta",
  resultado: "Resultado", entregue: "Entregue", nome: "Nome", criadoPor: "Criado por", proxima: "Próxima execução", ultima: "Última execução", resumo: "Resumo", pedidaPor: "Pedida por",
  decididaPor: "Decidida por", modo: "Como roda", capacidades: "Capacidades", ultimoHeartbeat: "Último heartbeat", testeLocal: "Último teste no Mac", limitacoes: "Limitações", papel: "Papel",
  cerebro: "Cérebro", detalhe: "Estado do cérebro", ultimoSinal: "Último sinal do motor", contexto: "Contexto", slug: "Identidade", intervaloSeg: "Intervalo (s)", diarioUtc: "Diário (UTC)", decidida: "Decidida" };

function Details({ node, graph, onSelect }: { node: GNode; graph: { nodes: GNode[]; edges: { s: string; t: string; type: string }[] }; onSelect: (id: string) => void }) {
  const { data, go } = useApp();
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const rel = graph.edges.filter((e) => e.s === node.id || e.t === node.id).slice(0, 40);
  const agent = node.type === "agent" ? data.agents.find((a: any) => `agent:${a.slug}` === node.id) : null;
  const current = agent ? data.tasks.find((t: any) => t.assignedAgent === agent.slug && t.status === "running") : null;
  const history = agent ? data.tasks.filter((t: any) => t.assignedAgent === agent.slug).slice(0, 5) : [];
  const slug = node.id.startsWith("agent:") ? node.id.slice(6) : "";
  const talks = slug ? (data.proactive ?? []).filter((m: any) => m.kind !== "coordinator_reply" && (m.fromAgent === slug || (slug === "nomad-core" && m.status))).slice(0, 6) : [];
  const project = node.project ? data.projects.find((p: any) => p.id === node.project)?.name : null;
  const long = (k: string) => ["conteudo", "resultado", "pedido", "resposta", "objetivo"].includes(k);
  return (
    <div>
      <p className="hint">{TYPES[node.type].label.replace(/s$/, "")}{project ? ` · ${project}` : ""}</p>
      <h2 className="!mt-1 !text-lg">{node.label}</h2>
      {agent && <p className="flex flex-wrap gap-2 my-2"><State>{agent.connection}</State><State>{agent.work}</State></p>}
      {agent && <p className="hint">{agent.why}</p>}
      {agent && <dl><dt>Tarefa atual</dt><dd>{current ? current.objective : "nenhuma"}</dd></dl>}
      <dl>
        {Object.entries(node.meta).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length)).map(([k, v]) => (
          long(k) ? null : <FragmentRow key={k} k={LABELS[k] ?? k} v={k === "estado" && node.type === "task" ? TASK[String(v)] ?? String(v) : DATE_KEYS.test(k) && typeof v === "string" ? `${when(v)} (${ago(v)})` : Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "sim" : "não") : String(v)} />
        ))}
      </dl>
      {Object.entries(node.meta).filter(([k, v]) => long(k) && v).map(([k, v]) => <div key={k}><h3>{LABELS[k]}</h3><div className="output"><Markdown text={String(v)} /></div></div>)}
      {history.length > 0 && <><h3>Histórico recente</h3><ul className="rows">{history.map((t: any) => <li key={t.id} className="row !grid-cols-[1fr_auto]"><span className="truncate">{t.objective}</span><span className="meta">{TASK[t.status]}</span></li>)}</ul></>}
      {talks.length > 0 && <>
        <h3>Comunicações recentes</h3>
        <ul className="rows">{talks.map((m: any) => (
          <li key={m.id}><button className="row w-full !grid-cols-[1fr_auto]" onClick={() => onSelect(`message:${m.id}`)}>
            <span className="truncate">{m.body.replace(/^Pensamento proativo d[ao] [^:]+:\s*/i, "")}</span><span className="meta">{PRO_STATUS[m.status] ?? "Mensagem"} · {when(m.createdAt)}</span></button></li>
        ))}</ul>
      </>}
      <h3>Relações ({rel.length})</h3>
      <ul className="rows">
        {rel.map((e, i) => { const other = byId.get(e.s === node.id ? e.t : e.s); if (!other) return null; return (
          <li key={i}><button className="row w-full" onClick={() => onSelect(other.id)}><i className="block w-2 h-2 rounded-full" style={{ background: TYPES[other.type].color }} />
            <span className="truncate">{other.label}</span><span className="meta">{e.s === node.id ? EDGE_LABEL[e.type] : `← ${EDGE_LABEL[e.type]}`}</span></button></li>
        ); })}
      </ul>
      <div className="flex flex-wrap gap-2 mt-4">
        {agent && <button className="btn" onClick={() => go("Agentes", agent.slug)}>Abrir agente</button>}
        {node.type === "task" && <button className="btn" onClick={() => go("Operações", node.id.slice(5))}>Abrir tarefa</button>}
        {node.type === "memory" && <button className="btn" onClick={() => go("Memória")}>Abrir memória</button>}
        {node.type === "project" && <button className="btn" onClick={() => go("Projetos")}>Abrir projetos</button>}
        {(node.type === "message" || talks.length > 0) && <button className="btn" onClick={() => go("Autônoma", slug && slug !== "nomad-core" ? slug : "")}>Abrir em Atividade autônoma</button>}
      </div>
    </div>
  );
}
const FragmentRow = ({ k, v }: { k: string; v: string }) => <><dt>{k}</dt><dd>{v}</dd></>;

export default function NeuralMap() {
  const { data, focus: asked } = useApp();
  const { graph, error } = useGraph();
  // with a vault connected the map opens like Obsidian's Graph View
  const start: Mode = data.obsidian?.notes ? "knowledge" : "agents";
  const [mode, setMode] = useState<Mode>(start);
  const [types, setTypes] = useState<Set<NodeType>>(new Set(MODES[start].types));
  const [edges, setEdges] = useState<Set<string>>(new Set(EDGES));
  const [search, setSearch] = useState("");
  const [orphans, setOrphans] = useState(true);
  const [group, setGroup] = useState(false);
  const [showEdges, setShowEdges] = useState(false);
  const [selected, setSelected] = useState(asked ? `agent:${asked}` : "");
  const [focus, setFocus] = useState(asked ? `agent:${asked}` : "");
  const [tip, setTip] = useState<{ n: GNode; x: number; y: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const view = useMemo<View>(() => ({ types, edges, search, hideOrphans: orphans, groupByProject: group, recentHours: mode === "live" ? 24 : undefined, limitPerType: mode === "live" ? 120 : 300 }), [types, edges, search, orphans, group, mode]);
  const shown = useMemo(() => (graph ? visible(graph, view) : null), [graph, view]);
  const node = graph?.nodes.find((n) => n.id === selected);
  const pick = (m: Mode) => { setMode(m); setTypes(new Set(MODES[m].types)); setSelected(""); setFocus(""); };
  const jump = (id: string) => { if (!id) return; setSelected(id); setFocus(id); };
  const options = graph ? [
    ...graph.nodes.filter((n) => n.type === "agent").map((n) => ({ id: n.id, label: `Agente: ${n.label}` })),
    ...graph.nodes.filter((n) => n.type === "project").map((n) => ({ id: n.id, label: `Projeto: ${n.label}` })),
    ...graph.nodes.filter((n) => n.type === "task" && n.state === "running").map((n) => ({ id: n.id, label: `Tarefa ativa: ${n.label}` })),
    ...graph.nodes.filter((n) => n.type === "memory").slice(0, 15).map((n) => ({ id: n.id, label: `Memória: ${n.label}` })),
  ] : [];

  return (
    <div className="map" ref={wrap}>
      {graph && <GraphCanvas key={mode} look="obsidian" graph={graph} view={view} selected={selected} focus={focus} onSelect={(id) => { setSelected(id); setFocus(""); }} onHover={(n, x, y) => setTip(n ? { n, x, y } : null)} />}
      <div className="map-bar">
        <div className="seg" role="group" aria-label="Modo">{(Object.keys(MODES) as Mode[]).map((m) => <button key={m} aria-pressed={mode === m} onClick={() => pick(m)}>{MODES[m].label}</button>)}</div>
        <input className="field" type="search" placeholder="Buscar no grafo" aria-label="Buscar no grafo" value={search} onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && shown) { const n = shown.nodes.find((x) => x.label.toLowerCase().includes(search.toLowerCase())); if (n) jump(n.id); } }} />
        <select className="btn" value="" onChange={(e) => jump(e.target.value)} aria-label="Focar em"><option value="">Focar em…</option>{options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
        <button className="chip" aria-pressed={group} onClick={() => setGroup(!group)}>Agrupar por projeto</button>
        <button className="chip" aria-pressed={orphans} onClick={() => setOrphans(!orphans)}>Ocultar soltos</button>
        <button className="chip" aria-pressed={showEdges} onClick={() => setShowEdges(!showEdges)}>Relações</button>
        <button className="chip" onClick={() => { setSelected(""); setFocus(""); wrap.current?.querySelector("canvas")?.dispatchEvent(new Event("reset")); }}>Centralizar</button>
      </div>
      <div className="map-filters">
        {(showEdges ? [...EDGES] : MODES[mode].types).map((k) => showEdges ? (
          <button key={k} aria-pressed={edges.has(k)} onClick={() => { const n = new Set(edges); n.has(k) ? n.delete(k) : n.add(k); setEdges(n); }}>{EDGE_LABEL[k]}</button>
        ) : (
          <button key={k} aria-pressed={types.has(k as NodeType)} onClick={() => { const n = new Set(types); n.has(k as NodeType) ? n.delete(k as NodeType) : n.add(k as NodeType); setTypes(n); }}>
            <i style={{ background: TYPES[k as NodeType].color }} />{TYPES[k as NodeType].label}</button>
        ))}
      </div>
      <p className="map-stats">{error || (shown ? `${shown.nodes.length} nós · ${shown.edges.length} conexões${shown.hidden ? ` · ${shown.hidden} mais antigos ocultos` : ""}${mode === "live" ? " · últimas 24 h" : ""}` : "Montando o grafo")}</p>
      {graph && shown && !shown.nodes.length && <p className="empty absolute inset-0 grid place-content-center text-center">Nada para mostrar neste modo ainda.{mode === "knowledge" ? " Memórias, projetos e conversas aparecem aqui." : ""}</p>}
      {tip && !node && <div className="map-tip" style={{ left: tip.x + 14, top: tip.y + 10 }}><span className="hint">{TYPES[tip.n.type].label.replace(/s$/, "")}</span><br />{tip.n.label}</div>}
      {node && graph && (
        <aside className="map-panel glass" aria-label="Detalhes">
          <button className="icon-btn float-right -mt-2 -mr-2" aria-label="Fechar" onClick={() => setSelected("")}>✕</button>
          <Details node={node} graph={graph} onSelect={jump} />
        </aside>
      )}
    </div>
  );
}
