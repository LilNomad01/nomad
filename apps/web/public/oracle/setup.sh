#!/usr/bin/env bash
# NOMAD Cloud Computer on Oracle Cloud Always Free (Ubuntu 24.04 ARM64, VM.Standard.A1.Flex).
# Idempotent: run it again to update or repair. Run as root (sudo) on the VM:
#   curl -fsSL <NOMAD>/oracle/setup.sh | sudo NOMAD_URL=<NOMAD> NOMAD_ENROLL=<code> bash
# What it installs: XFCE, TigerVNC + a view-only x11vnc (both on 127.0.0.1 only), noVNC/websockify, Chromium via
# Playwright (ARM64), Docker, Node 22, Python, Git, Caddy (HTTPS with a sslip.io name, Let's Encrypt), nomad-node.
# Zero Cost Guard (here): refuses anything that is not an Always Free shape within its limits. It never creates
# Oracle resources and needs no Oracle credential.
set -euo pipefail
LOG=/var/log/nomad-setup.log
exec > >(tee -a "$LOG") 2>&1
say() { printf '\n== %s\n' "$*"; }
die() { printf '\nERRO: %s\n' "$*"; exit 1; }
[ "$(id -u)" = 0 ] || die "rode com sudo"
NOMAD_URL="${NOMAD_URL:-}"; NOMAD_ENROLL="${NOMAD_ENROLL:-}"
SRC="${NOMAD_URL%/}/oracle"
NODE_USER=nomad

say "Zero Cost Guard"
ARCH="$(uname -m)"
[ "$ARCH" = aarch64 ] || die "esta máquina é $ARCH; o computador do NOMAD usa a Ampere A1 (aarch64) do Always Free"
META="$(curl -fsS --max-time 5 -H 'Authorization: Bearer Oracle' http://169.254.169.254/opc/v2/instance/ || true)"
[ -n "$META" ] || die "não achei os metadados da Oracle (169.254.169.254): esta VM não parece ser da Oracle Cloud"
SHAPE="$(printf '%s' "$META" | python3 -c 'import sys,json;print(json.load(sys.stdin).get("shape",""))')"
OCPUS="$(printf '%s' "$META" | python3 -c 'import sys,json;print(json.load(sys.stdin).get("shapeConfig",{}).get("ocpus",0))')"
MEMGB="$(printf '%s' "$META" | python3 -c 'import sys,json;print(json.load(sys.stdin).get("shapeConfig",{}).get("memoryInGBs",0))')"
REGION="$(printf '%s' "$META" | python3 -c 'import sys,json;print(json.load(sys.stdin).get("canonicalRegionName",""))')"
echo "shape $SHAPE, $OCPUS OCPU, $MEMGB GB, região $REGION"
[ "$SHAPE" = VM.Standard.A1.Flex ] || die "shape $SHAPE não é o VM.Standard.A1.Flex do Always Free"
python3 - "$OCPUS" "$MEMGB" <<'PY' || die "acima do Always Free (2 OCPU e 12 GB de memória por mês, contínuos): reduza a VM no console da Oracle"
import sys; o, m = float(sys.argv[1]), float(sys.argv[2]); sys.exit(0 if o <= 2 and m <= 12 else 1)
PY
[ "$(awk '/MemTotal/{print int($2/1024/1024)}' /proc/meminfo)" -ge 5 ] || die "menos de 6 GB de memória: pouca para área de trabalho com navegador"

say "Pacotes (pode levar alguns minutos na primeira vez)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y --no-install-recommends xfce4 xfce4-terminal dbus-x11 xfonts-base fonts-dejavu tigervnc-standalone-server x11vnc \
  novnc websockify xdotool imagemagick docker.io python3 python3-pip python3-venv git curl jq ca-certificates gnupg \
  iptables-persistent debian-keyring debian-archive-keyring apt-transport-https
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs
fi
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

say "Usuário e pasta de trabalho (persistentes no disco da VM)"
id "$NODE_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$NODE_USER"
usermod -aG docker "$NODE_USER"
install -d -o "$NODE_USER" -g "$NODE_USER" /home/$NODE_USER/workspace /var/lib/nomad-node /home/$NODE_USER/.config

say "Chromium (Playwright, ARM64)"
npm install -g playwright@latest >/dev/null
sudo -u "$NODE_USER" -H bash -lc 'npx -y playwright install chromium' >/dev/null
npx -y playwright install-deps chromium >/dev/null
CHROME="$(sudo -u "$NODE_USER" -H bash -lc 'ls -d ~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | sort | tail -1')"
[ -x "$CHROME" ] || die "Chromium do Playwright não instalou"
ln -sf "$CHROME" /usr/local/bin/chromium

say "Área de trabalho (VNC só em 127.0.0.1)"
cat > /etc/systemd/system/nomad-desktop.service <<EOF
[Unit]
Description=NOMAD desktop (Xvnc :1, 127.0.0.1 only)
After=network.target
[Service]
User=$NODE_USER
ExecStart=/usr/bin/Xtigervnc :1 -geometry 1280x800 -depth 24 -localhost yes -rfbport 5901 -SecurityTypes None -AlwaysShared -desktop NOMAD
Restart=always
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/nomad-session.service <<EOF
[Unit]
Description=NOMAD XFCE session
After=nomad-desktop.service
Requires=nomad-desktop.service
[Service]
User=$NODE_USER
Environment=DISPLAY=:1
Environment=HOME=/home/$NODE_USER
ExecStartPre=/bin/sleep 2
ExecStart=/usr/bin/dbus-launch --exit-with-session /usr/bin/startxfce4
Restart=always
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/nomad-watch-vnc.service <<EOF
[Unit]
Description=NOMAD view-only VNC (127.0.0.1:5902)
After=nomad-desktop.service
Requires=nomad-desktop.service
[Service]
User=$NODE_USER
ExecStartPre=/bin/sleep 3
ExecStart=/usr/bin/x11vnc -display :1 -rfbport 5902 -localhost -viewonly -shared -forever -nopw -quiet
Restart=always
[Install]
WantedBy=multi-user.target
EOF
for P in "6080 5901 control" "6081 5902 watch"; do set -- $P
cat > /etc/systemd/system/nomad-ws-$3.service <<EOF
[Unit]
Description=NOMAD websockify $3 (127.0.0.1:$1 -> $2)
After=nomad-desktop.service
[Service]
User=$NODE_USER
ExecStart=/usr/bin/websockify 127.0.0.1:$1 127.0.0.1:$2
Restart=always
[Install]
WantedBy=multi-user.target
EOF
done

say "nomad-node"
install -d /opt/nomad-node /etc/nomad-node
if [ -n "$NOMAD_URL" ]; then curl -fsSL "$SRC/nomad-node.mjs" -o /opt/nomad-node/nomad-node.mjs; elif [ -f "$(dirname "$0")/nomad-node.mjs" ]; then cp "$(dirname "$0")/nomad-node.mjs" /opt/nomad-node/; fi
[ -f /opt/nomad-node/nomad-node.mjs ] || die "nomad-node.mjs não encontrado"
CONF=/etc/nomad-node/config.json
if [ ! -f "$CONF" ] || [ "${ROTATE:-0}" = 1 ]; then SECRET="$(openssl rand -hex 32)"; else SECRET="$(jq -r .secret "$CONF")"; fi
jq -n --arg s "$SECRET" --arg o "${NOMAD_URL%/}" '{secret:$s, port:7070, display:":1", workspace:"/home/nomad/workspace", user:"nomad", novnc:"/usr/share/novnc", wsControl:6080, wsWatch:6081, history:"/var/lib/nomad-node/samples.jsonl", frameAncestors: ([$o] | map(select(. != ""))), chrome:"/usr/local/bin/chromium", warm:true}' > "$CONF"
chown root:"$NODE_USER" "$CONF"; chmod 640 "$CONF"
cat > /etc/systemd/system/nomad-node.service <<EOF
[Unit]
Description=NOMAD node (127.0.0.1:7070)
After=nomad-session.service
[Service]
User=$NODE_USER
Environment=NOMAD_NODE_CONF=$CONF
ExecStart=/usr/bin/node /opt/nomad-node/nomad-node.mjs
Restart=always
# what the NOMAD's commands and apps may use, so the desktop and this service always keep room
MemoryMax=9G
CPUQuota=180%
TasksMax=2048
[Install]
WantedBy=multi-user.target
EOF

say "HTTPS (Caddy, nome sslip.io do IP público) e firewall"
PUBIP="$(curl -fsS --max-time 5 -H 'Authorization: Bearer Oracle' http://169.254.169.254/opc/v2/vnics/ | jq -r '.[0].publicIp // empty' || true)"
[ -n "$PUBIP" ] || PUBIP="$(curl -fsS --max-time 5 https://api.ipify.org || true)"
[ -n "$PUBIP" ] || die "não descobri o IP público da VM"
HOST="${PUBIP//./-}.sslip.io"
cat > /etc/caddy/Caddyfile <<EOF
$HOST {
  encode zstd gzip
  reverse_proxy 127.0.0.1:7070
}
EOF
# the Ubuntu image on Oracle blocks everything but SSH in iptables: open only 80 (certificate) and 443
for PORT in 80 443; do iptables -C INPUT -p tcp --dport $PORT -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp --dport $PORT -m state --state NEW -j ACCEPT; done
netfilter-persistent save >/dev/null 2>&1 || true

say "Ligando os serviços"
systemctl daemon-reload
for U in nomad-desktop nomad-session nomad-watch-vnc nomad-ws-control nomad-ws-watch nomad-node caddy; do systemctl enable --now "$U" >/dev/null; systemctl restart "$U"; done
sleep 8
curl -fsS -o /dev/null -w '' http://127.0.0.1:7070/view/vnc.html || die "nomad-node não respondeu (journalctl -u nomad-node)"
for i in $(seq 1 30); do code="$(curl -s -o /dev/null -w '%{http_code}' "https://$HOST/api/status" || true)"; [ "$code" = 401 ] && break; sleep 4; done
[ "$code" = 401 ] || die "https://$HOST não respondeu. Abra as portas 80 e 443 na Security List da VCN (console da Oracle → Networking → VCN → Security Lists → Ingress) e rode de novo."
echo "HTTPS ok: https://$HOST"

if [ -n "$NOMAD_ENROLL" ]; then
  say "Ligando ao NOMAD"
  BODY="$(jq -n --arg c "$NOMAD_ENROLL" --arg h "$HOST" --arg s "$SECRET" --arg sh "$SHAPE" --arg r "$REGION" --arg a "$ARCH" --argjson o "$OCPUS" --argjson m "$MEMGB" '{code:$c, host:$h, secret:$s, shape:$sh, region:$r, arch:$a, ocpus:$o, memoryGB:$m}')"
  OUT="$(curl -sS -X POST "${NOMAD_URL%/}/api/computer/oracle/enroll" -H 'content-type: application/json' --data "$BODY")"
  echo "$OUT" | jq -e '.ok == true' >/dev/null || die "o NOMAD recusou: $OUT"
  echo "Ligado. Volte ao NOMAD: Ajustes → Computador na nuvem."
else
  echo "Sem código do NOMAD: instalado, mas não ligado. Gere o comando em Ajustes → Computador na nuvem → Oracle."
fi
say "Pronto. Diagnóstico a qualquer momento: sudo bash /opt/nomad-node/doctor.sh"
if [ -n "$NOMAD_URL" ]; then curl -fsSL "$SRC/doctor.sh" -o /opt/nomad-node/doctor.sh || true; elif [ -f "$(dirname "$0")/doctor.sh" ]; then cp "$(dirname "$0")/doctor.sh" /opt/nomad-node/; fi
