#!/usr/bin/env bash
# Motor do NOMAD no Mac (launchd). Só para instalar, atualizar ou reparar; no dia a dia ele liga sozinho.
#   bash scripts/motor.sh          instala ou repara e liga
#   bash scripts/motor.sh status   mostra se está rodando e as últimas linhas do log
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
LABEL="com.nomad.worker"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/nomad-worker.log"
DOMAIN="gui/$(id -u)"
xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
[ "$(uname)" = "Darwin" ] || { echo "Este script é para macOS."; exit 1; }

if [ "${1:-}" = "status" ]; then
  if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
    launchctl print "$DOMAIN/$LABEL" | grep -E "state =|pid =|last exit code" | sed 's/^\s*/  /'
  else echo "  motor não está carregado no launchd (rode: bash scripts/motor.sh)"; fi
  launchctl print-disabled "$DOMAIN" 2>/dev/null | grep -Eq "\"$LABEL\" => (true|disabled)" && echo "  início automático: DESLIGADO" || echo "  início automático: ligado"
  [ -f "$PLIST" ] && grep -q multishells "$PLIST" && echo "  AVISO: o motor usa um Node temporário (fnm); rode bash scripts/motor.sh uma vez para corrigir."
  [ -f "$LOG" ] && { echo "  últimas linhas do log:"; tail -n 15 "$LOG" | sed 's/^/    /'; }
  exit 0
fi

[ -f "$ROOT/.env" ] || { echo "Falta o .env (rode bash scripts/install-mac.sh na primeira vez)."; exit 1; }
# o fnm/nvm/volta põe no PATH um atalho por janela de Terminal (fnm_multishells/…), que some ao fechar: grava o caminho verdadeiro
stable_node() {
  local p; p="$(node -p 'require("fs").realpathSync(process.execPath)' 2>/dev/null)" || return 1
  # Homebrew: o caminho com a versão (Cellar/node/22.1.0) some na próxima atualização; o atalho fixo não
  case "$p" in */Cellar/node*) for b in "${p%%/Cellar/*}/bin/node"; do [ -x "$b" ] && { echo "$b"; return 0; }; done ;; esac
  case "$p" in *multishells*) return 1 ;; esac
  [ -x "$p" ] && echo "$p"
}
NODE="$(stable_node)" || { echo "Instale o Node 22 ou mais novo."; exit 1; }
"$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' || { echo "O Node em $NODE é antigo: precisa ser 22 ou mais novo."; exit 1; }
# o PATH do motor: sem as pastas temporárias do Terminal, com a do Node na frente
CLEAN_PATH="$(dirname "$NODE"):$(printf '%s' "$PATH" | tr ':' '\n' | grep -v 'multishells' | paste -sd: -)"
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array>
    <string>$(xml "$NODE")</string>
    <string>--env-file=$(xml "$ROOT")/.env</string>
    <string>--import</string><string>tsx</string>
    <string>apps/worker/src/main.ts</string>
  </array>
  <key>WorkingDirectory</key><string>$(xml "$ROOT")</string>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>$(xml "$CLEAN_PATH")</string>
    <key>NOMAD_LOG_FILE</key><string>$(xml "$LOG")</string>
  </dict>
  <!-- liga ao entrar no Mac, volta sozinho se cair (espera 30 s entre tentativas), sem manter o Mac acordado -->
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
  <key>StandardOutPath</key><string>$(xml "$LOG")</string>
  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>
</dict></plist>
PL
plutil -lint "$PLIST" >/dev/null
# "Bootstrap failed: 5" quase sempre é o serviço desativado ou o antigo ainda saindo: ativa, tira o antigo e tenta de novo
launchctl enable "$DOMAIN/$LABEL" 2>/dev/null || true
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
OK=0
for _ in 1 2 3 4 5 6 7 8; do
  sleep 2
  if launchctl bootstrap "$DOMAIN" "$PLIST" 2>/dev/null || launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then OK=1; break; fi
done
if [ "$OK" = 1 ]; then
  launchctl kickstart -k "$DOMAIN/$LABEL" >/dev/null 2>&1 || true
  sleep 3
  launchctl print "$DOMAIN/$LABEL" | grep -q "state = running" && echo "  motor ligado (liga sozinho ao entrar no Mac)" || { echo "  o motor foi carregado mas não está rodando agora; últimas linhas do log:"; tail -n 20 "$LOG" | sed 's/^/    /'; }
else
  echo "  AVISO: o macOS não carregou o motor agora. Reinicie o Mac: ele liga sozinho ao entrar."
fi
