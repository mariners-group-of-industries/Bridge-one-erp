#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Sets up BridgeOne's persistent WhatsApp Gateway on the Hostinger VPS
# alongside BridgeOne ERP (runs under PM2 on 127.0.0.1:3101 — never public).
#
# Usage on the VPS (as root / sudo):
#   sudo bash setup-whatsapp-vps.sh [gateway_port]
#   e.g. sudo bash setup-whatsapp-vps.sh 3101
#
# What it does:
#   1. Installs Chromium + required shared libraries for whatsapp-web.js
#   2. Installs whatsapp-gateway into /var/www/bridgeone/whatsapp-gateway
#   3. Stores LocalAuth session persistently in /var/www/bridgeone/shared/whatsapp-auth
#   4. Generates a strong GATEWAY_TOKEN (or reuses existing one) and wires both
#      whatsapp-gateway/.env and /var/www/bridgeone/shared/.env automatically
#   5. Registers and starts PM2 process "bridgeone-whatsapp" (auto-starts on reboot)
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

GATEWAY_PORT="${1:-3101}"
DEPLOY_USER="${DEPLOY_USER:-deploy}"
APP_DIR="${APP_DIR:-/var/www/bridgeone}"
GW_DIR="${APP_DIR}/whatsapp-gateway"
AUTH_DIR="${APP_DIR}/shared/whatsapp-auth"
ERP_ENV="${APP_DIR}/shared/.env"
APP_PORT="$(cat "$APP_DIR/shared/port" 2>/dev/null || echo 3100)"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_GW_DIR="$(cd "$SCRIPT_DIR/.." && pwd)/whatsapp-gateway"

[[ $EUID -eq 0 ]] || { echo "Run as root (sudo)."; exit 1; }
[[ -f "$SRC_GW_DIR/server.js" ]] || { echo "Missing $SRC_GW_DIR/server.js. Run from the repository's deploy/ directory."; exit 1; }
if [[ "$GATEWAY_PORT" == "$APP_PORT" ]]; then
  echo "ERROR: GATEWAY_PORT ($GATEWAY_PORT) collides with BridgeOne ERP port ($APP_PORT). Use 3101 or another free port."
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

echo "== 1. Installing Chromium & Puppeteer dependencies"
apt-get update -y
apt-get install -y --no-install-recommends \
  chromium-browser || apt-get install -y --no-install-recommends chromium || true
apt-get install -y --no-install-recommends \
  ca-certificates fonts-liberation libasound2t64 || apt-get install -y --no-install-recommends libasound2 || true
apt-get install -y --no-install-recommends \
  libatk-bridge2.0-0 libatk1.0-0 libcairo2 libcups2 libdbus-1-3 libexpat1 \
  libfontconfig1 libgbm1 libglib2.0-0 libgtk-3-0 libnspr4 libnss3 \
  libpango-1.0-0 libpangocairo-1.0-0 libx11-6 libx11-xcb1 libxcb1 \
  libxcomposite1 libxcursor1 libxdamage1 libxext6 libxfixes3 libxi6 \
  libxrandr2 libxrender1 libxss1 libxtst6 xdg-utils

CHROME_BIN="$(command -v chromium-browser || command -v chromium || command -v google-chrome || true)"
echo "   Detected Chromium: ${CHROME_BIN:-bundled puppeteer}"

echo "== 2. Copying whatsapp-gateway to $GW_DIR"
install -d -m 750 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$GW_DIR" "$AUTH_DIR"
cp "$SRC_GW_DIR/server.js" "$SRC_GW_DIR/package.json" "$GW_DIR/"
[[ -f "$SRC_GW_DIR/package-lock.json" ]] && cp "$SRC_GW_DIR/package-lock.json" "$GW_DIR/"
chown -R "$DEPLOY_USER:$DEPLOY_USER" "$GW_DIR"

echo "== 3. Installing Node dependencies (omit dev)"
sudo -u "$DEPLOY_USER" bash -lc "cd '$GW_DIR' && PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true npm ci --omit=dev || PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true npm install --omit=dev"

echo "== 4. Configuring secure shared token & environment"
GW_ENV="$GW_DIR/.env"
EXISTING_TOKEN=""
if [[ -f "$GW_ENV" ]]; then
  EXISTING_TOKEN="$(grep -E '^GATEWAY_TOKEN=' "$GW_ENV" | cut -d= -f2- | tr -d '[:space:]' || true)"
fi
TOKEN="${EXISTING_TOKEN:-$(openssl rand -hex 32)}"

cat > "$GW_ENV" <<ENV
PORT=${GATEWAY_PORT}
HOST=127.0.0.1
GATEWAY_TOKEN=${TOKEN}
AUTH_DATA_PATH=${AUTH_DIR}
AUTH_CLIENT_ID=bridgeone
ERP_WEBHOOK_URL=http://127.0.0.1:${APP_PORT}/api/configuration/gateways/attendance-notifications/gateway/webhook
${CHROME_BIN:+PUPPETEER_EXECUTABLE_PATH=${CHROME_BIN}}
ENV
chown "$DEPLOY_USER:$DEPLOY_USER" "$GW_ENV"
chmod 600 "$GW_ENV"

if [[ -f "$ERP_ENV" ]]; then
  sed -i '/^WHATSAPP_GATEWAY_URL=/d;/^WHATSAPP_GATEWAY_TOKEN=/d;/^WHATSAPP_PROVIDER=/d' "$ERP_ENV"
  {
    echo "WHATSAPP_PROVIDER=wwebjs"
    echo "WHATSAPP_GATEWAY_URL=http://127.0.0.1:${GATEWAY_PORT}"
    echo "WHATSAPP_GATEWAY_TOKEN=${TOKEN}"
  } >> "$ERP_ENV"
  chown "$DEPLOY_USER:$DEPLOY_USER" "$ERP_ENV"
  chmod 600 "$ERP_ENV"
  echo "   Updated $ERP_ENV with WHATSAPP_GATEWAY_URL=http://127.0.0.1:${GATEWAY_PORT}"
else
  echo "   NOTE: $ERP_ENV not found yet. Add these lines to your ERP .env:"
  echo "     WHATSAPP_PROVIDER=wwebjs"
  echo "     WHATSAPP_GATEWAY_URL=http://127.0.0.1:${GATEWAY_PORT}"
  echo "     WHATSAPP_GATEWAY_TOKEN=${TOKEN}"
fi

echo "== 5. Starting PM2 service 'bridgeone-whatsapp'"
sudo -u "$DEPLOY_USER" bash -lc "
  pm2 delete bridgeone-whatsapp >/dev/null 2>&1 || true
  pm2 start '$GW_DIR/server.js' \
    --name bridgeone-whatsapp \
    --cwd '$GW_DIR' \
    --max-memory-restart 900M \
    --time
  pm2 save
  pm2 restart bridgeone --update-env >/dev/null 2>&1 || true
"

echo ""
echo "DONE! bridgeone-whatsapp is running 24/7 on http://127.0.0.1:${GATEWAY_PORT}"
echo "Persistent WhatsApp session folder: ${AUTH_DIR}"
echo "Next: Open BridgeOne ERP -> Configuration -> Gateways -> Attendance Notifications"
echo "      and scan the QR code once (if not already linked)."
