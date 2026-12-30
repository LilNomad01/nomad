#!/usr/bin/env bash
# Publica o NOMAD MCP na Vercel usando um banco Neon. Pode rodar de novo para atualizar.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
PNPM="npx -y pnpm@10.28.0"
VERCEL="npx -y vercel@latest"
say() { printf '\n== %s\n' "$*"; }
die() { printf '\nERRO: %s\n' "$*" >&2; exit 1; }
envget() { [ -f .env ] && grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -e "s/^['\"]//" -e "s/['\"]$//" || true; }
envset() { touch .env; chmod 600 .env; grep -vE "^$1=" .env > .env.tmp || true; printf "%s='%s'\n" "$1" "$2" >> .env.tmp; mv .env.tmp .env; chmod 600 .env; }

command -v node >/dev/null || die "Instale o Node 22 ou mais novo (nodejs.org)."
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' || die "Seu Node é $(node -v). Precisa ser 22 ou mais novo."

DB="$(envget DATABASE_URL)"
case "$DB" in
  postgres*usuario:senha@host*|"")
    say "Banco: crie um projeto NOVO no Neon (console.neon.tech), clique em Connect e copie a connection string (com pooling)."
    printf 'Cole aqui (não aparece na tela) e aperte Enter: '; read -rs DB; echo
    case "$DB" in postgres://*|postgresql://*) ;; *) die "Isso não parece uma connection string do Postgres." ;; esac
    envset DATABASE_URL "$DB" ;;
esac

say "Instalando dependências"
$PNPM install --frozen-lockfile

say "Criando as tabelas"
$PNPM -s db:migrate

say "Seu login (é o que você digita para autorizar cada agente)"
printf 'E-mail: '; read -r EMAIL
[ -n "$EMAIL" ] || die "Informe o e-mail."
printf 'Senha nova com 12+ caracteres (vazio se já criou antes): '; read -rs PASS; echo
NOMAD_PASSWORD="${PASS:--}" $PNPM -s nomad init "$EMAIL" || die "Não criou o usuário. Use uma senha com 12 caracteres ou mais."

say "Gerando o pacote da nuvem"
$PNPM -s build:cloud

cd "$ROOT/deploy/nomad-mcp"
say "Vercel (projeto novo: nomad-mcp)"
$VERCEL whoami >/dev/null 2>&1 || $VERCEL login
$VERCEL link --yes
push() { printf '%s' "$2" | $VERCEL env add "$1" production --force --sensitive --yes >/dev/null; echo "  variável $1 enviada"; }
push DATABASE_URL "$DB"

PUBLIC="$(cd "$ROOT" && envget NOMAD_PUBLIC_URL)"
case "$PUBLIC" in
  https://*) push NOMAD_PUBLIC_URL "$PUBLIC" ;;
  *)
    say "Primeiro deploy, para descobrir o endereço"
    DEPLOY="$($VERCEL deploy --prod --yes)"
    PUBLIC="$($VERCEL inspect "$DEPLOY" --json | node -e '
      let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{
        const j=JSON.parse(s.slice(s.indexOf("{")));
        const all=[...(j.aliases||[]),...(j.alias||[])].map(a=>String(a).replace(/^https:\/\//,"")).sort((a,b)=>a.length-b.length);
        if(all[0]) console.log("https://"+all[0]); })')"
    [ -n "$PUBLIC" ] || die "Não achei o domínio de produção. Pegue-o no painel da Vercel, coloque NOMAD_PUBLIC_URL=https://... no .env e rode de novo."
    push NOMAD_PUBLIC_URL "$PUBLIC" ;;
esac

say "Publicando em $PUBLIC"
$VERCEL deploy --prod --yes >/dev/null
(cd "$ROOT" && envset NOMAD_PUBLIC_URL "$PUBLIC")

say "Conferindo"
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
[ "$(code "$PUBLIC/health")" = 200 ] || die "/health não respondeu 200. Veja os logs: npx vercel logs $PUBLIC"
curl -s "$PUBLIC/.well-known/oauth-protected-resource/mcp" | grep -q "\"$PUBLIC/mcp\"" || die "O endereço anunciado no OAuth não bate com $PUBLIC."
# 401 (e não 500) para um token falso prova que a função alcançou o banco
[ "$(code -X POST "$PUBLIC/mcp" -H 'authorization: Bearer nmd_agt_falso')" = 401 ] || die "A função não está falando com o banco. Veja: npx vercel logs $PUBLIC"

printf '\nPRONTO. Seu MCP: %s/mcp\n' "$PUBLIC"
