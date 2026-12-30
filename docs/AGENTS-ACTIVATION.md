# Ativação dos agentes na nuvem (19/12)

## Claude Code na nuvem (`claude-cloud`): gatilho oficial, sob demanda

- Mecanismo: **tarefa agendada do Claude Code na nuvem** (antes "routine") com **só o gatilho de API**, sem horário.
  `POST https://api.anthropic.com/v1/claude_code/routines/trig_…/fire` com `Authorization: Bearer <token da tarefa>`,
  `anthropic-beta: experimental-cc-routine-2026-04-01`, `anthropic-version: 2023-06-01`, corpo `{"text": "NOMAD task_id=<id>"}`.
  Resposta: `claude_code_session_id` e `claude_code_session_url`. Docs: code.claude.com/docs/en/routines.
- Usa a assinatura Claude (sessões contam no uso do plano); nenhuma API de inferência. Recurso em research preview.
- Limites do provedor: 30 disparos/h por tarefa agendada, 100/h por conta (sem excedente). O NOMAD conta antes de chamar
  (no máximo 28/h) e reagenda.
- Fluxo: tarefa atribuída ao `claude-cloud` (já aprovada, se precisava) → `notifyAssigned` dispara na hora
  (`packages/orchestrator/src/routine.ts`) → a sessão abre na nuvem → primeira chamada MCP marca "sessão iniciada" →
  `claim_task` com o id → executa → `submit_result`. O gatilho só inicia a sessão; a tarefa vai pelo MCP.
- Identidade: segundo conector no claude.ai, **NOMAD Cloud**, URL `…/mcp/cloud`. O OAuth desse recurso só aceita a
  identidade `claude-cloud`; o conector normal (`…/mcp`) continua `claude-app`. Escopos e aprovações do NOMAD não mudam.
- Segredo: Fire URL + token colados em Ajustes → Claude Code na nuvem, selados no servidor (`settings.secret:claude_routine`),
  nunca devolvidos ao navegador. Regenerar o token na tarefa agendada invalida o anterior.
- Garantias: uma linha por tarefa em `agent_dispatches` (índice único) + passo atômico queued→firing (dois servidores
  nunca disparam duas vezes); 3 tentativas com espera (1, 5, 15 min, ou o Retry-After do 429); 401/403/404 param na
  hora e bloqueiam a tarefa com o motivo; sessão que não assumiu em 20 min ganha um novo início (tarefa já assumida
  nunca é redisparada, e o lease do claim impede execução dupla).
- Estados separados e com horário: atribuída · gatilho recebido (fired_at, sessão) · sessão iniciada (started_at) ·
  assumida (claimed_at) · entregue (delivered_at). Painel: Ajustes → Claude Code na nuvem.
- O caminho antigo (@claude numa issue do GitHub) fica só para agentes ainda em modo `github` (Codex na nuvem).

## Claude Duet / Claude app
- Não há mecanismo oficial publicado para iniciar uma tarefa do Duet/Cowork por uma chamada externa (o gatilho de API
  existe só para as tarefas agendadas do Claude Code). O Duet continua `mcp_pull`: lê a fila quando está em uso. O
  NOMAD não simula disponibilidade dele.

## Canais (channels)
- Empurram eventos para uma sessão do Claude Code JÁ aberta (local, `claude --channels`). Dependeriam do Mac ligado:
  não usados para isto.
