#!/usr/bin/env bash
# Versão de teste (preview): NADA vai para produção. Usa uma cópia do banco (branch "preview-eventos" no Neon),
# publica a interface num endereço de teste do Vercel e liga um motor de teste neste Mac, com o GPT de verdade
# (Codex logado na sua conta ChatGPT), ligado só à cópia. Ctrl+C desliga o motor de teste. Log em ../preview.log
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
exec > >(tee "$ROOT/../preview.log") 2>&1
PNPM="npx -y pnpm@10.28.0"
VERCEL="npx -y vercel@latest"
envget() { [ -f "$2" ] && grep -E "^$1=" "$2" | tail -1 | cut -d= -f2- | sed -e "s/^['\"]//" -e "s/['\"]$//" || true; }
die() { printf '\nERRO: %s\n' "$*"; exit 1; }
PREVIEW_DB="$(envget DATABASE_URL "$ROOT/.env.preview")"
[ -n "$PREVIEW_DB" ] || die "falta .env.preview com o banco de teste."
PROD_DB="$(envget DATABASE_URL "$ROOT/.env")"
[ "$PREVIEW_DB" != "$PROD_DB" ] || die "o banco de teste é o de produção. Parei para não mexer em produção."
$VERCEL whoami >/dev/null 2>&1 || die "Vercel não está logado neste Mac."

echo "== Dependências e banco de teste"
$PNPM install --frozen-lockfile
DATABASE_URL="$PREVIEW_DB" $PNPM -s db:migrate

echo "== Interface de teste (preview, não é produção)"
ARGS=(--env "DATABASE_URL=$PREVIEW_DB" --env "NOMAD_TIMEZONE=$(envget NOMAD_TIMEZONE "$ROOT/.env")")
for k in ELEVENLABS_API_KEY ELEVENLABS_VOICE_ID OBSIDIAN_REPO GITHUB_TOKEN NOMAD_PUBLIC_URL; do
  v="$(envget $k "$ROOT/.env")"; [ -n "$v" ] && ARGS+=(--env "$k=$v")
done
URL="$($VERCEL deploy --yes "${ARGS[@]}" 2>/dev/null | grep -Eo 'https://[^ ]+\.vercel\.app' | tail -1)"
[ -n "$URL" ] || die "o Vercel não devolveu o endereço de teste."
echo
echo "ENDEREÇO DE TESTE: $URL"
echo "(abre com a sua conta do Vercel logada no navegador; o login do NOMAD é o mesmo de sempre)"
echo
echo "== Motor de teste ligado à cópia do banco (Ctrl+C para desligar)"
set -a; . "$ROOT/.env"; set +a
export DATABASE_URL="$PREVIEW_DB" NOMAD_WORKER_ID="preview-$(hostname -s)"
exec npx tsx apps/worker/src/main.ts
