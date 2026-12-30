#!/usr/bin/env bash
# Tudo de uma vez: motor do Mac, teste do computador na nuvem na Vercel de verdade e publicação.
#   bash ~/nomad-cloud/nomad/scripts/atualizar.sh
# O teste não impede a publicação (o resto das correções vai junto): se falhar, só o computador na nuvem fica sem funcionar.
# Registros: ../computer-check.log e ../publicar.log (sem senhas nem links secretos).
set -uo pipefail
cd "$(dirname "$0")/.."
echo "== 1/3 Motor do Mac"; bash scripts/motor.sh || echo "  (o motor não reiniciou; sigo)"
echo "== 2/3 Computador na nuvem, na Vercel de verdade"
npx -y vercel@latest env pull .env.local --yes >/dev/null 2>&1 || echo "  (não renovei o acesso da Vercel; uso o que já existe)"
CHECK=falhou; npx -y pnpm@10.28.0 -s computer:check && CHECK=passou
echo "== 3/3 Publicação"; bash scripts/publicar.sh || { echo "A publicação falhou: veja publicar.log"; exit 1; }
echo; echo "Computador na nuvem: o teste $CHECK. Publicado."
