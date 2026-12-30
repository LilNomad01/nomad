/**
 * Two different questions, never mixed: is this agent connected (evidence of authenticated communication),
 * and can it do work right now (a healthy CLI on the Mac, or a recent signal). Nothing here is assumed.
 */
export type Connection = "Não configurado" | "Aguardando autenticação" | "Autenticado" | "Conectado e testado" | "Execução periódica" | "Aguardando próxima consulta" | "Disponível sob demanda" | "Sem comunicação recente" | "Desconectado" | "Erro";
/** A routine seen in the agent's own MCP calls: sessions at a steady interval. */
export type Cadence = { everyMs: number; lastAt: Date; sessions: number };

/** Groups MCP calls into sessions (5 min apart) and finds a steady interval: at least 3 sessions, spread within 30%. */
export function findCadence(times: Date[]): Cadence | null {
  const sessions: number[] = [];
  let lastCall = -Infinity;
  for (const t of times.map((d) => d.getTime()).sort((a, b) => a - b)) { if (t - lastCall > 5 * 60_000) sessions.push(t); lastCall = t; }
  if (sessions.length < 3) return null;
  const gaps = sessions.slice(1).map((t, i) => t - sessions[i]!).sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)]!;
  if (median < 10 * 60_000) return null; // that is just someone working, not a routine
  const steady = gaps.filter((g) => Math.abs(g - median) <= median * 0.3).length / gaps.length;
  if (steady < 0.6) return null;
  return { everyMs: median, lastAt: new Date(sessions.at(-1)!), sessions: sessions.length };
}
export type Work = "Disponível" | "Executando" | "Aguardando tarefa" | "Aguardando aprovação" | "Pausado por você" | "Tarefa bloqueada" | "Falha" | "Indisponível";
/** Three questions, answered apart: is it linked, can it receive work, what is it doing. */
export type Link = "Configurado" | "Autenticado" | "Validado" | "Revogado";
export type Availability = "Disponível sob demanda" | "Disponível por consulta periódica" | "Aguardando próxima consulta" | "Indisponível";
export type Operation = "Em repouso" | "Executando" | "Aguardando aprovação" | "Tarefa bloqueada" | "Tarefa concluída" | "Falha";
type TaskRef = { id: string; objective: string; error?: string | null; at?: Date | null } | null;

type Input = {
  slug?: string; mode: string; revokedAt: Date | null; paused: boolean; integrationLevel: string; lastHeartbeatAt: Date | null;
  localOk: boolean | null; localDetail: string; localCheckedAt: Date | null;
  activeTokens: number; lastMcpAt: Date | null; engineOnline: boolean; running: number; waiting: number; blocked: number; lastFailed: boolean;
  /** the blocked task itself (the newest), so the screen can say exactly why; a task is never the agent */
  blockedTask?: TaskRef; failedTask?: TaskRef; lastCompletedAt?: Date | null;
  /** for GitHub executors: repository and token saved in Settings */
  githubReady?: boolean;
  /** for Claude Code in the cloud: Fire URL and token of its scheduled task saved in Settings */
  routineReady?: boolean;
  /** how old a local health check may be and still count; longer while the engine rests */
  localWindowMs?: number;
  cadence?: Cadence | null;
};

const within = (d: Date | null, ms: number, now: number) => !!d && now - d.getTime() < ms;
export const RECENT_MS = 15 * 60_000;
export const PERIODIC_MS = 6 * 3600_000;

const hhmm = (d: Date) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: process.env.NOMAD_TIMEZONE || "America/Sao_Paulo" });
export type AgentStatus = { connection: Connection; work: Work; why: string; nextAt?: Date | null;
  link: Link; availability: Availability; availabilityWhy: string; operation: Operation; operationWhy: string };
export function agentState(a: Input, now = Date.now()): AgentStatus {
  let nextAt: Date | null = null;
  let connection: Connection, why: string;
  if (a.revokedAt) return { connection: "Desconectado", work: "Indisponível", why: "Acesso removido por você.", link: "Revogado", availability: "Indisponível", availabilityWhy: "Acesso removido por você.", operation: "Em repouso", operationWhy: "" };
  const localFresh = a.engineOnline && within(a.localCheckedAt, a.localWindowMs ?? 7 * 60_000, now);
  if (a.mode === "github") {
    [connection, why] = a.githubReady
      ? ["Disponível sob demanda", `O NOMAD inicia pela nuvem: abre uma issue no repositório e chama ${a.slug === "claude-cloud" ? "@claude" : "@codex"}. A resposta volta pela issue.`]
      : ["Não configurado", "Falta escolher o repositório e salvar o token do GitHub em Ajustes → Executores na nuvem."];
  } else if (a.mode === "routine") {
    [connection, why] = a.routineReady
      ? ["Disponível sob demanda", "O NOMAD inicia na hora uma sessão do Claude Code na nuvem pelo gatilho oficial da tarefa agendada, sem você e sem o Mac."]
      : ["Não configurado", "Falta salvar a Fire URL e o token em Ajustes → Claude Code na nuvem."];
  } else if (a.slug === "claude-app") {
    // its identity also carries the owner's own chats and scheduled tasks: recent activity is not someone waiting for tasks
    [connection, why] = a.integrationLevel === "not_configured" && !a.lastMcpAt ? ["Não configurado", "Nunca foi ligado ao NOMAD MCP."]
      : ["Disponível sob demanda", "Só trabalha quando você abre uma conversa do Claude: o NOMAD não consegue acordá-lo. Para o Claude trabalhar sozinho, as tarefas vão para o Claude Code na nuvem."];
  } else if (a.mode === "local_cli") {
    if (a.localOk === null) [connection, why] = ["Não configurado", "O motor no Mac ainda não testou este programa."];
    else if (!localFresh) [connection, why] = ["Sem comunicação recente", "O motor no Mac está desligado ou o computador está dormindo."];
    else if (!a.localOk) [connection, why] = ["Erro", a.localDetail || "O programa não respondeu."];
    else [connection, why] = a.integrationLevel === "execution_validated" || a.integrationLevel === "auto_trigger_validated"
      ? ["Conectado e testado", "Já executou tarefa real neste Mac."]
      : ["Autenticado", "Programa instalado e logado no Mac; ainda sem execução comprovada."];
  } else {
    const c = a.cadence;
    const mins = c ? Math.round(c.everyMs / 60_000) : 0;
    if (c) nextAt = new Date(c.lastAt.getTime() + c.everyMs);
    if (within(a.lastMcpAt, RECENT_MS, now) || within(a.lastHeartbeatAt, RECENT_MS, now))
      [connection, why] = c ? ["Execução periódica", `Rotina a cada ~${mins} min; rodou há pouco. Próxima prevista por volta de ${hhmm(nextAt!)}.`] : ["Conectado e testado", "Falou com o MCP nos últimos 15 minutos."];
    // a routine agent is not "disconnected" between runs: only when the run is clearly late
    else if (c && now < c.lastAt.getTime() + c.everyMs * 1.6) [connection, why] = ["Execução periódica", `Rotina a cada ~${mins} min (${c.sessions} execuções em 36 h). Última às ${hhmm(c.lastAt)}, próxima prevista por volta de ${hhmm(nextAt!)}.`];
    else if (c) [connection, why] = ["Sem comunicação recente", `A rotina de ~${mins} min atrasou: a última foi às ${hhmm(c.lastAt)}.`];
    // a validated agent that works in rounds (the Muse runs about hourly) is not offline between rounds:
    // tasks wait for its next look. Only after 6 h without any signal is that called unavailable.
    else if ((a.integrationLevel === "execution_validated" || a.integrationLevel === "communication_validated" || a.integrationLevel === "auto_trigger_validated") && within(a.lastHeartbeatAt ?? a.lastMcpAt, PERIODIC_MS, now))
      [connection, why] = ["Aguardando próxima consulta", `Conexão validada; consulta o NOMAD de tempos em tempos (última às ${hhmm((a.lastHeartbeatAt ?? a.lastMcpAt)!)}). Tarefas para ele esperam a próxima consulta: o NOMAD não tem como acordá-lo antes.`];
    else if (a.integrationLevel === "execution_validated" || a.integrationLevel === "auto_trigger_validated" || a.lastMcpAt)
      [connection, why] = ["Disponível sob demanda", "Conexão já validada. Este agente age quando você o usa no app dele; o NOMAD não consegue acioná-lo de fora."];
    else if (a.lastHeartbeatAt) [connection, why] = ["Sem comunicação recente", "Já falou com o MCP, mas não agora."];
    else if (a.activeTokens) [connection, why] = ["Aguardando autenticação", "Acesso emitido, mas nenhuma chamada chegou ainda."];
    else [connection, why] = ["Não configurado", "Nunca foi ligado ao NOMAD MCP."];
  }
  const online = a.mode === "github" ? !!a.githubReady : a.mode === "routine" ? !!a.routineReady : a.mode === "local_cli" ? localFresh && !!a.localOk : connection === "Conectado e testado" || connection === "Execução periódica" || connection === "Aguardando próxima consulta";
  const validated = ["execution_validated", "auto_trigger_validated"].includes(a.integrationLevel) || (a.mode !== "local_cli" && a.integrationLevel === "communication_validated");
  const link: Link = validated ? "Validado" : (a.mode === "local_cli" ? a.localOk === true : !!a.lastMcpAt || !!a.lastHeartbeatAt) ? "Autenticado" : "Configurado";
  const availability: Availability = a.paused ? "Indisponível"
    : a.mode === "local_cli" ? (online ? "Disponível sob demanda" : "Indisponível")
    : connection === "Conectado e testado" ? "Disponível sob demanda"
    : connection === "Execução periódica" ? "Disponível por consulta periódica"
    : connection === "Aguardando próxima consulta" ? "Aguardando próxima consulta"
    : connection === "Disponível sob demanda" ? "Disponível sob demanda" : "Indisponível";
  const availabilityWhy = a.paused ? "Delegações pausadas por você." : why;
  // what it is doing: a blocked or failed task is reported as that task, with its reason, never as the agent being blocked
  const short = (t: TaskRef) => (t ? `"${t.objective.slice(0, 80)}"${t.error ? `: ${t.error.slice(0, 220)}` : ""}` : "");
  const operation: Operation = a.running ? "Executando" : a.waiting ? "Aguardando aprovação" : a.blocked ? "Tarefa bloqueada" : a.lastFailed ? "Falha" : a.lastCompletedAt ? "Tarefa concluída" : "Em repouso";
  const operationWhy = operation === "Executando" ? `${a.running} tarefa(s) em andamento.` : operation === "Aguardando aprovação" ? `${a.waiting} tarefa(s) esperando a sua aprovação; o agente segue disponível para o resto.`
    : operation === "Tarefa bloqueada" ? `${a.blocked > 1 ? `${a.blocked} tarefas bloqueadas. A mais recente: ` : "Tarefa bloqueada: "}${short(a.blockedTask ?? null)}. O agente continua disponível.`
    : operation === "Falha" ? `A última tarefa falhou: ${short(a.failedTask ?? null)}.` : operation === "Tarefa concluída" ? "Última tarefa concluída." : "Sem tarefa agora.";
  const work: Work = a.running ? "Executando" : a.paused ? "Pausado por você" : a.waiting ? "Aguardando aprovação" : !online && connection !== "Disponível sob demanda" ? "Indisponível"
    : a.blocked ? "Tarefa bloqueada" : a.lastFailed ? "Falha" : a.mode === "local_cli" || connection === "Disponível sob demanda" ? "Aguardando tarefa" : "Disponível";
  return { connection, work, why: a.paused ? `Delegações pausadas por você. ${why}` : why, nextAt, link, availability, availabilityWhy, operation, operationWhy };
}

export type CoreState = "idle" | "listening" | "thinking" | "delegating" | "executing" | "speaking" | "done" | "waiting_approval" | "error";
/**
 * The core shows what is really happening. "done" is a short beat (about 1.8 s) after something actually finished
 * (an answer arrived, a command changed the screen), the way OpenUltron's orb flashes "success" — never on a timer.
 */
export function coreState(s: { speaking: boolean; listening: boolean; requests: string[]; tasks: string[]; approvals: number; failedRecently: boolean; doneRecently?: boolean }): CoreState {
  if (s.speaking) return "speaking";
  if (s.tasks.includes("running")) return "executing";
  if (s.requests.includes("thinking")) return "thinking";
  if (s.doneRecently) return "done";
  if (s.listening) return "listening";
  if (s.tasks.some((t) => t === "assigned" || t === "queued") || s.requests.includes("pending")) return "delegating";
  if (s.approvals) return "waiting_approval";
  return s.failedRecently ? "error" : "idle";
}
