# Status (10/12/2026)

## Testado
Testes automatizados contra Postgres real, mais um teste no navegador do caminho todo (pedido no app, fila, cérebro, delegação, execução num subprocesso, validação, resposta na tela). **GPT, Codex e Claude Code são simulados nos testes.**

Comprovado na sua conta: MCP publicado, banco Neon, conector do Claude, e o Claude Duet gravando sozinho numa execução agendada (10/12, 01:03).

## Ainda não testado de verdade
- GPT real pelo Codex, e Codex e Claude Code executando no seu Mac. O ambiente de desenvolvimento não alcança a OpenAI.
- O instalador num Mac real e a publicação da interface na Vercel.
- ChatGPT ou Dots como coordenador.
- Meta Muse.

## Limitações reais
- ChatGPT, Dots, Claude (app), Duet e Muse **não podem ser acionados de fora**. Só agem quando você os usa ou numa rotina agendada dentro deles.
- Com o Mac desligado ou dormindo, pedidos ficam na fila.
- A resposta do GPT chega inteira, não palavra por palavra.
- Voz: leitura pela voz do aparelho. Para falar, o ditado do macOS. Sem tela, PDF ou vídeo. Entrada por reconhecimento facial testada só com câmera simulada; falta testar com rosto real.
- App do Mac nativo em Swift (`apps/desktop/main.swift`): compilado pelo instalador; **nunca compilado num Mac real**. No telefone é PWA, sem app de loja.
- Busca na memória é por palavras.

## Atualização 11/12
- Cérebro com reserva: GPT (Codex) continua principal; quando bate limite de uso ou falha, o mesmo pedido vai para o Claude Code logado na sua assinatura (sem ferramentas, sem MCP, sem chave de API). A resposta avisa quem respondeu e o GPT fica pausado até o horário que ele informou. Codex roda com esforço baixo e tempo limite de 2 min.
- Identidades: o conector do claude.ai (app Claude e Duet usam o mesmo, com a mesma credencial) só pode ser autorizado como "Claude (app e Duet)". Antes, ele tinha sido autorizado como claude-code; por isso o Duet aparecia como claude-code. A memória "Duet rodou sozinho" existe no banco (10/12 01:03), gravada pela credencial claude-code via conector claude.ai: não prova qual app a gravou.
- Meta Muse e Claude Duet não têm credencial própria (zero tokens no banco): não aparecem como conectados porque não estão.
- Interface nova: Command Center com núcleo WebGL, painel lateral recolhível e redimensionável, modo imersivo (⌘.), barra lateral (⌘\), ⌘1-9, Neural Map (Knowledge/Agents/Live, canvas + d3-force, dados reais de /api/graph), feed de atividade com filtros, painel da operação dentro da conversa.
- Reconhecimento facial: só calcula a descrição do rosto nos quadros que precisam, modelos pré-carregados na tela de entrada e com cache de 7 dias.
