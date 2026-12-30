# NOMAD Cloud Computer

Computadores virtuais do NOMAD, independentes do Mac do dono (atualizado em 22/12/2026).

## Como funciona
- **Um computador compartilhado.** Quem coordena (o GPT pelo MCP, ou um pedido direto do dono no NOMAD) usa a sessão que já está ligada; só cria outra com `new: true`. Por isso a tela que o dono vê é a mesma que o agente controla.
- **Pedido direto, sem esperar o GPT:** "abre o YouTube no computador na nuvem", "pesquisa X no computador na nuvem", "desliga o computador na nuvem" (`cloudOrder`, `packages/shared/src/computer.ts`). Frases mais longas vão para o GPT.
- **Vídeos do YouTube:** o YouTube pede login a quem vem de servidor ("not a bot") e o computador na nuvem não tem som. Ele só procura; o vídeo toca no player oficial do YouTube, no painel do NOMAD, no aparelho do dono (escolhe o primeiro que o YouTube deixa incorporar).
- **Trabalho autônomo** (`packages/core/src/cloud-pilot.ts`): um pedido com objetivo ("pesquisa X no computador na nuvem e me fala o mais barato", ou "clica no primeiro vídeo" com ele ligado) roda em ciclo: lê a página, decide um lote de ações, faz, confere, até terminar. O cérebro é o GPT pela conta do dono no Codex do Mac (sem API paga); por isso o Mac precisa estar ligado. Limites: 18 passos ou 7 min. Para em login, senha, captcha, controle assumido ou botão Parar; pagar, enviar, publicar e apagar esperam o sim.
- **Ferramentas do MCP** (escopo `brain:coordinate`): `cloud_computer_list`, `_create`, `_navigate`, `_execute` (até 10 ações numa chamada), `_click`, `_type`, `_screenshot`, `_status`, `_stream`, `_stop`. A resposta traz o endereço lido do Chrome, o título e os elementos clicáveis.
- **Agente dentro do computador** (`apps/web/public/oracle/nomad-node.mjs`): recebe o lote assinado (HMAC, 60 s), age e confere. Clica pelo nome só quando o elemento está mesmo debaixo do cursor; recusa digitar em campo de senha. Depois de editá-lo: `node scripts/gen-node-agent.mjs` (um teste acusa se esquecer).
- **Tela ao vivo** num painel ao lado da conversa (em cima dela no iPhone), sempre inteira: abre sozinha (a menos que o dono a tenha fechado), direto do computador para o navegador dele. Nenhum quadro passa pelo servidor nem pelo banco. Aba escondida = sem vídeo.
- **Assumir o controle** trava o agente no servidor e no próprio computador até devolver.
- **Aprovação:** clicar em algo que paga, envia, publica ou apaga, e comandos que publicam fora (git push, deploy, ssh, POST…), pedem o sim do dono, preso às mesmas ações e usado uma vez.

## Provedores, nesta ordem
1. **Oracle Always Free** — VM permanente do dono, se ele a ligar (Ajustes → Computador na nuvem). `apps/web/public/oracle/setup.sh` e `doctor.sh`. O guarda de custo zero só aceita a forma A1.Flex dentro do limite grátis. Ainda **não** testado em uma VM real.
2. **Vercel Sandbox + screen-relay** — plano Hobby: 5 h de CPU ativa e 20 GB por mês, sessão de até 45 min. O NOMAD para em 80% (sessão sem número da Vercel conta o tempo inteiro ligada). Na primeira vez a imagem se prepara sozinha (cerca de 2 min) e o pedido é feito em seguida.
3. **E2B** — só se houver chave.

Nunca contrata plano pago e nunca usa o Mac no lugar.

## Verificação
- Nesta máquina, tudo real menos "criar sandbox": `scripts/cloud-computer-local.ts` (MCP, agente, Chrome) e `scripts/e2e-cloud-computer.ts` (a tela do NOMAD, computador e tamanho de iPhone).
- Na Vercel de verdade, antes de publicar: `bash scripts/atualizar.sh` (motor, teste e publicação). O teste guarda a imagem que a produção usa e grava `../computer-check.log`.

## Publicar e voltar atrás
- Ordem (feita por `scripts/publicar.sh`): migração `0022_computer_sessions` (só cria uma tabela), MCP, interface.
- Desligar só este recurso: Ajustes → Computador na nuvem → desligar.
- Voltar a versão anterior: Vercel → cada projeto (nomad-web e nomad-mcp) → Deployments → a anterior → Promote. A tabela nova pode ficar: a versão antiga não a usa.
- Depois de publicar ferramentas novas, atualize o conector do NOMAD no ChatGPT, que guarda a lista antiga.
