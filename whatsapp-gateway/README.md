# BridgeOne WhatsApp Attendance Gateway

Standalone Node.js backend service (`whatsapp-web.js` + persistent `LocalAuth`) that runs continuously independent of the browser/frontend and delivers ZKTeco biometric attendance notifications to existing WhatsApp groups.

## Key Capabilities

- **Persistent Authentication (`LocalAuth`)**: Stores linked-device credentials in `AUTH_DATA_PATH` (`/app/.wwebjs_auth` in Docker/Railway) so normal restarts reconnect automatically without re-scanning QR codes.
- **In-ERP Management APIs** (all Bearer-token authenticated via `GATEWAY_TOKEN`):
  - `GET /status` & `GET /health` — real-time connection state, linked phone, persistence info, uptime, reconnect count, and live base64 QR image when `QR_REQUIRED`.
  - `GET /qr-json` — JSON QR code payload for in-ERP scanning.
  - `POST /connect` / `POST /reconnect` / `POST /generate-qr` / `POST /disconnect` — full gateway lifecycle controls.
  - `GET /groups` (`?refresh=1`) — live WhatsApp groups with member counts for ERP searchable group dropdowns.
  - `POST /send` — sends attendance alerts to any `@g.us` group.
  - `GET /acks?ids=...` — live delivery acknowledgment tracking (`SUBMITTED` / `DELIVERED` / `READ`).
- **Auto-Reconnect & Background Queue Sync**:
  - Automatically reconnects on transient disconnects with exponential backoff.
  - When `ERP_WEBHOOK_URL` is configured, immediately notifies BridgeOne ERP upon reconnection (`CONNECTED`), pushes `MESSAGE_ACK` delivery confirmations, and runs a 30-second background queue tick while connected so eligible today's alerts process with zero browser tabs open.

## Local Run

```bash
cd whatsapp-gateway
npm install
cp .env.example .env   # set GATEWAY_TOKEN and optional ERP_WEBHOOK_URL
npm start
```

## 24/7 Cloud Deployment (Railway / Docker / VPS)

1. Deploy `whatsapp-gateway` using the included `Dockerfile` (Node 20 + Chromium).
2. Mount a **persistent volume** at `/app/.wwebjs_auth`.
3. Configure environment variables:
   - `GATEWAY_TOKEN` = `<strong-random-secret>`
   - `AUTH_DATA_PATH` = `/app/.wwebjs_auth`
   - `ERP_WEBHOOK_URL` = `https://<your-erp-domain>/api/configuration/gateways/attendance-notifications/gateway/webhook`
4. In BridgeOne ERP (**Vercel / Next.js env**), set:
   - `WHATSAPP_GATEWAY_URL` = `https://<your-gateway-domain>`
   - `WHATSAPP_GATEWAY_TOKEN` = `<same GATEWAY_TOKEN>`
   - *(Optional cloud fallback)* `WASENDER_API_KEY` = `<your-wasenderapi-key>` (and optionally `WHATSAPP_PROVIDER=wasender` if using WasenderAPI exclusively).
