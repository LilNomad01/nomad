#!/usr/bin/env bash
# NOMAD Desktop no Mac: atualiza o app NOMAD com o controle do Mac, instala o Peekaboo (se você quiser) e mostra as
# permissões do macOS. Nada fica exposto na internet: o app só executa o que o servidor do NOMAD assinou.
#   bash scripts/desktop-mac.sh           instala ou atualiza
#   bash scripts/desktop-mac.sh parar     para o controle do Mac na hora (igual a ⌥⌘. ou ao menu ⬡)
#   bash scripts/desktop-mac.sh status    mostra o que está instalado e as permissões
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
APP="$HOME/Applications/NOMAD.app"
DOMAIN="com.nomad.app"
say() { printf '\n== %s\n' "$*"; }
die() { printf '\nERRO: %s\n' "$*" >&2; exit 1; }
ask() { printf '%s [S/n] ' "$1"; read -r R || R=n; case "$R" in n|N|nao|não) return 1 ;; *) return 0 ;; esac; }
envget() { [ -f "$ROOT/.env" ] && grep -E "^$1=" "$ROOT/.env" | tail -1 | cut -d= -f2- | sed -e "s/^['\"]//" -e "s/['\"]$//" || true; }
peekaboo_bin() { for P in "$(command -v peekaboo 2>/dev/null || true)" /opt/homebrew/bin/peekaboo /usr/local/bin/peekaboo "$HOME/.homebrew/bin/peekaboo" "$HOME/.nomad-tools/bin/peekaboo" "$HOME/.local/bin/peekaboo"; do [ -n "$P" ] && [ -x "$P" ] && { echo "$P"; return 0; }; done; return 1; }

[ "$(uname)" = "Darwin" ] || die "Este script é para macOS."

case "${1:-}" in
  parar)
    defaults write "$DOMAIN" desktopPaused -bool true
    pkill -f "desktop-executor.mjs" 2>/dev/null || true
    echo "Controle do Mac parado. Para retomar: menu ⬡ → Retomar controle do Mac (ou Ajustes → Mac no NOMAD)."
    exit 0 ;;
  status)
    echo "App: $([ -d "$APP" ] && echo "$APP" || echo "não instalado")"
    echo "Executor: $([ -f "$APP/Contents/Resources/desktop-executor.mjs" ] && echo instalado || echo "não instalado")"
    echo "Parado: $(defaults read "$DOMAIN" desktopPaused 2>/dev/null || echo 0)"
    if PB="$(peekaboo_bin)"; then echo "Peekaboo: $PB ($("$PB" --version 2>/dev/null | head -1))"; "$PB" permissions status 2>/dev/null || true
    else echo "Peekaboo: não instalado"; fi
    exit 0 ;;
  "") ;;
  *) die "Use: bash scripts/desktop-mac.sh [parar|status]" ;;
esac

[ -d "$APP/Contents/MacOS" ] || die "O app NOMAD não está em $APP. Rode antes: bash scripts/install-mac.sh"
NODE="$(command -v node || true)"
[ -n "$NODE" ] || die "Instale o Node 22 ou mais novo (nodejs.org)."
"$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' || die "Seu Node é $("$NODE" -v). Precisa ser 22 ou mais novo."
MAJOR="$(sw_vers -productVersion | cut -d. -f1)"

say "App NOMAD com o controle do Mac"
xcode-select -p >/dev/null 2>&1 || die "Faltam as ferramentas de linha de comando da Apple (grátis): rode xcode-select --install e depois este script de novo."
BUILD="$(mktemp -d)"
LOG="$HOME/Library/Logs/nomad-app-build.log"
echo "  compilando (leva um minuto)..."
if xcrun swiftc -swift-version 5 -O apps/desktop/main.swift apps/desktop/desktop.swift apps/desktop/cursor.swift -o "$BUILD/NOMAD" 2>"$LOG"; then
  pkill -f "$APP/Contents/MacOS/NOMAD" 2>/dev/null || true
  mv "$BUILD/NOMAD" "$APP/Contents/MacOS/NOMAD"
else
  echo "  A compilação falhou; o app anterior continua igual. Detalhes: $LOG"
  tail -20 "$LOG" || true
  exit 1
fi
cp apps/desktop/executor.mjs "$APP/Contents/Resources/desktop-executor.mjs"
cp apps/desktop/desktop-pilot.mjs "$APP/Contents/Resources/desktop-pilot.mjs"
codesign --force --sign - "$APP" >/dev/null 2>&1 || true
# o caminho verdadeiro, não o atalho temporário do fnm (fnm_multishells some ao fechar o Terminal)
REAL="$("$NODE" -p 'require("fs").realpathSync(process.execPath)' 2>/dev/null || echo "$NODE")"
case "$REAL" in */Cellar/node*) [ -x "${REAL%%/Cellar/*}/bin/node" ] && REAL="${REAL%%/Cellar/*}/bin/node" ;; esac
defaults write "$DOMAIN" nodePath "$REAL"

# pastas de projetos que o NOMAD pode abrir: as mesmas do NOMAD_WORKSPACES (nome=pasta, separadas por vírgula)
ROOTS=()
IFS=',' read -ra SPACES <<< "$(envget NOMAD_WORKSPACES)"
for S in ${SPACES[@]+"${SPACES[@]}"}; do P="${S#*=}"; P="${P/#\~/$HOME}"; [ -d "$P" ] && ROOTS+=("$P"); done
[ ${#ROOTS[@]} -gt 0 ] || ROOTS=("$HOME/NOMAD-projetos")
defaults write "$DOMAIN" projectRoots -array "${ROOTS[@]}"
echo "  pronto. Projetos liberados: ${ROOTS[*]}"

say "Peekaboo (janelas, interface e captura de tela)"
if PB="$(peekaboo_bin)"; then
  echo "  já instalado: $PB"
elif [ "$MAJOR" -lt 15 ]; then
  echo "  O Peekaboo pede macOS 15 ou mais novo (este é $(sw_vers -productVersion)). Sem ele: abrir apps, volume, atalhos e projetos funcionam; janelas, interface e tela não."
elif ask "Instalar o Peekaboo agora (MIT, gratuito)?"; then
  if command -v brew >/dev/null; then brew install openclaw/tap/peekaboo || echo "  Não instalou pelo Homebrew."
  else npm install -g --prefix "$HOME/.nomad-tools" @steipete/peekaboo || echo "  Não instalou pelo npm."; fi
  PB="$(peekaboo_bin || true)"; [ -n "$PB" ] && echo "  instalado: $PB" || true
fi

say "Permissões do macOS (só você pode dar)"
cat <<TXT
  Daqui em diante o próprio app confere e pede: NOMAD → Ajustes → Mac mostra Mac conectado, executor, permissões e
  execução validada, com os botões "Pedir Acessibilidade", "Instalar Peekaboo" e "Testar: abrir a Calculadora".
  O Peekaboo roda dentro do app NOMAD, então as permissões são do NOMAD (não do Terminal):
  1. Ajustes do Sistema → Privacidade e Segurança → Acessibilidade → ative “NOMAD” (clicar, digitar, janelas).
  2. Ajustes do Sistema → Privacidade e Segurança → Gravação de Tela e Áudio → ative “NOMAD” (ler a tela).
  Sem a 2, o NOMAD nunca vê a sua tela. Depois de recompilar o app, o macOS pode pedir de novo (o app é assinado só neste Mac).
TXT
if ask "Abrir a tela de Acessibilidade agora?"; then open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility" || true; fi

open "$APP"
say "Pronto"
echo "  No NOMAD: Ajustes → Mac → Parear este Mac (você confirma numa janela do próprio Mac)."
echo "  Parar tudo na hora: menu ⬡ → Parar controle do Mac, ⌥⌘. em qualquer app, ou: bash scripts/desktop-mac.sh parar"
