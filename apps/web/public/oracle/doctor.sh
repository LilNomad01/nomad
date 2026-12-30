#!/usr/bin/env bash
# NOMAD Cloud Computer: diagnosis and repair on the Oracle VM. Read-only unless you pass --repair.
set -u
ok() { printf '  OK    %s\n' "$*"; }; bad() { printf '  FALHA %s\n' "$*"; FAIL=1; }
FAIL=0
echo "== Serviços"
for U in nomad-desktop nomad-session nomad-watch-vnc nomad-ws-control nomad-ws-watch nomad-node caddy; do
  if systemctl is-active --quiet "$U"; then ok "$U"; else bad "$U ($(systemctl is-active "$U"))"; [ "${1:-}" = --repair ] && systemctl restart "$U"; fi
done
echo "== Portas (VNC e websockify só em 127.0.0.1)"
for P in 5901 5902 6080 6081 7070; do
  L="$(ss -ltnH "sport = :$P" | awk '{print $4}' | head -1)"
  case "$L" in 127.0.0.1:*|"[::1]:"*) ok "$P em $L";; "") bad "$P não está ouvindo";; *) bad "$P exposto em $L";; esac
done
echo "== HTTPS"
HOST="$(head -1 /etc/caddy/Caddyfile | awk '{print $1}')"
C="$(curl -s -o /dev/null -w '%{http_code}' "https://$HOST/api/status")"; [ "$C" = 401 ] && ok "https://$HOST responde (sem assinatura = 401)" || bad "https://$HOST respondeu $C"
echo "== Recursos"
free -h | awk 'NR<=2'; df -h /home/nomad/workspace | tail -1; uptime
echo "== Área de trabalho"
DISPLAY=:1 xdotool getdisplaygeometry >/dev/null 2>&1 && ok "tela :1 ($(DISPLAY=:1 xdotool getdisplaygeometry))" || bad "tela :1 não responde"
[ -x /usr/local/bin/chromium ] && ok "chromium $(/usr/local/bin/chromium --version 2>/dev/null | head -1)" || bad "chromium ausente"
exit $FAIL
