#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Sets up BridgeOne's persistent 24/7 WhatsApp Gateway on a Hostinger VPS
# (Ubuntu 22.04 / 24.04) for EITHER:
#   A) External ERP on Vercel (--erp-url https://your-erp.vercel.app)
#   B) Co-located ERP on the same VPS
#
# Usage (as root / sudo):
#   1) Quick start (Vercel ERP, no subdomain needed yet — uses http://<VPS_IP>:3101):
#        sudo bash setup-whatsapp-vps.sh --erp-url https://your-erp.vercel.app --public
#
#   2) Recommended production (Vercel ERP + HTTPS subdomain via nginx + Certbot):
#        sudo bash setup-whatsapp-vps.sh --erp-url https://erp.yourdomain.com --domain wa.yourdomain.com
#
#   3) Co-located VPS ERP on port 3100:
#        sudo bash setup-whatsapp-vps.sh --port 3101
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

GATEWAY_PORT="3101"
ERP_URL=""
WA_DOMAIN=""
PUBLIC_BIND="false"
CERT_EMAIL=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port)
      GATEWAY_PORT="${2:?--port requires a port number}"
      shift 2
      ;;
    --erp-url)
      ERP_URL="${2:?--erp-url requires https://...}"
      ERP_URL="${ERP_URL%/}"
      shift 2
      ;;
    --domain)
      WA_DOMAIN="${2:?--domain requires a hostname like wa.example.com}"
      shift 2
      ;;
    --email)
      CERT_EMAIL="${2:?--email requires an email address}"
      shift 2
      ;;
    --public)
      PUBLIC_BIND="true"
      shift
      ;;
    *)
      if [[ "$1" =~ ^[0-9]+$ ]]; then
        GATEWAY_PORT="$1"
        shift
      else
        echo "Unknown argument: $1"
        exit 1
      fi
      ;;
  esac
done

APP_DIR="${APP_DIR:-/var/www/bridgeone}"
GW_DIR="${APP_DIR}/whatsapp-gateway"
AUTH_DIR="${APP_DIR}/shared/whatsapp-auth"
ERP_ENV="${APP_DIR}/shared/.env"
APP_PORT="$(cat "$APP_DIR/shared/port" 2>/dev/null || echo 3100)"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_GW_DIR="$(cd "$SCRIPT_DIR/.." && pwd)/whatsapp-gateway"

[[ $EUID -eq 0 ]] || { echo "Run as root (sudo)."; exit 1; }
[[ -f "$SRC_GW_DIR/server.js" ]] || { echo "Missing $SRC_GW_DIR/server.js. Run from the repository's deploy/ directory."; exit 1; }

if [[ -n "$ERP_URL" && "$GATEWAY_PORT" == "$APP_PORT" && -f "$ERP_ENV" ]]; then
  echo "ERROR: GATEWAY_PORT ($GATEWAY_PORT) collides with local BridgeOne ERP port ($APP_PORT)."
  exit 1
fi

DEPLOY_USER="${DEPLOY_USER:-deploy}"
if ! id "$DEPLOY_USER" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "$DEPLOY_USER"
fi

export DEBIAN_FRONTEND=noninteractive
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

echo "== 1. Installing Node.js, PM2, and Chromium dependencies"
apt-get update -y
apt-get install -y --no-install-recommends curl ca-certificates gnupg openssl

if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | sed 's/^v//' | cut -d. -f1)" -lt 20 ]]; then
  curl -fsSL "https://deb.nodesource.com/setup_22.x" | bash -
  apt-get install -y nodejs
fi

command -v pm2 >/dev/null 2>&1 || npm install -g pm2@latest
env PATH="$PATH:/usr/bin" pm2 startup systemd -u "$DEPLOY_USER" --hp "/home/$DEPLOY_USER" >/dev/null 2>&1 || true

apt-get install -y --no-install-recommends libasound2t64 || apt-get install -y --no-install-recommends libasound2 || true
apt-get install -y --no-install-recommends \
  fonts-liberation libatk-bridge2.0-0 libatk1.0-0 libcairo2 libcups2 libdbus-1-3 libexpat1 \
  libfontconfig1 libgbm1 libglib2.0-0 libgtk-3-0 libnspr4 libnss3 \
  libpango-1.0-0 libpangocairo-1.0-0 libx11-6 libx11-xcb1 libxcb1 \
  libxcomposite1 libxcursor1 libxdamage1 libxext6 libxfixes3 libxi6 \
  libxrandr2 libxrender1 libxss1 libxtst6 xdg-utils

# Prefer real Google Chrome (.deb) over Ubuntu's snap chromium wrapper, which fails under non-login users.
if [[ ! -x /usr/bin/google-chrome ]] && [[ "$(dpkg --print-architecture)" == "amd64" ]]; then
  echo "   Installing Google Chrome stable (.deb)..."
  if curl -fsSL "https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb" -o /tmp/chrome.deb; then
    apt-get install -y --no-install-recommends /tmp/chrome.deb || true
    rm -f /tmp/chrome.deb
  fi
fi

if [[ ! -x /usr/bin/google-chrome ]]; then
  apt-get install -y --no-install-recommends chromium-browser || apt-get install -y --no-install-recommends chromium || true
fi

CHROME_BIN="$(command -v google-chrome || command -v chromium || command -v chromium-browser || true)"
echo "   Detected Chromium: ${CHROME_BIN:-bundled puppeteer}"

echo "== 2. Installing whatsapp-gateway into $GW_DIR"
install -d -m 750 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$APP_DIR" "$APP_DIR/shared" "$GW_DIR" "$AUTH_DIR"
cp "$SRC_GW_DIR/server.js" "$SRC_GW_DIR/package.json" "$GW_DIR/"
[[ -f "$SRC_GW_DIR/package-lock.json" ]] && cp "$SRC_GW_DIR/package-lock.json" "$GW_DIR/"
chown -R "$DEPLOY_USER:$DEPLOY_USER" "$GW_DIR" "$AUTH_DIR"

echo "== 3. Installing npm packages"
sudo -u "$DEPLOY_USER" bash -lc "cd '$GW_DIR' && PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true npm ci --omit=dev || PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true npm install --omit=dev"

echo "== 4. Configuring secure GATEWAY_TOKEN & environment"
GW_ENV="$GW_DIR/.env"
EXISTING_TOKEN=""
if [[ -f "$GW_ENV" ]]; then
  EXISTING_TOKEN="$(grep -E '^GATEWAY_TOKEN=' "$GW_ENV" | cut -d= -f2- | tr -d '[:space:]' || true)"
fi
TOKEN="${EXISTING_TOKEN:-$(openssl rand -hex 32)}"

LISTEN_HOST="127.0.0.1"
if [[ "$PUBLIC_BIND" == "true" && -z "$WA_DOMAIN" ]]; then
  LISTEN_HOST="0.0.0.0"
fi

WEBHOOK_TARGET="${ERP_URL:-http://127.0.0.1:${APP_PORT}}/api/configuration/gateways/attendance-notifications/gateway/webhook"

cat > "$GW_ENV" <<ENV
PORT=${GATEWAY_PORT}
HOST=${LISTEN_HOST}
GATEWAY_TOKEN=${TOKEN}
AUTH_DATA_PATH=${AUTH_DIR}
AUTH_CLIENT_ID=bridgeone
ERP_WEBHOOK_URL=${WEBHOOK_TARGET}
${CHROME_BIN:+PUPPETEER_EXECUTABLE_PATH=${CHROME_BIN}}
ENV
chown "$DEPLOY_USER:$DEPLOY_USER" "$GW_ENV"
chmod 600 "$GW_ENV"

if [[ -n "$WA_DOMAIN" ]]; then
  echo "== 5. Configuring nginx reverse proxy for https://${WA_DOMAIN}"
  apt-get install -y --no-install-recommends nginx certbot python3-certbot-nginx
  cat > /etc/nginx/sites-available/bridgeone-whatsapp <<NGINX
server {
    listen 80;
    listen [::]:80;
    server_name ${WA_DOMAIN};

    location / {
        proxy_pass http://127.0.0.1:${GATEWAY_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 60s;
    }
}
NGINX
  ln -sfn /etc/nginx/sites-available/bridgeone-whatsapp /etc/nginx/sites-enabled/bridgeone-whatsapp
  nginx -t
  systemctl reload nginx
  if ufw status 2>/dev/null | grep -q "Status: active"; then
    ufw allow "Nginx Full" >/dev/null || true
  fi
  if [[ -n "$CERT_EMAIL" ]]; then
    certbot --nginx -d "$WA_DOMAIN" --redirect -m "$CERT_EMAIL" --agree-tos -n || echo "WARNING: Certbot failed; run certbot --nginx -d $WA_DOMAIN after DNS A record points here."
  fi
elif [[ "$PUBLIC_BIND" == "true" ]]; then
  if ufw status 2>/dev/null | grep -q "Status: active"; then
    echo "== 5. Opening UFW port ${GATEWAY_PORT}/tcp"
    ufw allow "${GATEWAY_PORT}/tcp" >/dev/null
  fi
fi

if [[ -f "$ERP_ENV" && -z "$ERP_URL" ]]; then
  sed -i '/^WHATSAPP_GATEWAY_URL=/d;/^WHATSAPP_GATEWAY_TOKEN=/d;/^WHATSAPP_PROVIDER=/d' "$ERP_ENV"
  {
    echo "WHATSAPP_PROVIDER=wwebjs"
    echo "WHATSAPP_GATEWAY_URL=http://127.0.0.1:${GATEWAY_PORT}"
    echo "WHATSAPP_GATEWAY_TOKEN=${TOKEN}"
  } >> "$ERP_ENV"
  chown "$DEPLOY_USER:$DEPLOY_USER" "$ERP_ENV"
  chmod 600 "$ERP_ENV"
fi

echo "== 6. Starting PM2 process 'bridgeone-whatsapp'"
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

VPS_IP="$(curl -4 -fsS --max-time 4 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"
if [[ -n "$WA_DOMAIN" ]]; then
  PUBLIC_URL="https://${WA_DOMAIN}"
elif [[ "$PUBLIC_BIND" == "true" ]]; then
  PUBLIC_URL="http://${VPS_IP}:${GATEWAY_PORT}"
else
  PUBLIC_URL="http://127.0.0.1:${GATEWAY_PORT}"
fi

echo ""
echo "============================================================================"
echo "  bridgeone-whatsapp is LIVE 24/7! (PM2 process: bridgeone-whatsapp)"
echo "  Persistent Auth Dir : ${AUTH_DIR}"
echo "  ERP Webhook Target  : ${WEBHOOK_TARGET}"
echo "============================================================================"
echo ""
echo "Paste these 3 Environment Variables into Vercel -> Settings -> Environment Variables:"
echo "  WHATSAPP_PROVIDER=wwebjs"
echo "  WHATSAPP_GATEWAY_URL=${PUBLIC_URL}"
echo "  WHATSAPP_GATEWAY_TOKEN=${TOKEN}"
echo ""
if [[ -n "$WA_DOMAIN" && -z "$CERT_EMAIL" ]]; then
  echo "After pointing DNS A record of ${WA_DOMAIN} -> ${VPS_IP}, enable HTTPS with:"
  echo "  sudo certbot --nginx -d ${WA_DOMAIN} --redirect -m your@email.com --agree-tos -n"
  echo ""
fi
echo "Then Redeploy Vercel once and scan QR inside BridgeOne ERP -> Attendance Notifications!"
