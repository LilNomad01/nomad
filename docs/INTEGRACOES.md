# Integrações (10/12/2026)

| Agente | Como entra | Pode ser acionado pelo NOMAD? | Situação comprovada |
|---|---|---|---|
| GPT (cérebro) | `codex exec` com login ChatGPT | Sim, pelo motor no Mac | Só com dublê |
| Codex (executor) | CLI no Mac | Sim; sempre pede sua aprovação | Só com dublê |
| Claude Code (executor) | CLI no Mac | Sim | Só com dublê |
| Claude (app) e Duet | Conector MCP | Não. Duet roda rotinas agendadas | Conector validado; Duet gravou memória numa rotina agendada |
| ChatGPT | MCP customizado no ChatGPT web | Não | Não conectado. Pro: só leitura; escrita em Business/Enterprise |
| OpenAI Dots | Plugins da conta ChatGPT | Não | Não conectado |
| Meta Muse | Conector MCP | Não | Não conectado |
| Crosswalk | Ponte opcional | Só se você autorizar | Desligado |

O conector do Claude está registrado como `claude-code`. Para o app mostrar Claude e Duet separados, remova o conector e autorize de novo escolhendo "Claude (app)".

## Coordenador externo
Marque "Pode coordenar" no agente (tela Agentes) e reconecte-o. Ele ganha `list_pending_requests`, `claim_request`, `create_task` (com `request_id`) e `answer_request`. Quem assume o pedido primeiro responde; com o motor ligado, normalmente será o GPT do Codex.

Fontes: [MCP no ChatGPT](https://help.openai.com/en/articles/12584461) · [Codex não interativo](https://learn.chatgpt.com/docs/non-interactive-mode) · [Claude Code com assinatura](https://support.claude.com/en/articles/15036540)
