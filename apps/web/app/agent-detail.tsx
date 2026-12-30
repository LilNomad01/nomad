"use client";
import { useState } from "react";
import { TaskRow } from "./tasks";
import { MiniGraph } from "./graph";
import { track } from "./views/agents";
import { Confirm, Copy, Empty, State, span, useApp, values, when } from "./ui";
import { ABILITIES, ABILITY_LABEL } from "@nomad/shared";

export function AgentDetail({ agent: a }: { agent: any }) {
  const { data, act } = useApp();
  const [token, setToken] = useState("");
  const [sent, setSent] = useState("");
  const local = a.mode === "local_cli";
  const mine = data.tasks.filter((t: any) => t.assignedAgent === a.slug);
  const logs = data.audit.filter((l: any) => l.actor === a.slug).slice(0, 25);
  const coordinator = a.scopes.includes("brain:coordinate");
  const notes = a.scopes.includes("notes:write") ? "write" : a.scopes.includes("notes:read") ? "read" : "none";
  const last = [a.lastMcpAt, a.lastHeartbeatAt, local ? a.localCheckedAt : null].filter(Boolean).sort().at(-1) as string | undefined;
  return (
    <div className="detail">
      <p className="flex flex-wrap gap-2"><State>{a.link}</State><State>{a.availability}</State><State>{a.operation}</State></p>
      <dl>
        <dt>Disponibilidade</dt><dd>{a.availabilityWhy}</dd>
        <dt>Operação</dt><dd>{a.operationWhy}</dd>
      </dl>
      <p className="hint">{a.why}</p>
      <p className="track mt-3">{track(a).map((s) => <span key={s.label} data-on={String(s.on)}>{s.label}</span>)}</p>
      {local && a.lastMcpAt && <p className="notice mt-3">Um conector MCP também usou esta identidade (o app Claude, autorizado antes da correção). Isso não prova que o programa no Mac funciona. Reconecte o conector do Claude para ele passar a ser "Claude (app)".</p>}
      <dl>
        <dt>Última comunicação</dt><dd>{when(last)}</dd>
        <dt>Como é acionado</dt><dd>{local ? "O motor no Mac executa o programa quando há tarefa." : "Só age quando você usa o agente e ele consulta o NOMAD."}</dd>
        {a.nextAt && <><dt>Próxima rotina prevista</dt><dd>{when(a.nextAt)}</dd></>}
        <dt>Capacidades</dt><dd>{a.capabilities.filter((c: string) => !(ABILITIES as readonly string[]).includes(c)).join(", ") || "nenhuma declarada"}</dd>
        <dt>Autenticação</dt><dd>{a.authMethod || "não definida"}</dd>
        <dt>Limitações</dt><dd>{a.limitations || "nenhuma registrada"}</dd>
        <AgentNumbers slug={a.slug} />
      </dl>

      <h3>O que ele consegue fazer de verdade</h3>
      <ul className="abilities">
        {ABILITIES.map((k) => { const v = a.abilities?.[k] ?? "none"; return (
          <li key={k} data-v={v}><span>{ABILITY_LABEL[k]}</span><b>{v === "verified" ? "comprovado" : v === "declared" ? "declarado, sem prova" : "não"}</b></li>
        ); })}
      </ul>
      <p className="hint">"Comprovado" só acende quando uma tarefa real que exigia isso terminou. O GPT só delega a quem tem todas as capacidades pedidas.</p>
      <Sessions slug={a.slug} />
      {a.slug === "meta-muse" && <MuseTrigger />}
      {a.slug === "meta-muse" && <MuseAcceptance />}
      <Messaging agent={a} />
      <MiniGraph focus={`agent:${a.slug}`} />
      <div className="flex flex-wrap gap-2">
        {local && <button className="btn" disabled={!!a.testRequestedAt} onClick={() => act({ type: "agent.test", id: a.id })}>{a.testRequestedAt ? "Teste pedido ao Mac" : "Testar conexão"}</button>}
        <button className="btn" onClick={() => act({ type: "agent.pause", id: a.id, paused: !a.paused })}>{a.paused ? "Retomar delegações" : "Pausar delegações"}</button>
        <button className="btn" onClick={async () => { const out = await act({ type: "agent.token", id: a.id }); if (out?.token) setToken(out.token); }}>Gerar token de acesso</button>
        {(a.activeTokens > 0 || a.revokedAt) && <Confirm label={`Revogar acessos (${a.activeTokens})`} confirm="Revogar mesmo?" onConfirm={() => act({ type: "agent.revoke", id: a.id })} />}
      </div>
      {token && <div className="mt-2"><p className="hint">Copie agora: ele não aparece de novo. Vale 90 dias.</p><Copy text={token} /></div>}

      {!local && <section><h3>Conectar ou testar</h3>
        <p className="hint">Adicione este endereço como conector MCP no agente e, na autorização, escolha {a.name}. Depois peça a ele a frase abaixo; a resposta aparece aqui.</p>
        {data.config.mcpUrl ? <Copy text={data.config.mcpUrl} /> : <p className="notice">NOMAD_PUBLIC_URL não está configurado neste app.</p>}
        <Copy text="Use o conector NOMAD: chame agent_heartbeat e diga quais permissões você tem." />
      </section>}

      <section><h3>Enviar tarefa</h3>
        <form className="stack" onSubmit={async (e) => { const form = e.currentTarget; const v = values(e); const out = await act({ type: "task.send", agent: a.slug, ...v }); if (out?.ok) { form.reset(); setSent(local ? "Tarefa criada." : "Tarefa criada. Ela espera este agente consultar o NOMAD."); } }}>
          <textarea className="field" name="objective" rows={2} required placeholder="O que ele deve fazer" aria-label="Objetivo da tarefa" />
          {local && <select className="field" name="workspace" aria-label="Pasta" defaultValue={data.engine.workspaces[0] ?? ""}><option value="">Sem pasta</option>{data.engine.workspaces.map((w: string) => <option key={w}>{w}</option>)}</select>}
          <button className="btn self-start" disabled={a.paused || !!a.revokedAt}>Enviar</button>
          {sent && <p className="hint" role="status">{sent}</p>}
        </form>
      </section>

      <section><h3>Operações</h3>{mine.length ? <ul className="list">{mine.slice(0, 8).map((t: any) => <TaskRow key={t.id} task={t} />)}</ul> : <Empty>Nenhuma tarefa ainda.</Empty>}</section>

      <section><h3>Permissões</h3>
        <label className="check"><input type="checkbox" checked={a.allProjects} onChange={(e) => act({ type: "agent.projects", id: a.id, all: e.target.checked, projectIds: a.projectIds })} /> Todos os projetos</label>
        {!a.allProjects && data.projects.map((p: any) => (
          <label className="check" key={p.id}><input type="checkbox" checked={a.projectIds.includes(p.id)} onChange={(e) => act({ type: "agent.projects", id: a.id, all: false, projectIds: e.target.checked ? [...a.projectIds, p.id] : a.projectIds.filter((x: string) => x !== p.id) })} /> {p.name}</label>
        ))}
        {!local && <label className="check"><input type="checkbox" checked={coordinator} onChange={(e) => act({ type: "agent.coordinate", id: a.id, allowed: e.target.checked })} /> Pode coordenar: ler seus pedidos e responder como NOMAD (reconecte o agente depois de marcar)</label>}
      </section>

      <section><h3>Cofre do Obsidian</h3>
        <p className="hint">Por agente. Sem acesso, ele não vê nem as ferramentas de notas. Escrita é só na pasta NOMAD/Notas.</p>
        <div className="flex flex-wrap gap-2">
          {(["none", "read", "write"] as const).map((v) => (
            <button key={v} className="chip" aria-pressed={notes === v} onClick={() => act({ type: "agent.notes", id: a.id, access: v })}>{v === "none" ? "Sem acesso" : v === "read" ? "Ler notas" : "Ler e escrever em NOMAD/Notas"}</button>
          ))}
        </div>
      </section>

      <section><h3>Registro</h3>
        {a.evidence.slice(-4).map((e: any, i: number) => <p className="hint" key={`e${i}`}>{when(e.at)}: {e.note}</p>)}
        {logs.map((l: any) => <p className="hint mono" key={l.id}>{when(l.createdAt)} {l.action} {l.outcome}</p>)}
        {!logs.length && !a.evidence.length && <Empty>Sem registros deste agente.</Empty>}
      </section>
    </div>
  );
}

/**
 * Outside messages (WhatsApp, Instagram, Messenger): six separate facts. What the agent declares, what a real
 * confirmed send proved, who it may write to, and that every send waits for the owner.
 */
function Messaging({ agent: a }: { agent: any }) {
  const { data, act } = useApp();
  const [list, setList] = useState((a.recipients ?? []).join(", "));
  const sends = data.tasks.filter((t: any) => t.assignedAgent === a.slug && t.permissions?.includes("send_external"));
  const social = a.capabilities.some((c: string) => /social|whatsapp|instagram|messag|meta/i.test(c));
  if (!sends.length && !social) return null;
  const deliveries = data.events.filter((e: any) => e.type === "task.delivery" && e.actor === a.slug);
  const confirmed = deliveries.find((e: any) => ["sent", "delivered", "read"].includes(e.payload?.status));
  const done = sends.find((t: any) => t.status === "completed");
  const blocked = data.events.filter((e: any) => e.type === "task.duplicate_blocked" && sends.some((t: any) => t.id === e.taskId)).length;
  const label: Record<string, string> = { sent: "enviada", delivered: "entregue", read: "lida", failed: "falhou" };
  return (
    <section>
      <h3>Mensagens externas (WhatsApp, Instagram, Messenger)</h3>
      <dl>
        <dt>Conta conectada</dt><dd>{confirmed ? `${confirmed.payload.channel}: um envio confirmado pela plataforma em ${when(confirmed.payload.at)}` : "o agente não informa ao NOMAD qual conta usa; só um envio confirmado comprova"}</dd>
        <dt>Leitura de mensagens</dt><dd>{social ? "declarada pelo agente, sem prova" : "não declarada"}</dd>
        <dt>Envio</dt><dd>{confirmed ? `comprovado (${label[confirmed.payload.status]}) para ${confirmed.payload.recipient}` : done ? `tarefa concluída em ${when(done.finishedAt ?? done.updatedAt)}, sem confirmação da plataforma` : "nunca comprovado"}</dd>
        <dt>Destinatários autorizados</dt><dd>{a.recipients?.length ? a.recipients.join(", ") : "nenhuma lista: cada envio mostra o destinatário na aprovação"}</dd>
        <dt>Aprovação</dt><dd>todo envio externo espera a sua aprovação; nenhum agente aprova as próprias ações</dd>
        <dt>Disponibilidade agora</dt><dd>{a.connection}{a.nextAt ? `; próxima consulta prevista ${when(a.nextAt)}` : ""}</dd>
        {blocked > 0 && <><dt>Duplicadas barradas</dt><dd>{blocked} pedido(s) repetido(s) juntado(s) à tarefa aberta</dd></>}
      </dl>
      {deliveries.length > 0 && <ul className="list text-sm">{deliveries.slice(0, 6).map((e: any) => <li key={e.id} className="item">{when(e.payload.at)} · {e.payload.channel} → {e.payload.recipient}: <b>{label[e.payload.status] ?? e.payload.status}</b>{e.payload.outside_list ? " · FORA DA LISTA" : ""}</li>)}</ul>}
      <form className="inline mt-2" onSubmit={async (e) => { e.preventDefault(); await act({ type: "agent.recipients", id: a.id, recipients: list.split(",").map((x: string) => x.trim()).filter(Boolean) }); }}>
        <input className="field" value={list} onChange={(e) => setList(e.target.value)} placeholder="Ex.: +55 11 99999-9999, @drb.solucoes" aria-label="Destinatários autorizados" />
        <button className="btn">Salvar lista</button>
      </form>
      <p className="hint">A lista vai junto com cada tarefa de envio e aparece na aprovação. Um envio informado para alguém fora da lista fica marcado e registrado na auditoria.</p>
    </section>
  );
}

/** What this agent did, by job: answering, coordinating, delegating, executing. No measurement shows as "sem medição", never as 0 s. */
function AgentNumbers({ slug }: { slug: string }) {
  const { data } = useApp();
  const m = data.metrics?.[slug];
  if (!m) return <><dt>Histórico (30 dias)</dt><dd>sem atividade registrada</dd></>;
  const p = (x: { n: number; p50: number | null; p95: number | null }) => (x.n && x.p50 !== null ? `${span(x.p50)} mediana, ${span(x.p95 ?? x.p50)} p95 (${x.n})` : "sem medição");
  return (
    <>
      <dt>Conversas respondidas</dt><dd>{m.answered}</dd>
      <dt>Pedidos coordenados</dt><dd>{m.coordinated}</dd>
      <dt>Tarefas delegadas</dt><dd>{m.delegated}</dd>
      <dt>Tarefas executadas</dt><dd>{m.executed} concluídas, {m.failed} falhas{m.successRate !== null ? `, ${Math.round(m.successRate * 100)}% de sucesso` : ""}</dd>
      <dt>Espera até assumir</dt><dd>{p(m.wait)}</dd>
      <dt>Tempo de execução</dt><dd>{p(m.exec)}</dd>
      <dt>Tempo total percebido por você</dt><dd>{p(m.perceived)}</dd>
    </>
  );
}

const ENV_LABEL: Record<string, string> = { app: "Muse App", whatsapp: "Muse no WhatsApp", autonomous: "Muse autônomo (rotina)", mail: "Muse Mail", other: "outro", "não informado": "ambiente não informado" };

/** Every authorized session of this identity, with the environment it declared and what it verified there. */
function Sessions({ slug }: { slug: string }) {
  const { data } = useApp();
  const list = (data.sessions ?? []).filter((x: any) => x.agentSlug === slug);
  if (!list.length) return null;
  return (
    <section>
      <h3>Sessões autorizadas</h3>
      <p className="hint">Mesma identidade ({slug}), sessões separadas: cada login OAuth ou token fixo é uma. Nenhuma compartilha token com outra.</p>
      <ul className="list text-sm">{list.map((x: any) => {
        const c = x.capabilities ?? {};
        const caps = [c.instagram_accounts?.length ? `Instagram: ${c.instagram_accounts.join(", ")}` : c.instagram_accounts ? "Instagram: nenhuma conta" : null,
          c.facebook_pages?.length ? `Facebook: ${c.facebook_pages.join(", ")}` : null, c.whatsapp === true ? "WhatsApp: sim" : c.whatsapp === false ? "WhatsApp: não" : null,
          c.nomad_tools === false ? "sem as ferramentas do NOMAD" : null].filter(Boolean).join(" · ");
        return <li key={x.id} className="item"><b>{ENV_LABEL[x.environment] ?? x.environment}</b> <span className="hint">({x.client || "cliente desconhecido"}, {x.calls} chamadas, última {when(x.lastSeenAt)})</span>
          <span className="hint block">{caps || (x.declaredAt ? "nada verificado" : "ainda não declarou o ambiente (ferramenta declare_environment)")}{c.note ? ` · ${c.note}` : ""}</span></li>;
      })}</ul>
    </section>
  );
}

/** How the Muse is started, only through the MCP: the NOMAD cannot call into the Muse; the Muse calls the NOMAD. */
function MuseTrigger() {
  const { data, act } = useApp();
  const tl: any[] = data.museTimeline ?? [];
  const w: any = data.museWatch;
  const r: any = data.museRoute;
  // "on demand" only after one real full cycle: the watcher saw it, the Muse claimed it and delivered
  const done = tl.find((x) => x.status === "completed" && x.watch_positive_at && x.started_at);
  const waits = tl.filter((r) => r.started_at).map((r) => new Date(r.started_at).getTime() - new Date(r.assigned_at ?? r.created_at).getTime()).sort((x, y) => x - y);
  return (
    <section>
      <h3>Mecanismo de acionamento (MCP)</h3>
      <dl>
        <dt>Pelo WhatsApp</dt><dd>imediato: você fala com o Muse, ele chama create_request no MCP e espera a resposta com get_request.</dd>
        <dt>Tarefas do NOMAD para o Muse</dt><dd>por consulta (polling), não push: o Muse lê a fila com list_tasks quando uma rotina dele roda, e pega com claim_task. O MCP não tem como chamar o Muse.</dd>
        <dt>Vigia leve (rota pública sim/não)</dt><dd>{!data.watchOn ? "rota desligada" : r?.active ? `ativo: última consulta ${when(r.last_at)}, intervalo ${span((r.interval_s ?? 0) * 1000)}` : r?.hits ? `parado (última consulta ${when(r.last_at)})` : "nenhuma consulta ainda"}{r?.last_positive_at ? ` · último "pending: true" ${when(r.last_positive_at)}` : ""}{" "}
          <button className="btn" onClick={() => act({ type: "watch.enabled", on: !data.watchOn })}>{data.watchOn ? "Desligar a rota" : "Ligar a rota"}</button></dd>
        <dt>Disponível sob demanda</dt><dd>{done ? `comprovado: ${done.id.slice(0, 8)} foi detectada pelo vigia e entregue pelo Muse` : "não comprovado: falta um teste completo (vigia → Muse → claim → resultado)"}</dd>
        <dt>Monitoramento da fila</dt><dd>{w?.active ? "ativo (consultas chegando no intervalo)" : w?.polls24h ? "parado: as consultas pararam de chegar" : "nenhuma consulta à fila nas últimas 24 h"}</dd>
        <dt>Última consulta à fila</dt><dd>{w?.lastPollAt ? `${when(w.lastPollAt)} (${w.polls24h} em 24 h, ${w.sessions} sessão${w.sessions === 1 ? "" : "ões"})` : "nunca"}</dd>
        <dt>Intervalo efetivo (medido)</dt><dd>{w?.intervalS ? `mediana ${span(w.intervalS * 1000)}, menor ${span((w.minIntervalS ?? w.intervalS) * 1000)}` : "sem medição"}</dd>
        <dt>Na fila / em execução</dt><dd>{w ? `${w.pending} pendente${w.pending === 1 ? "" : "s"}${w.running ? ` · executando ${w.running.id.slice(0, 8)} desde ${when(w.running.started_at)}` : ""}` : "—"}</dd>
        <dt>Atribuição → recebida (média)</dt><dd>{w?.avg_receipt_s != null ? span(w.avg_receipt_s * 1000) : "sem medição"}</dd>
        <dt>Atribuição → claim (real)</dt><dd>{waits.length ? `mediana ${span(waits[Math.floor(waits.length / 2)]!)}, pior ${span(waits.at(-1)!)} (${waits.length} tarefas)` : "sem medição"}</dd>
        <dt>Último resultado</dt><dd>{w?.last_result ? `${w.last_result.status} ${when(w.last_result.at)}: ${w.last_result.text}${w.last_result.evidence ? ` (evidência: ${w.last_result.evidence})` : ""}` : "nenhum"}</dd>
      </dl>
    </section>
  );
}

/** The acceptance test: a new read-only task, and its real timeline. Nothing here is counted as working until the Muse claims and delivers. */
function MuseAcceptance() {
  const { data, act } = useApp();
  const rows: any[] = data.museTimeline ?? [];
  const [msg, setMsg] = useState("");
  const d = (a?: string | null, b?: string | null) => (a && b ? span(new Date(b).getTime() - new Date(a).getTime()) : "—");
  return (
    <section>
      <h3>Teste de aceitação (sob demanda)</h3>
      <p className="hint">Cria uma tarefa nova, só de leitura: ler os seguidores de @gulloxv. Proibido mandar mensagens, publicar ou mudar contas.</p>
      <p className="inline"><button className="btn" onClick={async () => { const out = await act({ type: "muse.acceptance" }); setMsg(out?.task_id ? `Tarefa ${out.task_id.slice(0, 8)} criada (${out.status}).` : "Não consegui criar."); }}>Criar a tarefa de teste agora</button></p>
      {msg && <p className="hint">{msg}</p>}
      {rows.length > 0 && <div className="overflow-x-auto"><table className="perf"><thead><tr><th>Tarefa</th><th>Atribuída</th><th>→ vigia viu</th><th>→ recebida</th><th>Atribuição → claim</th><th>Claim → resultado</th><th>Total</th><th>Estado</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}>
          <td title={r.objective}>{r.id.slice(0, 8)}</td><td>{when(r.assigned_at ?? r.created_at)}</td><td>{d(r.assigned_at ?? r.created_at, r.watch_positive_at)}</td><td>{d(r.assigned_at ?? r.created_at, r.seen_at)}</td>
          <td>{d(r.assigned_at ?? r.created_at, r.started_at)}</td><td>{d(r.started_at, r.finished_at)}</td><td>{d(r.assigned_at ?? r.created_at, r.finished_at)}</td>
          <td title={`${r.outcome}${r.evidence ? `\nEvidência: ${r.evidence}` : ""}`}>{r.status}{r.attempts > 1 ? ` (${r.attempts} claims)` : ""}</td>
        </tr>)}</tbody></table></div>}
      <p className="hint">"Recebida" é a primeira leitura da fila (list_tasks) que mostrou a tarefa ao Muse; o claim é a prova de que ele pegou. Resultado e evidência aparecem ao passar o mouse no estado.</p>
    </section>
  );
}
