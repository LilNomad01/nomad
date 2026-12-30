#!/usr/bin/env bash
# Remove o worker em segundo plano e o app do Mac. Não toca na nuvem, no banco nem nas suas pastas.
set -u
launchctl bootout "gui/$(id -u)/com.nomad.worker" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/com.nomad.worker.plist"
APP="$HOME/Applications/NOMAD.app"
grep -q "com.nomad.app" "$APP/Contents/Info.plist" 2>/dev/null && rm -rf "$APP"
echo "Removido."
