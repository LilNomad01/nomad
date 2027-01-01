# Custos

Nenhuma API de modelo é usada e nenhuma chave de modelo é lida. O GPT roda pelo `codex exec` logado na sua conta ChatGPT; o Claude Code, na sua assinatura Claude. Logins por chave de API são recusados.

Isso **gasta os limites das assinaturas**. Cada pedido delegado usa pelo menos duas chamadas do GPT (planejar e validar) mais a execução do agente. Freio: `NOMAD_DAILY_RUNS` (padrão 80 por dia).

Infraestrutura: Neon e Vercel nos planos gratuitos. O Neon gratuito dá 100 CU-hora por projeto/mês (cerca de 400 h de 0,25 CU) e dorme após 5 min sem consulta. Por isso, depois de 10 min sem trabalho o motor só consulta a fila a cada 12 min, e a página encerra atualizações após cerca de 1 min de inatividade (até 30 s adicionais pelo timer), se não houver trabalho em andamento. Consequência: um pedido feito pelo celular com o motor em descanso pode esperar até 12 min; abrir o app no Mac acorda na hora. Estimativa pelo intervalo, não medida no Neon. O plano Hobby da Vercel é para uso não comercial.

Os reenvios de eventos continuam imediatos ao publicar. As verificações oportunistas de entregas já enfileiradas compartilham um intervalo de 30 s por instância; o cron de recuperação mantém sua execução. A consulta de pedidos abandonados agrega as entregas por identificador exato uma só vez, sem varredura repetida por pedido. A opção **Manter pronto** do Mac continua disponível, mas sua consulta direta a cada 20 s mantém o banco ativo; desligue essa opção se não precisar de controle remoto fora da sessão. Para publicar alterações no servidor MCP, execute `pnpm build:cloud` antes de fazer o deploy; o build local não publica.
