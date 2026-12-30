# Deploy

O MCP já está publicado. A interface é publicada pelo instalador.

| Peça | Onde | Observação |
|---|---|---|
| Banco | Neon | pgvector é ativado por `pnpm db:migrate` |
| Worker | seu Mac (ou servidor sempre ligado) | precisa do login de Claude Code/Codex e das pastas |
| MCP | Vercel (abaixo) ou o Mac atrás de HTTPS | |
| Web | local, ou Vercel | a web não executa nada; só lê e grava no banco |

## Tudo de uma vez no Mac (recomendado)
```bash
bash scripts/install-mac.sh
```
Instala (se você aceitar) o Codex e o Claude Code em `~/.nomad-tools`, abre o login de cada um, escolhe a pasta autorizada, atualiza banco e MCP, publica a interface (`nomad-web`), liga o motor como LaunchAgent (`com.nomad.worker`) e compila o app nativo em `~/Applications/NOMAD.app` (precisa das ferramentas de linha de comando da Apple, grátis; sem elas vira um atalho para o navegador). No telefone: "Adicionar à Tela de Início". Rodar de novo atualiza. Remover do Mac: `bash scripts/uninstall-mac.sh`. **Ainda não rodou num Mac real.**

## MCP na nuvem (Vercel + Neon)
```bash
bash scripts/deploy-cloud.sh
```
Pede a connection string do Neon (projeto novo), seu e-mail e senha, faz o login na Vercel se preciso, publica o projeto `nomad-mcp` e confere o endereço. Rodar de novo atualiza.

- O MCP responde pedido a pedido, sem estado em memória que precise durar, por isso cabe numa função. **O worker não vai para a nuvem:** continua no Mac (`pnpm worker`), usando o mesmo banco. Com o Mac desligado, os agentes puxados seguem lendo e entregando tarefas, mas Claude Code, Codex, agendamentos e o cérebro param.
- Rate limit fica por instância; o bloqueio de login (10 erros em 15 min) é no banco.
- O plano Hobby da Vercel é para uso pessoal e não comercial; confira os termos.

## Opção A — tudo no Mac (sem nuvem)
```bash
pnpm db:migrate
pnpm --filter @nomad/web build && pnpm --filter @nomad/web start
pnpm worker
pnpm mcp
```
HTTPS público só para o MCP, com [Tailscale Funnel](https://tailscale.com/docs/reference/tailscale-cli/funnel):
```bash
tailscale funnel --bg 8787
tailscale funnel status          # mostra a URL https://....ts.net
```
Coloque no `.env` `NOMAD_PUBLIC_URL=https://....ts.net` e `NOMAD_TRUST_PROXY=1`, e reinicie o MCP.
Interface no celular, **privada** (só seus aparelhos): `tailscale serve --bg --https=8443 3000`.
Nunca use `funnel` na porta da interface.

Alternativa: Cloudflare Tunnel com um domínio seu. Túneis com URL aleatória não servem, porque o OAuth depende de URL estável.

`next start` usa cookie `Secure`. Em `http://localhost`, o Safari pode recusar o login: use Chrome, `pnpm web` ou a URL HTTPS.

Com o Mac dormindo, nada executa e agendamentos disparam ao acordar.

## Opção B — web na Vercel
Projeto novo, Root Directory `apps/web`, variáveis `DATABASE_URL`, `NOMAD_PUBLIC_URL`, `NOMAD_TIMEZONE`. É o que o instalador faz.

## Operação
- Manter o motor vivo: o instalador usa `launchd`. Log em `~/Library/Logs/nomad-worker.log`.
- Atualizar: `pnpm install && pnpm db:migrate`, reiniciar os processos.
- Backup: `pnpm copia` guarda o banco inteiro em `~/nomad-cloud/copias` (as 4 cópias mais novas). O arquivo tem suas conversas e memórias sem criptografia própria: não compartilhe.

### Plano B: o Neon bloqueou o banco (erro `53000`, "exceeded the quota")
O plano gratuito dá 5 GB de tráfego por projeto e por mês, e zera no dia 1º (UTC). Bloqueado, nem a cópia funciona: ela precisa existir antes.
1. **Mais rápido, sem perder nada:** mudar o Neon para o plano Launch pela Vercel (pago por uso).
2. **Outro banco:** crie um Postgres 17 ou mais novo, vazio e com pgvector. Rode `DESTINO_URL='postgres://…' pnpm restaurar`, troque `DATABASE_URL` no `.env`, no projeto `nomad-web` e no `nomad-mcp` da Vercel, publique e rode `bash scripts/motor.sh`. O que entrou depois da última cópia fica só no Neon.
- Publicar o site com o banco fora do ar: `npx vercel deploy --prod --build-env NOMAD_SKIP_MIGRATE=1`, só se não houver migração nova.
- Rede instável: o motor não cai mais com `ECONNRESET`/`ETIMEDOUT`; espera de 1 s a 1 min e volta sozinho. O log diz só a causa (sem SQL, valores ou endereço do banco). Se `bash scripts/motor.sh status` avisar de Node temporário (fnm), rode `bash scripts/motor.sh` uma vez.
