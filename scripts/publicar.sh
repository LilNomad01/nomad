#!/usr/bin/env bash
# Publica a versão atual na nuvem, sem perguntas: banco, MCP e interface. Log em ../publicar.log
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
LOG="$ROOT/../publicar.log"
exec > >(tee "$LOG") 2>&1
PNPM="npx -y pnpm@10.28.0"
VERCEL="npx -y vercel@latest"
envget() { [ -f "$ROOT/.env" ] && grep -E "^$1=" "$ROOT/.env" | tail -1 | cut -d= -f2- | sed -e "s/^['\"]//" -e "s/['\"]$//" || true; }
die() { printf '\nERRO: %s\n' "$*"; exit 1; }
echo "== Início $(date)"
rm -f packages/core/src/openai.ts packages/core/src/pricing.ts apps/web/app/panels.tsx apps/web/app/api/voice/stt/route.ts apps/web/app/api/voice/tts/route.ts apps/web/app/views/network.tsx
$VERCEL whoami >/dev/null 2>&1 || die "Vercel não está logado neste Mac. Rode o instalador uma vez."
echo "== Dependências e banco"
$PNPM install --frozen-lockfile
$PNPM -s db:migrate
echo "== MCP"
$PNPM -s build:cloud
# o MCP toca o sinal de "acordar" do motor quando cria trabalho para o Mac
WEBURL="$(envget NOMAD_WEB_URL)"
(cd deploy/nomad-mcp && { [ -z "$WEBURL" ] || printf '%s' "$WEBURL" | $VERCEL env add NOMAD_WEB_URL production --force --yes >/dev/null; } && $VERCEL deploy --prod --yes >/dev/null)
PUBLIC="$(envget NOMAD_PUBLIC_URL)"
[ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$PUBLIC/mcp" -H 'authorization: Bearer nmd_agt_falso')" = 401 ] || die "MCP não respondeu como esperado."
echo "== Interface"
push() { printf '%s' "$2" | $VERCEL env add "$1" production --force --sensitive --yes >/dev/null; echo "  variável $1 enviada"; }
# segredo do cron diário da nuvem (gerado uma vez, fica só no .env e na Vercel)
if [ -z "$(envget CRON_SECRET)" ]; then printf '\nCRON_SECRET=%s\n' "$(openssl rand -hex 24)" >> .env; fi
for k in ELEVENLABS_API_KEY ELEVENLABS_VOICE_ID OBSIDIAN_REPO GITHUB_TOKEN CRON_SECRET; do [ -n "$(envget $k)" ] && push "$k" "$(envget $k)"; done
$VERCEL deploy --prod --yes >/dev/null
WEB="$(envget NOMAD_WEB_URL)"
[ "$(curl -s -o /dev/null -w '%{http_code}' "$WEB")" = 200 ] || die "Interface não respondeu 200 em $WEB."
# ícone do app NOMAD no Mac (se instalado): refeito do logo atual a cada publicação
APP="$HOME/Applications/NOMAD.app"
if [ -d "$APP/Contents/Resources" ] && [ -f apps/desktop/icon-1024.png ]; then (
  set -e
  SET="$(mktemp -d)/nomad.iconset"; mkdir -p "$SET"
  for S in 16 32 128 256 512; do
    sips -z $S $S apps/desktop/icon-1024.png --out "$SET/icon_${S}x${S}.png" >/dev/null
    sips -z $((S*2)) $((S*2)) apps/desktop/icon-1024.png --out "$SET/icon_${S}x${S}@2x.png" >/dev/null
  done
  iconutil -c icns "$SET" -o "$APP/Contents/Resources/nomad.icns"
  touch "$APP"
  echo "== Ícone do app atualizado (aparece ao reabrir o NOMAD)"
) || echo "  (não consegui atualizar o ícone do app; o resto foi publicado)"
fi
# o Mac não é mais necessário: o motor local só é atualizado se já estiver instalado (opcional)
if launchctl print "gui/$(id -u)/com.nomad.worker" >/dev/null 2>&1; then echo "== Motor opcional do Mac atualizado"; launchctl kickstart -k "gui/$(id -u)/com.nomad.worker" >/dev/null 2>&1 || true; fi
echo "PUBLICADO. $WEB"
