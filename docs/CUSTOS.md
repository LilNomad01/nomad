# Custos

Nenhuma API de modelo é usada e nenhuma chave de modelo é lida. O GPT roda pelo `codex exec` logado na sua conta ChatGPT; o Claude Code, na sua assinatura Claude. Logins por chave de API são recusados.

Isso **gasta os limites das assinaturas**. Cada pedido delegado usa pelo menos duas chamadas do GPT (planejar e validar) mais a execução do agente. Freio: `NOMAD_DAILY_RUNS` (padrão 80 por dia).

Infraestrutura: Neon e Vercel nos planos gratuitos. O Neon gratuito dá 100 CU-hora por projeto/mês (cerca de 400 h de 0,25 CU) e dorme após 5 min sem consulta. Por isso, depois de 10 min sem trabalho o motor só consulta a fila a cada 12 min, e a página para de pedir atualizações após 5 min sem uso. Consequência: um pedido feito pelo celular com o motor em descanso pode esperar até 12 min; abrir o app no Mac acorda na hora. Estimativa pelo intervalo, não medida no Neon. O plano Hobby da Vercel é para uso não comercial.
