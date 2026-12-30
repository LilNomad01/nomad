#!/usr/bin/env bash
# Troca uma chave (GitHub do Obsidian ou ElevenLabs) com segurança: você cola aqui no Terminal, nada aparece na tela,
# a chave é testada antes de valer, fica só no .env deste Mac (permissão 600) e no Vercel. Nunca cole chaves em chat.
#   bash scripts/chaves.sh github       → token do cofre do Obsidian
#   bash scripts/chaves.sh elevenlabs   → chave da voz
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
VERCEL="npx -y vercel@latest"
envget() { [ -f "$ROOT/.env" ] && grep -E "^$1=" "$ROOT/.env" | tail -1 | cut -d= -f2- | sed -e "s/^['\"]//" -e "s/['\"]$//" || true; }
envset() { touch "$ROOT/.env"; grep -vE "^$1=" "$ROOT/.env" > "$ROOT/.env.tmp" || true; printf "%s='%s'\n" "$1" "$2" >> "$ROOT/.env.tmp"; mv "$ROOT/.env.tmp" "$ROOT/.env"; chmod 600 "$ROOT/.env"; }
die() { printf '\nERRO: %s\n' "$*"; exit 1; }

case "${1:-}" in
  github)
    NAME=GITHUB_TOKEN
    REPO="$(envget OBSIDIAN_REPO)"; [ -n "$REPO" ] || die "configure OBSIDIAN_REPO no .env."
    echo "Token do GitHub só para $REPO (Fine-grained, Contents: Read and write)."
    ;;
  elevenlabs)
    NAME=ELEVENLABS_API_KEY
    echo "Chave da ElevenLabs (elevenlabs.io → Developers → API Keys, com permissão de Text to Speech)."
    ;;
  *) die "use: bash scripts/chaves.sh github  ou  bash scripts/chaves.sh elevenlabs" ;;
esac
printf '  cole e aperte Enter (nada aparece na tela)\n> '
read -rs VALUE; echo
VALUE="$(printf '%s' "$VALUE" | tr -d '[:space:]')"
[ -n "$VALUE" ] || die "nada foi colado."

echo "== Testando antes de salvar"
if [ "$NAME" = GITHUB_TOKEN ]; then
  CODE="$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $VALUE" -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$REPO")"
  case "$CODE" in
    200) echo "  o token enxerga $REPO" ;;
    401) die "o GitHub recusou o token (401): ele está errado ou expirou. Nada foi salvo." ;;
    404) die "o token funciona, mas não enxerga $REPO (404). Inclua esse repositório no token. Nada foi salvo." ;;
    *) die "o GitHub respondeu $CODE. Nada foi salvo." ;;
  esac
else
  VOICE="$(envget ELEVENLABS_VOICE_ID)"; VOICE="${VOICE:-DYpTnojhyMHD94FH6bmF}"
  CODE="$(curl -s -o /dev/null -w '%{http_code}' -X POST "https://api.elevenlabs.io/v1/text-to-speech/$VOICE?output_format=mp3_22050_32" \
    -H "xi-api-key: $VALUE" -H 'content-type: application/json' -d '{"text":"ok","model_id":"eleven_flash_v2_5"}')"
  case "$CODE" in
    200) echo "  a ElevenLabs falou com esta chave" ;;
    401) die "a ElevenLabs recusou a chave (401). Confira se ela tem permissão de Text to Speech. Nada foi salvo." ;;
    429) die "a cota da conta ElevenLabs está no limite (429). Nada foi salvo." ;;
    *) die "a ElevenLabs respondeu $CODE. Nada foi salvo." ;;
  esac
fi

envset "$NAME" "$VALUE"
echo "== Enviando ao Vercel e publicando a interface"
$VERCEL whoami >/dev/null 2>&1 || die "Vercel não está logado neste Mac."
printf '%s' "$VALUE" | $VERCEL env add "$NAME" production --force --sensitive --yes >/dev/null
$VERCEL deploy --prod --yes >/dev/null
echo "PRONTO. $NAME trocada e testada."
