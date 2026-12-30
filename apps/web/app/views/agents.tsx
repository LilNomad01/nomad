"use client";
import { useState } from "react";
import { AgentDetail } from "../agent-detail";
import { Drawer, Empty, Head, State, ago, useApp } from "../ui";
import { ABILITIES, ABILITY_LABEL } from "@nomad/shared";

const INITIALS: Record<string, string> = { "claude-code": "CC", codex: "Cx", "claude-app": "Cl", "claude-duet": "Du", chatgpt: "GPT", "openai-dots": "Dt", "meta-muse": "Mu" };
const VALIDATED = ["communication_validated", "execution_validated", "auto_trigger_validated"];
/** Five separate facts, each from evidence: configured, authenticated, communication validated, available, executing. */
export function track(a: any) {
  const local = a.mode === "local_cli";
  return [
    { label: "Configurado", on: local ? a.localOk !== null : a.activeTokens > 0 || !!a.lastMcpAt },
    { label: "Autenticado", on: local ? a.localOk === true : !!a.lastMcpAt },
    { label: "Validado", on: VALIDATED.includes(a.integrationLevel) },
    { label: a.availability === "Disponível por consulta periódica" || a.availability === "Aguardando próxima consulta" ? "Periódico" : "Disponível", on: a.availability === "Indisponível" ? (a.connection === "Erro" ? "bad" : false) : a.availability === "Aguardando próxima consulta" ? "warn" : true },
    { label: "Executando", on: a.work === "Executando" ? "live" : false },
  ];
}
export const lastSignal = (a: any) => [a.lastMcpAt, a.lastHeartbeatAt, a.mode === "local_cli" ? a.localCheckedAt : null].filter(Boolean).sort().at(-1);

export default function Agents() {
  const { data, act, focus } = useApp();
  const [selected, setSelected] = useState(focus);
  const agent = data.agents.find((a: any) => a.slug === selected);
  return (
    <div className="page wide">
      <Head title="Agentes">{!data.agents.length && <button className="btn" onClick={() => act({ type: "agent.seed" })}>Criar catálogo</button>}</Head>
      <p className="hint -mt-2 mb-5">Cada barra só acende com evidência real: login no Mac, chamada autenticada ao MCP, execução comprovada. Conectar uma vez não deixa o agente "online".</p>
      {!data.agents.length && <Empty>Nenhum agente cadastrado.</Empty>}
      <ul className="roster">
        {data.agents.filter((a: any) => !a.revokedAt).map((a: any) => {
          const running = data.tasks.find((t: any) => t.assignedAgent === a.slug && t.status === "running");
          return (
            <li key={a.id}>
              <button className="agent-card glass" data-live={!!running} onClick={() => setSelected(a.slug)}>
                <span className="agent-top">
                  <span className="sigil" aria-hidden="true">{INITIALS[a.slug] ?? a.name.slice(0, 2)}</span>
                  <span className="min-w-0 flex-1"><b className="font-semibold">{a.name}</b><span className="hint block">{a.provider}, {a.mode === "local_cli" ? "no seu Mac" : a.mode === "github" ? "na nuvem, pelo GitHub" : "pelo MCP"}</span></span>
                  <State>{a.availability === "Indisponível" ? a.connection : a.operation === "Em repouso" || a.operation === "Tarefa concluída" ? a.availability : a.operation}</State>
                </span>
                <span className="track">{track(a).map((s) => <span key={s.label} data-on={String(s.on)}>{s.label}</span>)}</span>
                <span className="text-sm min-h-[1.4em] truncate">{running ? running.objective : <span className="hint">{a.operation === "Tarefa bloqueada" || a.operation === "Falha" ? a.operationWhy : a.availabilityWhy}</span>}</span>
                <span className="agent-foot"><span>Último sinal {ago(lastSignal(a))}</span><span>{a.stats ? `${a.stats.completed} concluídas` : "sem execuções"}</span></span>
              </button>
            </li>
          );
        })}
      </ul>
      <h2 className="mt-8">Matriz de capacidades</h2>
      <p className="hint mb-3">Antes de delegar, o GPT confere esta tabela. Tarefa que precisa de site não vai para quem não tem internet; se o executor falhar por falta de rede, a tarefa volta para a fila exigindo internet.</p>
      <div className="overflow-x-auto">
        <table className="matrix">
          <thead><tr><th>Capacidade</th>{data.agents.filter((a: any) => !a.revokedAt).map((a: any) => <th key={a.id} title={a.name}>{INITIALS[a.slug] ?? a.name.slice(0, 3)}</th>)}</tr></thead>
          <tbody>{ABILITIES.map((k) => (
            <tr key={k}><td>{ABILITY_LABEL[k]}</td>{data.agents.filter((a: any) => !a.revokedAt).map((a: any) => { const v = a.abilities?.[k] ?? "none"; return <td key={a.id} data-v={v} title={`${a.name}: ${v === "verified" ? "comprovado" : v === "declared" ? "declarado pelo fornecedor, sem prova aqui" : "não tem"}`}>{v === "verified" ? "●" : v === "declared" ? "○" : "·"}</td>; })}</tr>
          ))}</tbody>
        </table>
      </div>
      <p className="hint mt-2">● comprovado por tarefa real · ○ declarado pelo fornecedor, ainda sem prova · · não tem. Páginas com login: nenhum agente guarda suas sessões, então ninguém tem.</p>
      {agent && <Drawer title={agent.name} onClose={() => setSelected("")}><AgentDetail agent={agent} /></Drawer>}
    </div>
  );
}
