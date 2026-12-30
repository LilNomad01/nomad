# NOMAD 100% na nuvem

## O que roda onde
| Parte | Onde | Depende do Mac? |
|---|---|---|
| Servidor MCP | Vercel (nomad-mcp) | não |
| Interface | Vercel (nomad-web) | não |
| Banco, memória, conversas, tarefas, eventos | Neon | não |
| Cérebro (GPT) | seu **dot** no ChatGPT, acionado por MCP Events | não |
| Cofre do Obsidian | GitHub (`obsidian-cofre`) via plugin Obsidian Git | não |
| Voz | ElevenLabs (fala) + reconhecimento do aparelho (ouvir) | não |
| Claude Code / Codex locais | motor no Mac | sim (opcional, reserva) |

## Como o dot vira o cérebro
1. Ajustes → Cérebro na nuvem → "Permitir que o dot coordene".
2. No dot: Plugins → NOMAD → reconectar → reescanear.
3. Colar no dot o texto de Ajustes (assina `nomad.request.created`).
4. Cada mensagem nova gera um evento assinado (Standard Webhooks) para o ChatGPT; o dot chama `claim_request`, lê, responde com `answer_request` ou cria tarefas.
5. Se o dot não pegar em 2 min, o motor do Mac (se ligado) pega. A troca nunca é silenciosa.

Limites oficiais: MCP Events é especificação em rascunho; a OpenAI não promete latência (processamento assíncrono); o dot não faz ligações por enquanto e não tem API para apps de terceiros.

## Variáveis no Vercel (projeto nomad-web)
- `ELEVENLABS_API_KEY`, opcional `ELEVENLABS_VOICE_ID` (padrão: Andre W., pt-BR).
- `OBSIDIAN_REPO=SUA_CONTA/SEU_COFRE` e `GITHUB_TOKEN` (fine-grained, só esse repo, Contents: read and write).
- `DATABASE_URL` (já existe).

## Deploy automático
Para publicar sua instância, conecte o seu repositório aos dois projetos do Vercel:
- nomad-web: Root Directory `apps/web` (o build aplica as migrations do banco em produção).
- nomad-mcp: Root Directory `deploy/nomad-mcp` (pacote já gerado e versionado; atualize com `pnpm build:cloud`).
