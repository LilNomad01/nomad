# NOMAD Desktop e NOMAD Spatial

O GPT continua sendo o cérebro, na nuvem. Desktop e Spatial são extensões: o Desktop executa ações físicas no Mac,
o Spatial mostra e manipula modelos 3D. Nenhum dos dois usa API de modelo, serviço pago ou o projeto FRIDAY.

## Auditoria de repositórios e licenças (15/12/2026)

| Projeto | Licença | Uso no NOMAD |
| --- | --- | --- |
| Peekaboo (openclaw/Peekaboo, npm @steipete/peekaboo 4.9.12) | MIT | Motor do Desktop: janelas, interface, captura. Só os comandos; o agente dele (que pede provedor de modelo) não é usado. |
| macos-mcp-server | Apache-2.0 | Só ideias (volume, monitores, foco). Nenhum código copiado. |
| open-computer-use | MIT | Redundante com o Peekaboo: não usado. |
| macos-automator-mcp | MIT, arquivado em 13/09/2026 | Excluído (sem manutenção). |
| step-viewer, exploded_viewer | sem licença | Só referência; nenhum código usado. |
| gesture-cad-viewer | página não lida | Tratado como referência. |
| three 0.187.0 | MIT | Motor do Spatial. |
| @react-three/fiber, drei | MIT | Avaliados; o three puro bastou. |
| occt-import-js 0.0.23 | LGPL-2.1 | Leitor de STEP, carregado sem modificação do jsDelivr só quando um STEP é aberto. |
| @mediapipe/tasks-vision 1.4.0 | Apache-2.0 | Gestos com as mãos, carregado só quando você liga os gestos. |
| glTF-Sample-Assets ChronographWatch | CC-BY 4.0 | Modelo de exemplo, com crédito na tela. |

## Desktop

Caminho de um comando:

1. O GPT chama `desktop_action` no MCP do NOMAD.
2. O servidor confere a categoria e a política. Interface e tela pedem a sua aprovação.
3. Grava o comando, que vale 2 minutos.
4. A página do NOMAD dentro do app do Mac busca os comandos. Ela só faz isso enquanto você usa o NOMAD; assim o banco dorme no resto do tempo.
5. A página passa o comando ao app nativo.
6. O executor (`desktop-executor.mjs`) confere a assinatura HMAC feita com o segredo deste Mac. O segredo fica no Keychain e, no servidor, numa cópia selada.
7. O executor confere a validade e se o comando já rodou, e executa com Peekaboo ou com as ferramentas do macOS (`open`, `osascript`, `shortcuts`). Nada passa por shell.
8. A resposta, assinada pelo Mac, volta ao servidor, e o GPT recebe o resultado real em cerca de 0,7 s.

**Segurança**
- **Sem exposição:** nenhuma porta aberta e nenhum terminal.
- **Comandos:** só ações de uma lista fixa.
- **Teclas:** só as liberadas; atalhos de tela e de saída ficam de fora.
- **Atalhos do app Atalhos:** só os que começam com “NOMAD”.
- **Projetos:** só pastas dentro de `NOMAD_WORKSPACES`; FRIDAY, 03M e links para fora são bloqueados.
- **Tela:** o ícone ⬡ fica vermelho enquanto a tela é lida.
- **Parar:** menu ⬡, ⌥⌘. ou Ajustes → Mac. Para tudo na hora e cancela o que estava esperando.
- **Auditoria:** cada ação fica registrada (`desktop.queue`, `desktop.result`, `desktop.stop`).

**Categorias**

| Categoria | Padrão | Aprovação |
| --- | --- | --- |
| apps, janelas, sistema, projetos | ligadas | não |
| interface (clicar, digitar, teclas, menus) | desligada | a cada vez, ou liberada por até 30 min |
| ver a tela (captura e elementos) | desligada | a cada vez, ou liberada por até 10 min |

**Instalação no Mac**

Rode `bash scripts/desktop-mac.sh`. Ele faz o seguinte:
- recompila o app com o controle do Mac;
- instala o executor;
- pergunta antes de instalar o Peekaboo;
- mostra como dar as permissões de Acessibilidade e Gravação de Tela ao NOMAD.

Depois, no NOMAD: Ajustes → Mac → Parear este Mac (você confirma numa janela do próprio Mac).

**Limites conhecidos**
- **Disponibilidade:** o Mac só recebe comandos enquanto o NOMAD está em uso nele. Com a janela escondida, ligue “Manter pronto”, que consulta a cada 20 s e mantém o Neon acordado.
- **Atraso:** um pedido pelo WhatsApp com o NOMAD fechado no Mac volta como “Mac não conectado”, sem fila escondida.
- **Peekaboo:** exige macOS 15 ou mais novo. Sem ele, abrir apps, volume, atalhos e projetos continuam funcionando.
- **Permissões:** como o app é assinado só no seu Mac, o macOS pode pedir as permissões de novo depois de cada recompilação.

## Spatial (Laboratório 3D)

- **Formatos:** GLB, GLTF, OBJ, STL e STEP.
- **Peças:** os nomes e as medidas vêm do arquivo. Um STL sem divisão aparece como uma peça só, e o NOMAD não inventa componentes internos.
- **Vista explodida:**
  - seleção de 0 a 200 ms;
  - separação de 200 a 1400 ms, com cubic-bezier(0.22, 1, 0.36, 1);
  - rótulos em cascata de 1000 a 1600 ms.

  A animação pode ser interrompida e revertida.
- **Comandos:**
  - pela caixa ou pela voz (“explode”, “isola o Bezel Frame”, “mede o modelo”);
  - pelo GPT, com `spatial_state` e `spatial_command`.
- **Gestos:** opcionais, com MediaPipe. A câmera só liga depois que o reconhecedor carregou, aparece o aviso “câmera ligada”, e desligar solta a câmera na hora.

## Spatial Director: a apresentação dirigida pelo GPT

Não precisa de gesto, arquivo nem clique. O GPT dirige tudo pelo MCP:
- `spatial_present` envia a cena e o roteiro;
- `spatial_direct` pausa, vai para uma etapa, troca o roteiro, acrescenta etapas ou encerra;
- `spatial_state` diz em que etapa e em que peça a apresentação está.

**Fluxo:**
1. O dono mostra o objeto na câmera durante a ligação.
2. O GPT reconhece o objeto (vendo a foto), pesquisa e monta a cena, na ordem de prioridade:
   1. modelo CAD exato;
   2. modelo compatível;
   3. representação ilustrativa feita a partir de medidas oficiais, com fatos sempre com fonte.
3. A mesa 3D abre dentro da própria ligação.

**Linguagem da cena:**
- É declarativa e validada: só formas, materiais e ações de uma lista fechada. Nenhum código da cena é executado.
- Uma peça que não existe na cena, uma fonte inexistente, um link sem https ou um modelo sem licença são recusados.

**Sincronia com a voz:**
- Cada efeito acontece na palavra da fala a que está ligado (`at_text`), lida da posição real da voz da ElevenLabs (timestamps por caractere, mesmo crédito da voz normal).
- Sem ElevenLabs, a posição vem da voz do aparelho (evento de cada palavra). Sem nenhuma voz, aparecem só as legendas.
- Não existe um timer independente.

**Mac e iPhone:**
- O aparelho da ligação narra. Os outros seguem a etapa, sem voz, com legenda e enquadramento próprio (safe areas no celular).
- Se outro aparelho assumir a narração, o primeiro fica quieto e passa a seguir.

**Durante a apresentação:**
- "pausa", "continua", "mostra de novo", "volta", "próximo" e "pode remontar" são feitos na hora pela tela, sem passar pelo GPT.
- O resto vai ao GPT junto com a etapa e a peça na tela.

**Temporário:**
- A apresentação fica numa linha do banco só enquanto dura e é apagada ao terminar (no máximo após 6 h, pela manutenção).
- O modelo fica só na memória do aparelho e nunca é salvo.
- Ao fechar, o aparelho libera a voz, os downloads e a GPU (`dispose`). A memória permanente e a conversa não são tocadas.

**Limites:**
- **Modelo do DualSense:** não achei um CAD gratuito e carregável dos componentes internos. A demonstração de teste (Laboratório 3D → Apresentação: DualSense) é ilustrativa, e a tela diz isso.
- **Links de modelos:** um link precisa permitir o carregamento direto pelo navegador (CORS); quando não permite, a tela avisa e usa a representação ilustrativa.
- **Voz da ElevenLabs:** o plano gratuito tem 10 mil caracteres por mês, e uma apresentação de 9 etapas gasta cerca de 900.

## Biblioteca de engenharia (5 modelos próprios)

São reconstruções de engenharia feitas aqui em CAD (CadQuery), com peças internas separadas e medidas documentadas com fonte. Não são o CAD do fabricante, e a tela diz isso.

| Modelo | Base documentada | Peças |
|---|---|---|
| Motor V8 (GM Vortec 5300 LM7) | diâmetro 96, curso 92, biela 154,89, ordem 1-8-7-2-6-5-4-3 | 43 |
| Turbo (Garrett GT2860R) | rodas 47/60 e 54/47 mm, rolamento de esferas | 12 |
| Turbofan (CFM56-7B) | fan de 61 pol. com 24 pás, 1+3+9 / 1+4 estágios | 14 |
| Câmbio (TREMEC T-5) | relações 3,35 / 1,99 / 1,33 / 1,00 / 0,68 / R 3,15 | 15 |
| Relógio (ETA 6497-1) | Ø 36,6 mm, 17 rubis, 18.000 A/h | 16 |

- Os dentes das engrenagens são calculados a partir das relações (o fabricante não publica).
- Os mecanismos são cinemáticos e aparecem com o selo "simulação cinemática ilustrativa".
- Licenças:
  - CAD e arquivos próprios.
  - three.js, glTF-Transform e meshoptimizer usam MIT.
  - CadQuery usa Apache-2.0.
  - OCCT usa LGPL e só é usado na geração dos arquivos.
- Nenhum modelo de terceiros foi baixado ou comprado.

## Sistema de engenharia interativo (o GPT mexe na cena)

A mesa 3D virou uma ferramenta: o GPT lê a árvore de peças e muda a cena pelo MCP. Cada mudança volta com o que a tela confirmou que mostra.

**Abrir para inspeção:**
- Chame `spatial_present` com `scene.mode: "interactive"`.
- Sem roteiro, a mesa fica aberta até `spatial_direct end`.
- O modo de apresentação continua igual.

**Ferramentas:**
- `spatial_scene`:
  - `summary`: o estado, o que a tela confirmou e o histórico.
  - `components`: a árvore, com id, nomes PT/EN, sinônimos, função, material e tamanho.
  - `component`: uma peça, com os fatos e a fonte.
  - `find`: acha a peça pelo que o dono disse e avisa quando há ambiguidade, por exemplo "o cabeçote" → esquerdo ou direito.
- `spatial_edit`: operações numa chamada, que contam como um passo do histórico. Uma frase do dono vira uma chamada só, por exemplo "todas transparentes menos a placa".
  - Visibilidade: `isolate`, `show`, `hide`.
  - Opacidade: `opacity` de 0 a 100% para uma peça, várias, um subconjunto, tudo, ou tudo exceto algumas peças.
  - Explosão:
    - `explode` do objeto inteiro ou de um subconjunto, com intensidade de 0 a 2;
    - direções do projeto, radial ou axial em X, Y ou Z;
    - `assemble`, total ou parcial.
  - Posição: `translate` em mm e `rotate` em graus.
  - Visualização: `wireframe`, `highlight`, `focus` e `select`.
  - Corte: `clip` com plano em X, Y ou Z.
  - Mecanismo: `mechanism` (marcha incluída).
  - Restauração: `reset_parts`.
- `spatial_history`: `undo`, `redo` e `reset`. O histórico guarda até 40 passos.
- `spatial_measure`:
  - `size`, `distance` (entre centros e folga entre as caixas) e `angle`;
  - mede no aparelho que tem a geometria;
  - dá a medida em mm só quando as unidades são conhecidas. Numa reconstrução, é a medida do modelo.

**Estado na nuvem:**
- O estado fica na linha da apresentação: peças, opacidade, transformações, explosão, corte, seleção, câmera e mecanismo.
- Mac e iPhone aplicam o mesmo estado. Só o aparelho que narra confirma.
- Um aparelho que abre depois recebe o estado atual.
- Os materiais originais ficam guardados em cada peça e são restaurados ao voltar.

**No meio da explicação ("espera, deixa essa peça transparente"):**
1. `spatial_direct pause`.
2. `spatial_edit` na peça atual (`current_part`).
3. `resume`.

Só a propriedade pedida muda: cada edição marca as peças que tocou. A transparência e o mecanismo da apresentação continuam.

**Tempos:**

| Mudança | Duração | Curva |
|---|---|---|
| Opacidade | 240 ms | (0,4, 0, 0,2, 1) |
| Isolar ou esconder | 280 ms | (0,4, 0, 0,2, 1) |
| Explosão e remontagem | 600–1200 ms, conforme o número de peças | curva de explosão |
| Enquadramento | 520 ms | (0,65, 0, 0,35, 1) |

Cada transição parte do ponto em que a cena está e pode ser interrompida por um novo comando. Peças muito transparentes, ou cortadas inteiras, escondem o nome.

**Arquivos que não são da biblioteca:** a árvore é a do próprio arquivo (os grupos com nome acima das peças) e é enviada pelo aparelho que abriu. Nada é inventado.

### Simulação: Rapier avaliado e não adotado

Os modelos não têm massas, inércias, atritos, folgas nem curvas de torque publicadas. Uma simulação física com o Rapier daria números com precisão falsa, e a especificação proíbe confundir animação com simulação validada.

O que existe é cinemática exata das relações: engrenagens pelas relações e dentes, biela-manivela pela geometria, came e seguidor, escape e balanço. Tudo aparece com o selo "ilustrativa".

O Rapier faz sentido quando um arquivo trouxer juntas e massas reais, por exemplo um URDF de braço robótico com inércias.

### Validação real (navegador com WebGL, servidor local, GPT emulado pelo MCP real)

Comandos usados no teste:

```
npx tsx scripts/e2e-spatial-interactive.ts
npx vitest run tests/spatial-view.test.ts
```

O teste confirma na tela do Mac, peça por peça, e compara com o iPhone. Todos passaram, e o iPhone ficou igual ao Mac em todos:

1. isolar o virabrequim;
2. opacidade de uma peça a 30%;
3. opacidade de todo o conjunto a 50%;
4. transparência seletiva (tudo a 15% menos o conjunto rotativo);
5. explosão parcial (cabeçotes e trem de válvulas, 13 peças);
6. esconder várias peças;
7. corte em X;
8. desfazer;
9. refazer;
10. duas peças a 30% com wireframe;
11. corte em Y;
12. girar e mover;
13. reset;
14. comando no meio da apresentação, que mudou só a peça pedida e manteve a carcaça transparente e a etapa.

**Medidas:**
- pistão 1 ↔ virabrequim: 277,12 mm;
- bloco: 492,5 × 345,8 × 429,7 mm;
- ângulo entre os bancos: 91,8° (V de 90°; a medida é entre os centros dos cabeçotes).

## Laboratório 3D: estabilidade e conversa mãos livres (16/12/2026)

### Por que aparecia "This page couldn't load"

Essa é a tela de erro geral do Next.js. Ela aparece quando uma exceção escapa de qualquer componente da página. Reproduzi duas causas reais no navegador. As duas davam exatamente essa tela.

**1. Versão nova publicada com o app aberto.**
- O laboratório e a apresentação 3D eram baixados só na hora de abrir.
- Depois de uma publicação, os arquivos de código antigos deixam de existir no servidor.
- Abrir o laboratório, ou uma apresentação no meio de uma ligação, buscava um arquivo que dava 404, e a página inteira caía.
- Como você publica com frequência e deixa o NOMAD aberto, esta é a causa mais provável do erro intermitente.

**2. O navegador recusa um contexto WebGL novo.**
- O motor 3D não tratava a falha ao criar o contexto, e isso derrubava a página.
- No Safari isso acontece com várias cenas 3D abertas ou com a GPU ocupada.

**O que ajudava a chegar nesses casos:**
- O motor não devolvia o contexto WebGL ao fechar (o Safari só libera depois, na coleta de lixo).
- O motor deixava um `ResizeObserver` ligado.
- Os gestos abriam uma segunda captura da câmera, mesmo com a câmera da ligação já aberta.
- Um modelo com centenas de peças desenhava centenas de nomes a cada quadro.

### Correções

**Código 3D carregado antes:**
- O código 3D (laboratório, apresentação e gestos) é baixado em segundo plano assim que o app fica ocioso.
- Laboratório e apresentação usam o mesmo carregador desse download.
- Uma publicação nova não tira mais o código de uma tela aberta: no teste, o laboratório abriu com o servidor recusando todos os arquivos de código.

**Falhas presas ao lugar da cena:**
- O laboratório e a apresentação têm um isolamento de falhas próprio. Uma falha fica no lugar da cena, tenta de novo uma vez sozinha, e a conversa e a ligação seguem.
- Se o código realmente não existe mais no servidor, o aviso diz isso e oferece recarregar, sem recarregar sozinho.

**WebGL recusado:** aviso no lugar da cena, nova tentativa automática e botão "Tentar de novo".

**Contexto perdido:**
- Se a GPU devolve o contexto, a mesma cena continua, e a luz de estúdio é refeita.
- Se a GPU não devolve em 3 s, a cena é reconstruída com o mesmo modelo, que fica em memória, e o mesmo estado: peças, explosão, opacidades, seleção, câmera e mecanismo. A apresentação volta na mesma etapa.

**Liberação de recursos:**
- Ao fechar, o motor devolve o contexto WebGL na hora (`forceContextLoss`) e desliga observadores e eventos.
- Na troca de modelo, a GPU guarda só o modelo aberto (conferido trocando 8 vezes seguidas).

**Nomes na tela:** com mais de 24 peças, só as 24 maiores recebem nome ao explodir. As outras ganham nome quando são selecionadas.

**Uma câmera só:** a ligação e os gestos usam a mesma captura, que só fecha quando o último a solta.

**Gestos sem travar o resto:** uma detecção lenta pula quadros, em vez de segurar a voz e o 3D. Se a GPU recusar o detector, os gestos param com aviso, sem derrubar nada.

### Conversa mãos livres no laboratório

Usa o mesmo sistema da ligação: o mesmo cérebro, a mesma voz da ElevenLabs e o mesmo controle de turnos.

**Como funciona:**
1. Um clique no botão de microfone do laboratório inicia a conversa.
2. Depois disso, o NOMAD ouve, percebe o fim da fala, executa, responde e volta a ouvir sozinho.

**Na tela:** só um indicador discreto (Ouvindo, Processando, Falando, Silenciado) e os botões Silenciar e Encerrar.

**Comandos simples a tela faz na hora, sem esperar o GPT:**
- isolar peças, inclusive "o mecanismo interno" ou "as pontes";
- opacidade com número ("a carcaça com 15%");
- "explode um pouco mais" e "junta um pouco";
- "remonta tudo";
- ligar o mecanismo, esconder, mostrar e selecionar.

O nome "NOMAD" e interjeições como "espera" no começo da frase são ignorados.

**O resto vai ao GPT com a cena real:**
- modelo, peças, peça selecionada, última peça citada;
- explosão, opacidades, peças ocultas, carcaça;
- câmera e mecanismo.

O GPT age com `spatial_command`, que agora aceita várias peças, opacidade de tudo menos algumas peças, carcaça, explosão relativa, "remontar tudo" e mecanismo. Cada resultado volta com a linha "Tela:", que diz o que a tela realmente mostra depois do comando.

**Interrupção:** enquanto o NOMAD fala, o microfone com cancelamento de eco percebe a sua voz. A fala dele para e o reconhecimento abre para o seu pedido.

**Eco e repetição:**
- O que o próprio NOMAD acabou de dizer, captado de volta pelo microfone durante a janela de continuação (20 s, como no OpenUltron), não vira pedido.
- A mesma frase entregue duas vezes seguidas pelo reconhecedor só roda uma vez.

**Silenciar e encerrar:**
- Silenciar fecha o microfone, e nada o reabre até você reativar, nem uma resposta que chegue depois.
- Encerrar fecha a conversa e todos os microfones, inclusive o detector de interrupção, que antes podia ficar aberto.
- Sair do laboratório encerra a conversa que foi iniciada nele.

**Reconhecimento interrompido pelo navegador:** quando o app volta ao primeiro plano, o reconhecimento reabre sozinho se a conversa ainda estiver ativa e não silenciada.

### Testes

**Automatizados** (Chromium com WebGL por software, servidor local; não são aparelhos reais):

| Teste | Comando | O que provoca | Resultado |
|---|---|---|---|
| Falhas do visualizador | `scripts/e2e-lab-faults.ts` | versão nova publicada, WebGL recusado, contexto perdido e devolvido, contexto perdido e não devolvido | todas passaram |
| Mãos livres | `scripts/e2e-lab-handsfree.ts` | a sessão de voz inteira (detalhes abaixo) | todos passaram |
| Abrir e fechar | `scripts/e2e-lab-stability.ts` | 10 a 20 aberturas e fechamentos seguidos | sem erro |
| Regressão | `scripts/e2e-spatial-interactive.ts` | apresentação e comandos no meio dela | todos passaram |
| Unitários | `tests/lab-voice.test.ts` | frases e câmera compartilhada | passaram |

**O que o teste de mãos livres cobriu:**
- 14 comandos de voz seguidos, sem nenhum clique depois de iniciar;
- gestos girando o relógio o tempo todo junto com a voz;
- explicação da peça selecionada, falada;
- interrupção no meio da fala: a voz parou em cerca de 1 s e a âncora ficou isolada;
- eco da própria voz e frase repetida ignorados;
- silenciar, reativar, encerrar, e câmera e microfone fechados;
- modelo de teste com 336 peças (gerado por `tools/cad/test-assembly.mjs`; é só um arquivo de teste);
- troca seguida de 8 modelos;
- memória JS de 11,7 MB no começo e 16,8 MB no fim, com o laboratório fechado e nenhum canvas restante.

**O que o teste de mãos livres emula:**
- o reconhecimento de fala (um falso que "ouve" as frases do roteiro);
- o microfone (um sinal controlado);
- a voz da ElevenLabs (MP3 mudo com a duração da fala);
- o GPT (regras fixas sobre o MCP real);
- o detector de mãos do MediaPipe. O pacote vem do jsDelivr, bloqueado aqui; a câmera falsa e o caminho câmera → gesto → cena são os do app.

**Em aparelhos reais:**
- O MacBook e o iPhone ainda não foram testados com esta versão. Os itens acima precisam ser repetidos neles depois de publicar.
- Não havia WebKit (Safari) disponível neste ambiente.
- Os limites do Safari e do iOS foram tratados pelo código: reconhecimento não contínuo reaberto a cada turno, nenhum segundo microfone no iPhone, e respeito às permissões. Ainda não foram medidos.

## OpenUltron / OpenJarvis: o que entrou, o que ficou de fora (etapa 1, 18/12/2026)

Os dois repositórios foram lidos no código. OpenUltron está no commit 997ff41 e OpenJarvis no 89d48f9. Os dois usam a licença Apache-2.0, e o OpenUltron deriva do OpenJarvis. A atribuição está em `THIRD_PARTY_NOTICES.md`; a licença e o NOTICE originais estão em `third_party/openultron/`.

**Auditoria do NOMAD primeiro.** Já existiam, e foram estendidos em vez de duplicados:
- conversa contínua (`console.tsx` com `voice.ts`);
- interrupção, eco e silenciar;
- núcleo com estados reais (`core.tsx` e `agent-state.ts`);
- executor do Mac com pareamento, assinatura, categorias, aprovação e parada de emergência (`executor.mjs` e `desktop.ts`);
- laboratório com voz, câmera e gestos.

**O que veio do OpenUltron:**
- **Palavra de ativação "NOMAD":**
  - veio de `_WAKE_PREFIX`/`_WAKE_ANY` e da janela de continuação do `ultron_desktop.py`;
  - durante uma troca real com o NOMAD (resposta, comando, interrupção) não precisa do nome;
  - depois de 20 s de pausa, só frases com "NOMAD" contam;
  - "NOMAD" sozinho responde com um som e espera a ordem;
  - liga e desliga em Ajustes; no laboratório o estado aparece como "Em espera".
- **Eco da própria voz:** a regra `is_echo` (70% das palavras iguais ao que o NOMAD acabou de dizer) soma-se à de antes.
- **Interrupção sem o nome:** falar por cima do NOMAD não exige "NOMAD", como no `ultron_desktop.py`.
- **Núcleo "Concluído":** vem de `resolveOrbState` e `DONE_MS` do `orbStates.ts`.
  - Aparece por 1,8 s depois de um evento real: uma resposta que chegou ou um comando que mudou a tela.
  - "Pensando" passou a se chamar "Interpretando".
  - Os estados agora são: repouso, ouvindo, interpretando, executando, delegando, falando, concluído, aguardando decisão e erro.

**Ordens simples sem esperar o GPT** (`desktop-intent.ts`): "abra o Spotify", "coloque uma música", "próxima/pausa a música", "abra meu projeto X", "mostre minha agenda", "abra o Laboratório 3D".
- Vão pela fila de sempre do Mac (`/api/desktop/action`), com as mesmas categorias, pausa, pareamento e aprovação.
- A voz nunca aprova nada.
- Recusas são faladas, por exemplo "O Mac não está conectado agora…".
- "Analise minha tela" vai ao GPT: a captura pede aprovação a cada vez.

**Música:** ação nova `media` no executor, para Spotify ou o app Música.
- Usa um script fixo do osascript.
- O player e o verbo vêm de listas curtas; nada mais chega ao osascript.
- Na primeira vez o macOS pede para o app NOMAD controlar o Spotify.

**Laboratório, frases de apontar:**
- "isole essa peça", "deixe o restante transparente", "exploda esse objeto" e "remonte o objeto" funcionam na hora;
- "essa peça" é a selecionada, ou a última citada; sem nenhuma, a frase vai ao GPT;
- "explique como esse motor funciona" vai ao GPT com a cena real.

**Reconhecedor:** o mesmo resultado final entregue duas vezes no mesmo turno (acontece no Chrome do Android) não dobra mais a frase.

**O que não entrou, e por quê:**
- **Voz do Ultron (`ultron_voice.py`):** é Edge TTS com efeito metálico. A ElevenLabs continua sendo a voz oficial.
- **Neural Orb WebGL2 (`neuralOrb.ts`):**
  - são cerca de 100 mil grãos em buffers float, com visual vermelho próprio do Ultron;
  - pesaria em memória e bateria (iPhone) e trocaria a identidade do NOMAD;
  - entrou só a máquina de estados.
- **Motores de LLM, Ollama, servidores e canais do OpenJarvis/OpenUltron:** a regra é sem APIs de LLM e com o GPT no centro.
- **Reconhecimento da voz do dono (`voice_id.py`), pendente:**
  - usa o modelo WeSpeaker ResNet34 (26 MB, licença CC BY 4.0) baixado do HuggingFace, que está bloqueado neste ambiente, então não dá para testá-lo aqui;
  - no navegador exigiria uma segunda captura do microfone em paralelo ao reconhecimento de fala, o que no iPhone derruba o reconhecimento;
  - fica para a etapa 2, só no Mac e como filtro: nunca libera comando protegido, e se a verificação falhar o comando protegido não é liberado.

## Controle do Mac corrigido (19/12)

- **Peekaboo "não instalado" com ele instalado**: o app aberto pelo Dock não recebe o PATH do Terminal. Agora o app lê
  o PATH do shell de login ao abrir e passa ao executor (`NOMAD_PATH`, `NOMAD_PEEKABOO`); o executor também procura em
  `~/.homebrew`, `~/.nomad-tools`, `~/.local/bin`, npm global. O estado é relido ao voltar para a janela (não só a cada 10 min).
- **Instalador no app**: Ajustes → Mac → "Instalar Peekaboo" (confirmação nativa; Homebrew, ou npm em `~/.nomad-tools`).
  Abrir apps, volume, música e projetos não dependem do Peekaboo.
- **Permissões lidas pelo próprio app** (como o Freefall): `AXIsProcessTrusted`, `CGPreflightScreenCaptureAccess`,
  Automação do Spotify sem perguntar; botões que só abrem o pedido do macOS. Nenhuma proteção é desligada.
- **Painel**: quatro estados separados, cada um da sua fonte — Mac conectado (sinal do app), Executor instalado (versão
  informada pelo executor), Permissões concedidas (lidas pelo app), Execução validada (último comando físico que o Mac
  confirmou: `app_open` confere `application "X" is running`, `volume_set` lê o volume de volta).
- **Voz e texto pelo mesmo caminho**: a mesma gramática (`packages/shared/src/desktop-intent.ts`) no app e no `/api/chat`
  do servidor: "abre a calculadora", "abre o safari", "abre o spotify", "volume em 30", "aumenta o volume", "para tudo".
- **Interromper**: "para tudo" / "cancela a operação", `desktop_stop` (GPT), Esc duas vezes no Mac, ou menu ⬡ →
  Interromper. Cancela a fila e mata só a ação em andamento indicada; o controle continua ligado ("Parar agora" pausa).
- **Conector do ChatGPT**: o servidor expõe `desktop_action`, `desktop_status` e `desktop_stop` para quem tem
  `brain:coordinate` (teste em `tests/desktop.test.ts`). O ChatGPT guarda a lista de ferramentas de quando o conector
  foi criado: depois de publicar, atualize o conector (Configurações → Apps/Conectores → NOMAD → Atualizar).

## NOMAD Pilot (19/12): operar dentro dos apps

- **Ciclo** (`apps/desktop/desktop-pilot.mjs`): ler a janela pelo Peekaboo (`see --tree --no-screenshot`, só a
  árvore de acessibilidade, rápido e sem Gravação de tela) → achar o alvo (id, identificador, `papel:rótulo` ou nome)
  → trava de segurança → agir (click/type/set-value/press/scroll/menu) → ler de novo → conferir a mudança e o
  `expect` → próximo passo, ou parar dizendo o motivo. Falhou: tenta uma vez de outro jeito (primeiro plano) e para.
  Janela minimizada: traz de volta uma vez. Até 12 passos por chamada, 80 por sessão, 120 s por chamada.
- **Cérebro**: o GPT decide os passos (`desktop_pilot` no MCP) e lê a observação devolvida (janela, foco, elementos
  com id/papel/nome/valor, texto da tela); nenhum modelo roda no Mac. Pedidos simples ("calcula 10 vezes 5") são
  feitos na hora pela gramática local, sem esperar o GPT.
- **Autorização por sessão**: a primeira chamada de um app pede UMA aprovação (app, objetivo, 15 min); dentro dela os
  passos não pedem de novo. Enviar, publicar, apagar, pagar (pelas palavras dos passos no servidor e pelo elemento real
  no Mac: Enter em caixa de chat, Cmd+Enter, botões Enviar/Excluir/Pagar) pedem o sim do dono a cada vez, assinado
  pelo servidor. Senhas e Terminal: nunca. A mesma lista pela terceira vez seguida é recusada. Painel: Ajustes → Mac →
  Sessões do NOMAD Pilot → Encerrar; "Parar agora" encerra todas.
- **Cursor do N.O.M.A.D.** (`apps/desktop/cursor.swift`): janela transparente que deixa passar os cliques, anel ciano
  com "N.O.M.A.D. · clicando em …", movimento suave até o elemento, destaque do alvo; só eventos reais do executor
  (`@@NOMAD` no stderr, sem o texto digitado); some ocioso; Esc duas vezes ou menu ⬡ param e escondem. Modo `guide`:
  só mostra onde clicar, sem agir; `visible`: foco e mouse de verdade; `background` (padrão).
