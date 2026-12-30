# Conectar cada agente

Troque `https://SEU-HOST` pela sua URL real (veja [DEPLOY.md](DEPLOY.md)). Claude Code e Codex **na mesma máquina** podem usar `http://localhost:8787`.

A identidade vem sempre do token ou da escolha que você faz na tela de consentimento OAuth, nunca do nome que o cliente informa. Revogar: `pnpm nomad revoke <agente>`. Escopos extras (por padrão agentes não criam tarefas): `pnpm nomad grant claude-code tasks:create` e depois emita token novo.

## Claude Code
Como executor (o worker chama o CLI): basta estar instalado e logado (`claude auth status`). Seus conectores não são usados nem alterados (`--restricted --strict-mcp-config`).

Como cliente do MCP (adiciona só o `nomad`, preserva os demais):
```bash
cp ~/.claude.json ~/.claude.json.backup
TOKEN=$(pnpm -s nomad token claude-code 90)
claude mcp add --transport http nomad http://localhost:8787/mcp --header "Authorization: Bearer $TOKEN" -s user
claude mcp list
```

## Codex
Como executor: `codex login status`. O NOMAD roda com `--ignore-user-config`, sem ler seu `config.toml`.

Como cliente do MCP (faz backup, valida o TOML antes e depois, aborta se alguma chave existente mudaria):
```bash
pnpm nomad codex-config http://localhost:8787/mcp
export NOMAD_CODEX_TOKEN=$(pnpm -s nomad token codex 90)
codex mcp list
```
O `export` vale só para aquele terminal. Para persistir, guarde o token no Keychain ou no seu gerenciador de segredos.

## Claude (app) e Claude Duet
Em claude.ai, adicione um conector personalizado com a URL `https://SEU-HOST/mcp`. Na tela do NOMAD, escolha a identidade (`claude-app` ou `claude-duet`) e entre com seu e-mail e senha.
Depois peça numa conversa: "dê heartbeat no nomad, pegue a próxima tarefa e entregue o resultado".

Limitação do Duet: não há API ou webhook documentado para acioná-lo de fora, e não está confirmado que execuções agendadas alcancem conectores personalizados. Conectar o MCP **não** permite iniciar uma execução. Teste manualmente antes de contar com isso.

## Meta Muse
Peça ao Muse (ou use as configurações) para criar um conector personalizado apontando para `https://SEU-HOST/mcp`, com OAuth, escolhendo a identidade `meta-muse`. Esse tipo de conector não é revisado pela Meta: dê só os escopos necessários. [Guia de terceiros](https://parallel.ai/articles/meta-muse-custom-integrations).

## OpenAI Dots (N.O.M.A.D.)
Não mude nada no dot além de adicionar o conector, para preservar a identidade. No ChatGPT: Plugins → "+" → "Add custom MCP server" → `https://SEU-HOST/mcp`, OAuth, identidade `openai-dots` ([documentação](https://developers.openai.com/plugins/deploy/connect-chatgpt)).
**Não confirmado:** que o dot (e não só o ChatGPT) use MCP personalizado; fontes de terceiros divergem e o plano pode limitar a leitura. A chave da OpenAI API não dá acesso ao seu dot.

## Crosswalk (opcional)
Seus agentes no Crosswalk continuam como estão. Para o worker entregar tarefas por lá:
```
CROSSWALK_API_KEY=...            # crosswalk.to/keys
NOMAD_CROSSWALK_AGENTS=meta-muse=Muse,openai-dots=dots
```
Só objetivo e entrega esperada saem do NOMAD (contexto e memória ficam). Implementado, **não testado contra o serviço real**.

## Qualquer cliente: conferir com o MCP Inspector
```bash
TOKEN=$(pnpm -s nomad token claude-app 1)
npx @modelcontextprotocol/inspector --cli http://localhost:8787/mcp --transport http --header "Authorization: Bearer $TOKEN" --method tools/list
pnpm nomad revoke claude-app
```
Atenção: uma requisição autenticada marca aquele agente como "Comunicação validada", mesmo vinda do Inspector. O user-agent fica registrado na evidência.
