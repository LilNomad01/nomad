"use client";
import { Empty, Head, useApp, when } from "../ui";
import { approvalCode } from "@nomad/shared";

const VIA: Record<string, string> = { "user:voz": "por voz", "user:chat": "pelo chat", "user:painel": "pelo painel", "user:whatsapp": "pelo WhatsApp", "user:instagram": "pelo Instagram", "user:messenger": "pelo Messenger", user: "pelo painel" };

export default function Approvals() {
  const { data, act } = useApp();
  return (
    <div className="page">
      <Head title="Aprovações" />
      {!data.approvals.length && <Empty>Nada esperando sua decisão.</Empty>}
      <ul className="list">{data.approvals.map((a: any) => (
        <li key={a.id} className="item approval">
          <p className="break-words">{a.objective ?? a.summary}</p>
          <dl>
            <dt>Quem executa</dt><dd>{a.agent ?? "a definir"}</dd>
            <dt>Quem pediu</dt><dd>{a.requestedBy}</dd>
            <dt>Permissões</dt><dd>{a.permissions?.join(", ") || "somente leitura"}</dd>
            <dt>Pasta</dt><dd>{a.workspace ?? "nenhuma"}</dd>
            <dt>Vale até</dt><dd>{when(a.expiresAt)}</dd>
            <dt>Código</dt><dd>{approvalCode(a.id)} <span className="hint">(responda "aprovo {approvalCode(a.id)}" no chat, na ligação ou no WhatsApp)</span></dd>
          </dl>
          <pre className="output">{[a.summary, a.context && `Contexto: ${a.context}`, a.expected && `Entrega esperada: ${a.expected}`].filter(Boolean).join("\n\n")}</pre>
          <p className="flex gap-2 mt-3"><button className="btn warn" onClick={() => act({ type: "approval", id: a.id, approve: true, via: "panel" })}>Aprovar</button><button className="btn" onClick={() => act({ type: "approval", id: a.id, approve: false, via: "panel" })}>Recusar</button></p>
        </li>
      ))}</ul>
      {data.decided.length > 0 && <><h2>Decididas</h2>{data.decided.map((a: any) => <p className="item hint" key={a.id}>{({ approved: "Aprovada", rejected: "Recusada", expired: "Expirada" } as any)[a.status]}, {a.decidedBy && VIA[a.decidedBy] ? ` ${VIA[a.decidedBy]}` : ""}, {when(a.decidedAt ?? a.createdAt)}: {a.summary.slice(0, 160)}</p>)}</>}
      <h2>Aprovar pelos canais</h2>
      <p className="hint">No chat, na ligação ou no WhatsApp pareado: "pode enviar", "aprovo 7F3A", "cancela isso". Quem registra a decisão é o servidor, nunca um agente.</p>
      <p className="inline"><button className="btn" onClick={() => act({ type: "approvals.relay_self", on: !data.relaySelf })}>{data.relaySelf ? "Parar de aceitar pelo WhatsApp o que o próprio Muse vai executar" : "Aceitar pelo WhatsApp também o que o próprio Muse vai executar"}</button></p>
      <h2>Autorizações permanentes</h2>
      <p className="hint">Só categorias reversíveis e de baixo risco. Produção, mensagens para outras pessoas, exclusões, pagamentos e dados sensíveis sempre pedem aprovação. Valem 30 dias e podem ser revogadas a qualquer momento; cada uso fica registrado.</p>
      {Object.entries(data.grantable ?? {}).filter(([k]) => !k.startsWith("desktop.")).map(([key, label]) => {
        const g = data.grants?.[key]; const on = !!g && new Date(g.until).getTime() > Date.now();
        return (
          <p key={key} className="inline">
            <button className="btn" onClick={() => act({ type: "grant", key, on: !on })}>{on ? "Revogar" : "Autorizar sempre"}</button>
            <span>{label as string}{on ? <span className="hint"> · até {when(g.until)}</span> : null}</span>
          </p>
        );
      })}
      <h2>Aprovar pelo WhatsApp o que o próprio Muse executa</h2>
      <p className="hint">{data.relaySelf ? "Ligado: uma resposta sua no WhatsApp aprova até tarefas do Muse. Risco: é o próprio Muse quem entrega essa resposta ao NOMAD." : "Desligado (mais seguro): tarefas que o próprio Muse executaria, como mandar uma DM, se aprovam pelo app ou por voz."}</p>
    </div>
  );
}
