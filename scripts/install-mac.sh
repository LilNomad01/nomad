#!/usr/bin/env bash
# Instala o NOMAD OS: MCP e interface na nuvem; motor e app no Mac.
# Pode rodar de novo para atualizar. Desfazer no Mac: bash scripts/uninstall-mac.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
PNPM="npx -y pnpm@10.28.0"
VERCEL="npx -y vercel@latest"
LABEL="com.nomad.worker"
say() { printf '\n== %s\n' "$*"; }
die() { printf '\nERRO: %s\n' "$*" >&2; exit 1; }
envget() { [ -f "$ROOT/.env" ] && grep -E "^$1=" "$ROOT/.env" | tail -1 | cut -d= -f2- | sed -e "s/^['\"]//" -e "s/['\"]$//" || true; }
envset() { touch "$ROOT/.env"; grep -vE "^$1=" "$ROOT/.env" > "$ROOT/.env.tmp" || true; printf "%s='%s'\n" "$1" "$2" >> "$ROOT/.env.tmp"; mv "$ROOT/.env.tmp" "$ROOT/.env"; chmod 600 "$ROOT/.env"; }
xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

[ "$(uname)" = "Darwin" ] || die "Este instalador é para macOS."
case "$ROOT/" in "$HOME/Downloads/"*|"$HOME/Documents/"*|"$HOME/Desktop/"*) die "Mova a pasta para fora de Downloads, Documentos e Mesa (o macOS bloqueia serviços em segundo plano ali)." ;; esac
command -v node >/dev/null || die "Instale o Node 22 ou mais novo (nodejs.org)."
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' || die "Seu Node é $(node -v). Precisa ser 22 ou mais novo."

# arquivos do NOMAD de versões anteriores que deixaram de existir (quebrariam a compilação)
rm -f packages/core/src/openai.ts packages/core/src/pricing.ts apps/web/app/panels.tsx apps/web/app/api/voice/stt/route.ts apps/web/app/api/voice/tts/route.ts apps/web/app/views/network.tsx

# Nenhuma chave de API de modelo é usada: o GPT roda pelo Codex logado na sua conta ChatGPT.
TOOLS="$HOME/.nomad-tools"   # programas instalados aqui não pedem senha de administrador
export PATH="$PATH:$TOOLS/bin"
ask() { printf '%s [S/n] ' "$1"; read -r R || R=n; case "$R" in n|N|nao|não) return 1 ;; *) return 0 ;; esac; }
# $1 comando, $2 pacote npm, $3 variável do .env, $4... comando que confere o login
program() {
  local NAME="$1" PKG="$2" VAR="$3" BIN
  BIN="$(command -v "$NAME" || true)"
  if [ -z "$BIN" ]; then
    ask "O programa $NAME não está instalado. Instalar agora ($PKG, do npm oficial)?" || return 0
    npm install -g --prefix "$TOOLS" "$PKG" || { echo "  Não instalou. O NOMAD segue sem o $NAME."; return 0; }
    BIN="$TOOLS/bin/$NAME"
  fi
  envset "$VAR" "$BIN"
}

say "Programas que trabalham com as suas assinaturas"
program codex @openai/codex NOMAD_CODEX_BIN
program claude @anthropic-ai/claude-code NOMAD_CLAUDE_BIN
CODEX="$(envget NOMAD_CODEX_BIN)"; CLAUDE="$(envget NOMAD_CLAUDE_BIN)"
if [ -n "$CODEX" ]; then
  if "$CODEX" login status >/dev/null 2>&1; then echo "  Codex: logado (é ele que roda o GPT)"
  elif ask "Entrar no Codex com a sua conta ChatGPT agora? (abre o navegador)"; then "$CODEX" login || echo "  Login não concluído; depois rode: $CODEX login"; fi
fi
if [ -n "$CLAUDE" ]; then
  if "$CLAUDE" auth status >/dev/null 2>&1; then echo "  Claude Code: logado"
  elif ask "Entrar no Claude Code com a sua assinatura Claude agora? (abre o navegador)"; then "$CLAUDE" auth login || echo "  Login não concluído; depois rode: $CLAUDE auth login"; fi
fi

if [ -z "$(envget NOMAD_WORKSPACES)" ]; then
  say "Pasta em que o Claude Code e o Codex podem trabalhar (só código, sem senhas)"
  printf 'Aperte Enter para usar %s : ' "$HOME/NOMAD-projetos"; read -r DIR || DIR=""
  DIR="${DIR:-$HOME/NOMAD-projetos}"; DIR="${DIR/#\~/$HOME}"
  case "$DIR/" in "$HOME/"|"//"|"$HOME/Downloads/"*|"$HOME/Documents/"*|"$HOME/Desktop/"*) die "Escolha uma pasta específica, fora de Downloads, Documentos e Mesa." ;; esac
  mkdir -p "$DIR"
  envset NOMAD_WORKSPACES "projetos=$DIR"
fi
TZ_NAME="$(readlink /etc/localtime | sed 's#.*zoneinfo/##')"
envset NOMAD_TIMEZONE "${TZ_NAME:-America/Sao_Paulo}"

case "$(envget NOMAD_PUBLIC_URL)" in
  https://*)
    PUBLIC="$(envget NOMAD_PUBLIC_URL)"
    say "Atualizando o banco e o MCP em $PUBLIC"
    $PNPM install --frozen-lockfile
    $PNPM -s db:migrate
    $PNPM -s build:cloud
    (cd "$ROOT/deploy/nomad-mcp"
      $VERCEL whoami >/dev/null 2>&1 || $VERCEL login
      [ -f .vercel/project.json ] || $VERCEL link --yes --project nomad-mcp
      $VERCEL deploy --prod --yes >/dev/null)
    [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$PUBLIC/mcp" -H 'authorization: Bearer nmd_agt_falso')" = 401 ] || die "O MCP em $PUBLIC não respondeu como esperado. Veja: npx vercel logs $PUBLIC" ;;
  *) bash "$ROOT/scripts/deploy-cloud.sh" ;;
esac

say "Interface na nuvem (projeto: nomad-web)"
$VERCEL whoami >/dev/null 2>&1 || $VERCEL login
if [ ! -f "$ROOT/.vercel/project.json" ]; then
  $VERCEL project create nomad-web || die "Não criei o projeto nomad-web. Se já existe um com esse nome na sua conta, apague-o ou renomeie antes (não vou sobrescrever)."
  $VERCEL link --yes --project nomad-web
fi
$VERCEL project update nomad-web --framework nextjs --root-directory apps/web
push() { printf '%s' "$2" | $VERCEL env add "$1" production --force --sensitive --yes >/dev/null; echo "  variável $1 enviada"; }
push DATABASE_URL "$(envget DATABASE_URL)"
push NOMAD_PUBLIC_URL "$(envget NOMAD_PUBLIC_URL)"
push NOMAD_TIMEZONE "$(envget NOMAD_TIMEZONE)"
# optional services: asked once here (typed in this Terminal, never in a chat), kept in .env and sent to the server
ask_secret() { # name, question
  [ -n "$(envget "$1")" ] && return 0
  [ -t 0 ] || return 0
  printf '%s\n  (cole e aperte Enter; nada aparece na tela. Enter vazio pula)\n> ' "$2"
  read -rs v; echo
  [ -n "$v" ] && envset "$1" "$v"
  return 0
}
ask_secret ELEVENLABS_API_KEY "Chave da ElevenLabs para a voz do NOMAD (elevenlabs.io > Developers > API Keys)."
[ -n "$(envget ELEVENLABS_VOICE_ID)" ] || envset ELEVENLABS_VOICE_ID "DYpTnojhyMHD94FH6bmF"
ask_secret OBSIDIAN_REPO "Repositório do seu cofre no formato conta/repositorio."
ask_secret GITHUB_TOKEN "Token do GitHub só para o cofre do Obsidian (github.com/settings/personal-access-tokens > Fine-grained > repositório obsidian-cofre > Contents: Read and write)."
for k in ELEVENLABS_API_KEY ELEVENLABS_VOICE_ID OBSIDIAN_REPO GITHUB_TOKEN; do [ -n "$(envget $k)" ] && push "$k" "$(envget $k)"; done
DEPLOY="$($VERCEL deploy --prod --yes)"
WEB="$($VERCEL inspect "$DEPLOY" --json | node -e '
  let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{
    const j=JSON.parse(s.slice(s.indexOf("{")));
    const all=[...(j.aliases||[]),...(j.alias||[])].map(a=>String(a).replace(/^https:\/\//,"")).sort((a,b)=>a.length-b.length);
    if(all[0]) console.log("https://"+all[0]); })')"
[ -n "$WEB" ] || die "Não achei o endereço da interface. Veja no painel da Vercel (projeto nomad-web)."
envset NOMAD_WEB_URL "$WEB"
[ "$(curl -s -o /dev/null -w '%{http_code}' "$WEB")" = 200 ] || die "A interface em $WEB não respondeu 200. Veja: npx vercel logs $WEB"

say "Motor em segundo plano (liga junto com o Mac)"
bash "$ROOT/scripts/motor.sh"

say "App NOMAD em ~/Applications"
APP="$HOME/Applications/NOMAD.app"
if [ -e "$APP" ] && ! grep -q "com.nomad.app" "$APP/Contents/Info.plist" 2>/dev/null; then die "Já existe outro app em $APP. Não vou sobrescrever."; fi
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cat > "$APP/Contents/Info.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>NOMAD</string>
  <key>CFBundleIdentifier</key><string>com.nomad.app</string>
  <key>CFBundleExecutable</key><string>NOMAD</string>
  <key>CFBundleIconFile</key><string>nomad</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>Para você falar com o NOMAD. O microfone só liga quando você toca no botão de voz.</string>
  <key>NSSpeechRecognitionUsageDescription</key><string>Para transformar sua fala em texto.</string>
  <key>NSCameraUsageDescription</key><string>Para reconhecer seu rosto e destravar o NOMAD. A imagem não sai do seu Mac.</string>
  <key>NOMADURL</key><string>$(xml "$WEB")</string>
</dict></plist>
PL
SET="$(mktemp -d)/nomad.iconset"; mkdir -p "$SET"
for S in 16 32 128 256 512; do
  sips -z $S $S apps/desktop/icon-1024.png --out "$SET/icon_${S}x${S}.png" >/dev/null
  sips -z $((S*2)) $((S*2)) apps/desktop/icon-1024.png --out "$SET/icon_${S}x${S}@2x.png" >/dev/null
done
iconutil -c icns "$SET" -o "$APP/Contents/Resources/nomad.icns"

# App nativo: compilado aqui no seu Mac, com as ferramentas gratuitas da Apple.
if ! xcode-select -p >/dev/null 2>&1; then
  if ask "O app nativo precisa das ferramentas de linha de comando da Apple (grátis). Instalar agora?"; then
    xcode-select --install || true
    printf 'Quando a janela da Apple terminar de instalar, aperte Enter aqui: '; read -r _ || true
  fi
fi
pkill -f "$APP/Contents/MacOS/NOMAD" 2>/dev/null || true
NATIVE=0
if xcode-select -p >/dev/null 2>&1; then
  echo "  compilando o app (leva um minuto)..."
  BUILD="$(mktemp -d)"
  if xcrun swiftc -swift-version 5 -O apps/desktop/main.swift apps/desktop/desktop.swift apps/desktop/cursor.swift -o "$BUILD/NOMAD" 2>"$HOME/Library/Logs/nomad-app-build.log"; then
    mv "$BUILD/NOMAD" "$APP/Contents/MacOS/NOMAD"; NATIVE=1
    cp apps/desktop/executor.mjs "$APP/Contents/Resources/desktop-executor.mjs"; cp apps/desktop/desktop-pilot.mjs "$APP/Contents/Resources/desktop-pilot.mjs"; defaults write com.nomad.app nodePath "$(command -v node)"
    echo "  app nativo pronto (atalho ⌥⌘N)"
  else
    echo "  A compilação falhou. Detalhes em ~/Library/Logs/nomad-app-build.log"
  fi
fi
if [ "$NATIVE" = 0 ]; then
  echo "  Por enquanto o NOMAD abre pelo navegador. Rode o instalador de novo para tentar o app nativo."
  cat > "$APP/Contents/MacOS/NOMAD" <<SH
#!/bin/bash
launchctl kickstart "gui/\$(id -u)/$LABEL" >/dev/null 2>&1 || true
if [ -d "/Applications/Google Chrome.app" ]; then open -na "Google Chrome" --args "--app=$WEB"; else open "$WEB"; fi
SH
fi
chmod +x "$APP/Contents/MacOS/NOMAD"
codesign --force --sign - "$APP" >/dev/null 2>&1 || true
touch "$APP"

say "Conferindo os programas"
$PNPM -s nomad doctor || true

printf '\nPRONTO.\n  App:      %s\n  Telefone: abra %s e use "Adicionar à Tela de Início"\n  MCP:      %s/mcp\n' "$APP" "$WEB" "$(envget NOMAD_PUBLIC_URL)"
open "$APP"
