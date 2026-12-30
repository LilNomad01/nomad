# App para macOS

`main.swift` é o app nativo: janela WebKit da interface, ícone `⬡` na barra de menus, atalho global ⌥⌘N, menus de editar (copiar e colar) e anexos.
`scripts/install-mac.sh` compila no seu Mac com as ferramentas de linha de comando da Apple (grátis). Sem elas, ou se a compilação falhar, o instalador cria um atalho que abre a interface no navegador.
`icon-1024.png` é o ícone.

No telefone não há app de loja: a interface é instalável ("Adicionar à Tela de Início"). Um app iOS nativo exigiria Xcode e, para não expirar a cada 7 dias, a conta paga de desenvolvedor da Apple.

## Controle do Mac (NOMAD Desktop)

`desktop.swift` e `executor.mjs` dão ao GPT controle físico do Mac (apps, janelas, volume, atalhos “NOMAD …”, projetos, interface e tela com aprovação), pelo Peekaboo.
Instale ou atualize com `bash scripts/desktop-mac.sh`; parear em Ajustes → Mac; parar com ⌥⌘. ou pelo menu ⬡. Detalhes e segurança: `docs/DESKTOP-SPATIAL.md`.

Áudio e escuta contínua continuam fora: nada de microfone ligado o tempo todo.
