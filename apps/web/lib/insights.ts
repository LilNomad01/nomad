/**
 * Briefing and self-diagnosis, built only from the state the app already loaded (no extra queries, no model tokens).
 * Every line points at something stored: a task, an approval, an agent's message, a sync error. Nothing is guessed.
 */
type S = any;
const H = 3_600_000;
const age = (d: string | Date | null | undefined, now: number) => (d ? now - new Date(d).getTime() : Infinity);
const first = (t: string, n = 140) => {
  const clean = String(t ?? "").replace(/^Pensamento proativo d[ao] [^:]+:\s*/i, "").replace(/[#*_`>]/g, "").trim();
  return (clean.match(new RegExp(`^[\\s\\S]{10,${n}}?[.!?](\\s|$)`))?.[0] ?? clean.slice(0, n)).trim();
};
const who = (s: S, slug: string) => (slug === "nomad-core" ? "GPT" : s.agents.find((a: S) => a.slug === slug)?.name ?? slug);

export type BriefItem = { text: string; tone?: "red" | "amber" | "green" | "cyan"; ref?: { view: string; focus?: string } };
export type BriefSection = { key: string; title: string; items: BriefItem[]; empty: string };
export const BRIEF_SECTIONS: { key: string; title: string }[] = [
  { key: "decisions", title: "Decisões que dependem de você" },
  { key: "problems", title: "Problemas identificados" },
  { key: "priorities", title: "Prioridades" },
  { key: "pending", title: "Pendências" },
  { key: "opportunities", title: "Oportunidades" },
  { key: "done", title: "Concluído nas últimas 24 h" },
  { key: "projects", title: "Projetos" },
  { key: "agenda", title: "Compromissos e rotinas" },
];

export function briefing(s: S, keys: string[] = BRIEF_SECTIONS.map((x) => x.key), now = Date.now()): BriefSection[] {
  const tasks: S[] = s.tasks ?? [], pro: S[] = (s.proactive ?? []).filter((m: S) => m.status && m.kind !== "coordinator_reply");
  const build: Record<string, () => { items: BriefItem[]; empty: string }> = {
    decisions: () => ({
      items: [
        ...(s.approvals ?? []).map((a: S) => ({ text: `Aprovar: ${first(a.summary ?? a.action ?? "ação", 120)}`, tone: "amber" as const, ref: { view: "Aprovações" } })),
        ...tasks.filter((t) => t.status === "waiting_approval").map((t) => ({ text: `Tarefa esperando sua aprovação: ${first(t.objective, 110)}`, tone: "amber" as const, ref: { view: "Operações", focus: t.id } })),
      ],
      empty: "Nada esperando você.",
    }),
    problems: () => ({
      items: [
        ...pro.filter((m) => m.kind === "problem" && age(m.createdAt, now) < 72 * H && !["declined", "done"].includes(m.status))
          .map((m) => ({ text: `${who(s, m.fromAgent)} avisou: ${first(m.body)}`, tone: "red" as const, ref: { view: "Autônoma" } })),
        ...tasks.filter((t) => t.status === "failed" && age(t.updatedAt, now) < 24 * H)
          .map((t) => ({ text: `Falhou: ${first(t.objective, 90)}${t.error ? ` (${first(t.error, 80)})` : ""}`, tone: "red" as const, ref: { view: "Operações", focus: t.id } })),
        ...diagnose(s, now).filter((d) => d.severity === "error").map((d) => ({ text: d.title, tone: "red" as const, ref: { view: "Command Center" } })),
      ],
      empty: "Nenhum problema registrado.",
    }),
    priorities: () => ({
      items: pro.filter((m) => m.priority === "high" && age(m.createdAt, now) < 72 * H && !["declined", "done"].includes(m.status))
        .map((m) => ({ text: `${who(s, m.fromAgent)}: ${first(m.body)}${m.coordinatorReply ? ` Decisão: ${first(m.coordinatorReply, 90)}` : ""}`, tone: "amber" as const, ref: { view: "Autônoma" } })),
      empty: "Nada marcado como urgente.",
    }),
    pending: () => ({
      items: tasks.filter((t) => ["queued", "assigned", "running", "blocked"].includes(t.status))
        .map((t) => ({ text: `${t.status === "running" ? "Em execução" : t.status === "blocked" ? "Bloqueada" : "Na fila"}: ${first(t.objective, 110)}${t.assignedAgent ? ` · ${who(s, t.assignedAgent)}` : ""}`, tone: t.status === "running" ? ("cyan" as const) : undefined, ref: { view: "Operações", focus: t.id } })),
      empty: "Nenhuma tarefa aberta.",
    }),
    opportunities: () => ({
      items: pro.filter((m) => (m.kind === "opportunity" || m.kind === "suggestion") && age(m.createdAt, now) < 7 * 24 * H && m.status !== "declined")
        .map((m) => ({ text: `${who(s, m.fromAgent)}: ${first(m.body)}`, tone: "green" as const, ref: { view: "Autônoma" } })),
      empty: "Nenhuma oportunidade registrada pelos agentes nesta semana.",
    }),
    done: () => ({
      items: tasks.filter((t) => t.status === "completed" && age(t.updatedAt, now) < 24 * H)
        .map((t) => ({ text: `${first(t.objective, 110)}${t.assignedAgent ? ` · ${who(s, t.assignedAgent)}` : ""}`, tone: "green" as const, ref: { view: "Operações", focus: t.id } })),
      empty: "Nada concluído nas últimas 24 h.",
    }),
    projects: () => ({
      items: (s.projects ?? []).map((p: S) => {
        const mine = tasks.filter((t) => t.projectId === p.id);
        const open = mine.filter((t) => !["completed", "failed", "cancelled"].includes(t.status)).length;
        return { text: `${p.name}: ${open} ${open === 1 ? "tarefa aberta" : "tarefas abertas"}, ${mine.length} no total`, ref: { view: "Projetos" } };
      }),
      empty: "Nenhum projeto cadastrado no NOMAD.",
    }),
    agenda: () => ({
      items: (s.schedules ?? []).filter((x: S) => x.status === "active").map((x: S) => ({ text: `Rotina "${x.name}": próxima ${new Date(x.nextRunAt).toLocaleString("pt-BR", { weekday: "short", hour: "2-digit", minute: "2-digit" })}`, ref: { view: "Automações" } })),
      empty: "Nenhuma rotina ativa. Calendário não conectado: compromissos de agenda não aparecem aqui.",
    }),
  };
  return BRIEF_SECTIONS.filter((x) => keys.includes(x.key)).map((x) => ({ ...x, ...build[x.key]!() }));
}

/** What the briefing sounds like when read aloud: short, counted, the important items by name. */
export function spokenBriefing(sections: BriefSection[], hour = new Date().getHours()) {
  const hi = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const parts = sections.map((sec) => {
    if (!sec.items.length) return "";
    const top = sec.items.slice(0, 2).map((i) => i.text.replace(/\s·\s.*/, "")).join("; ");
    return `${sec.title}: ${sec.items.length}. ${top}${sec.items.length > 2 ? `, e mais ${sec.items.length - 2}` : ""}.`;
  }).filter(Boolean);
  return parts.length ? `${hi}, chefe. ${parts.join(" ")}` : `${hi}, chefe. Tudo calmo: nada pendente, nenhum problema registrado.`;
}

export type Diagnosis = { key: string; severity: "error" | "warn" | "info"; title: string; detail: string; fix?: string; recovered?: boolean };

/** Self-diagnosis: what is broken or stuck right now, why, and what fixes it. */
export function diagnose(s: S, now = Date.now()): Diagnosis[] {
  const out: Diagnosis[] = [];
  const tasks: S[] = s.tasks ?? [];
  // brain
  if (!s.engine?.online && !s.engine?.cloudBrain) out.push({ key: "brain", severity: "error", title: "Nenhum cérebro disponível agora", detail: "O motor do Mac está desligado ou dormindo e nenhum dot está conectado como cérebro na nuvem. Mensagens ficam na fila.", fix: "Ligue o Mac ou conecte o dot em Ajustes → Cérebro na nuvem." });
  else if (!s.engine?.cloudBrain) out.push({ key: "cloud", severity: "info", title: "Cérebro só no Mac", detail: "Sem dot conectado, a conversa depende do Mac ligado.", fix: "Ajustes → Cérebro na nuvem." });
  const fallback = (s.events ?? []).find((e: S) => e.type === "brain.fallback" && age(e.createdAt, now) < 6 * H);
  if (fallback) out.push({ key: "limit", severity: "warn", title: "O GPT bateu o limite da assinatura", detail: `Desde ${new Date(fallback.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} as respostas usam o Claude reserva até o horário que a OpenAI indicou.`, recovered: true });
  // agents
  for (const a of s.agents ?? []) {
    if (a.revokedAt || a.paused) continue;
    if (a.connection === "Erro") out.push({ key: `agent:${a.slug}`, severity: "error", title: `${a.name} com erro`, detail: a.why });
    else if (a.mode === "local_cli" && s.engine?.online && a.localOk === false) out.push({ key: `agent:${a.slug}`, severity: "warn", title: `${a.name} indisponível no Mac`, detail: a.why, fix: "Confira se o programa está instalado e logado." });
    else if (a.connection === "Sem comunicação recente" && a.cadence) out.push({ key: `agent:${a.slug}`, severity: "warn", title: `Rotina do ${a.name} atrasada`, detail: a.why });
  }
  // credentials and sync
  const ob = s.obsidian;
  if (ob?.configured && ob.lastError) out.push({ key: "obsidian", severity: "error", title: /401/.test(ob.lastError) ? "Token do GitHub inválido (cofre do Obsidian)" : "Sincronização do Obsidian falhando", detail: ob.lastError, fix: "No Terminal do Mac: cd ~/nomad-cloud/nomad && bash scripts/chaves.sh github" });
  const voiceErr = (s.events ?? []).find((e: S) => e.type === "voice.error" && age(e.createdAt, now) < 6 * H);
  if (voiceErr) out.push({ key: "voice", severity: "warn", title: "ElevenLabs recusando a voz", detail: String(voiceErr.payload?.error ?? ""), fix: /créditos/.test(String(voiceErr.payload?.error)) ? "Espere a renovação mensal ou mude de plano." : "Confira a chave com: bash scripts/chaves.sh elevenlabs" });
  for (const sub of s.engine?.subscriptions ?? []) if (sub.failures > 0) out.push({ key: `sub:${sub.agent}:${sub.name}`, severity: "warn", title: "Avisos ao dot falhando", detail: `${sub.failures} entregas seguidas falharam${sub.lastError ? `: ${sub.lastError}` : ""}. O NOMAD tenta de novo sozinho.`, recovered: true });
  // limits
  for (const [k, label] of [["executions", "execuções de agentes"], ["conversations", "respostas de conversa"], ["autonomous", "rotinas e análises"]] as const) {
    const lim = s.limits?.[k], used = s.usage?.[k] ?? 0;
    if (lim && used >= lim) out.push({ key: `budget:${k}`, severity: "error", title: `Limite diário de ${label} atingido`, detail: `${used} de ${lim} hoje.`, fix: "Ajustes → Limites por dia." });
    else if (lim && used >= lim * 0.8) out.push({ key: `budget:${k}`, severity: "warn", title: `Perto do limite de ${label}`, detail: `${used} de ${lim} hoje.` });
  }
  // abandoned or stuck work
  const stuck = tasks.filter((t) => t.status === "queued" && age(t.createdAt, now) > 6 * H);
  if (stuck.length) out.push({ key: "stuck", severity: "warn", title: `${stuck.length} ${stuck.length === 1 ? "tarefa parada" : "tarefas paradas"} na fila há mais de 6 h`, detail: stuck.slice(0, 3).map((t) => first(t.objective, 70)).join("; "), fix: "Nenhum agente disponível com as capacidades pedidas. Veja a matriz em Agentes." });
  const oldApproval = tasks.filter((t) => t.status === "waiting_approval" && age(t.createdAt, now) > 24 * H);
  if (oldApproval.length) out.push({ key: "approvals", severity: "info", title: `${oldApproval.length} ${oldApproval.length === 1 ? "tarefa espera" : "tarefas esperam"} aprovação há mais de um dia`, detail: "Elas expiram sozinhas se ninguém aprovar.", fix: "Aprovações." });
  const failedReq = (s.requests ?? []).filter((r: S) => r.status === "failed" && age(r.updatedAt, now) < 24 * H);
  if (failedReq.length) out.push({ key: "requests", severity: "warn", title: `${failedReq.length} ${failedReq.length === 1 ? "pedido falhou" : "pedidos falharam"} nas últimas 24 h`, detail: first(failedReq[0].error ?? "", 160) });
  const waitingReq = (s.requests ?? []).filter((r: S) => r.status === "pending" && age(r.createdAt, now) > 3 * 60_000);
  if (waitingReq.length) out.push({ key: "queue", severity: "error", title: "Mensagens esperando o cérebro há mais de 3 minutos", detail: `${waitingReq.length} na fila.`, fix: "Abra o app NOMAD no Mac (acorda o motor) ou conecte o dot." });
  const order = { error: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}

/** Worth saying out loud while the app is open: urgent, a problem, or something the GPT turned into a task. Routine never. */
export const isImportantProactive = (m: S) => !!m.status && m.kind !== "coordinator_reply" && m.processedBy !== "nomad-regras"
  && (m.priority === "high" || m.kind === "problem" || m.status === "converted");
