# N.O.M.A.D. — One Mind. Multiple Agents.

Infraestrutura pessoal de IA: o GPT interpreta o pedido, cria tarefas reais, delega a agentes especialistas, valida o resultado e responde com uma só voz.

Sem API de modelo: o GPT roda pelo Codex na sua conta ChatGPT e o Claude Code na sua assinatura. O que já foi comprovado e o que falta está em [docs/STATUS.md](docs/STATUS.md).

## Requisitos
Node 22+, pnpm 10, Postgres com pgvector (Neon serve), Codex CLI logado com a conta ChatGPT na máquina do motor. Claude Code é opcional.

## Começar (Mac)
```bash
cd nomad
corepack enable
pnpm install
cp .env.example .env          # preencha DATABASE_URL e NOMAD_WORKSPACES; rode `codex login`
pnpm db:migrate
pnpm nomad init voce@exemplo.com   # pede a senha (mín. 12)
pnpm nomad doctor                  # mostra quais executores estão prontos
```

## Prova real (primeiro fluxo completo, gasta limite das assinaturas)
```bash
pnpm first-flow
```
Pare o `pnpm worker` antes de rodar. O script cria uma pasta descartável com um código aleatório, pede ao GPT para delegar a leitura, executa com Claude Code (ou Codex), valida, grava no banco e recupera pela memória. Termina com `APROVADO` ou `REPROVADO`.
Se só houver Codex, a tarefa para em aprovação: rode `pnpm nomad approvals` e `pnpm nomad approve <id>` em outro terminal enquanto o script espera.

## Rodar
Três processos, um terminal para cada:
```bash
pnpm web       # interface em http://localhost:3000
pnpm worker    # executa tarefas, agendamentos e validação (precisa ficar ligado)
pnpm mcp       # servidor MCP em http://localhost:8787/mcp
```

## Estrutura
| Caminho | Componente |
|---|---|
| `packages/core` | NOMAD CORE: cérebro (GPT via Codex), planejamento, validação |
| `packages/orchestrator` | ENGINE e SCHEDULER: tarefas, leases, retries, aprovações, roteamento |
| `apps/mcp-server` | NOMAD MCP: 40 ferramentas, OAuth 2.1, tokens por agente |
| `packages/memory` | MEMORY: camadas, busca textual, versões |
| `packages/connectors` | CONNECTORS: Claude Code, Codex, ponte Crosswalk |
| `apps/worker` | WORKER: processo persistente |
| `packages/security` | SECURITY: identidade, escopos, aprovações, orçamento, auditoria |
| `apps/web` | INTERFACE NOMAD OS (PWA); imagens e arquivos de texto |
| `apps/desktop` | agente local para macOS (futuro) |

Não existe `packages/ui`: há uma única interface, então os componentes ficam em `apps/web`.

## Documentação
[Arquitetura](docs/ARQUITETURA.md) · [Ferramentas MCP](docs/FERRAMENTAS-MCP.md) · [Conectar agentes](docs/CONEXOES.md) · [Deploy](docs/DEPLOY.md) · [Segurança](docs/SEGURANCA.md) · [Integrações](docs/INTEGRACOES.md) · [Custos](docs/CUSTOS.md) · [Status e pendências](docs/STATUS.md)

## Desenvolvimento
```bash
pnpm typecheck
TEST_DATABASE_URL=postgres://.../nomad_test pnpm test   # apaga o banco _test
pnpm --filter @nomad/web build
```

## Licença

O código próprio da NOMAD está disponível sob a [licença MIT](LICENSE). Os componentes de terceiros seguem suas respectivas licenças. Consulte os [avisos de terceiros](THIRD_PARTY_NOTICES.md). Para apontar o app iOS para sua instância, configure `NOMADURL` em `apps/ios/Info.plist`.
