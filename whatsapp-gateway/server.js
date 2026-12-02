require("dotenv").config();

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const express = require("express");
const { Client, LocalAuth } = require("whatsapp-web.js");
const qrcodeTerminal = require("qrcode-terminal");
const QRCode = require("qrcode");

function detectChromePath() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
  ];
  return candidates.find((p) => fs.existsSync(p));
}

const app = express();
app.use(express.json({ limit: "64kb" }));

const PORT = Number(process.env.PORT || 3100);
const HOST = process.env.HOST || "0.0.0.0";
const AUTH_DATA_PATH = path.resolve(process.env.AUTH_DATA_PATH || "./.wwebjs_auth");
const AUTH_CLIENT_ID = (process.env.AUTH_CLIENT_ID || "bridgeone").trim() || "bridgeone";
const TOKEN = (process.env.GATEWAY_TOKEN || "").trim();
const DEFAULT_GROUP_ID = (process.env.WHATSAPP_GROUP_ID || "").trim();
const ERP_WEBHOOK_URL = (process.env.ERP_WEBHOOK_URL || "").trim();
const AUTO_RECONNECT = process.env.AUTO_RECONNECT !== "false";
const MAX_RECONNECT_ATTEMPTS = Number(process.env.MAX_RECONNECT_ATTEMPTS || 10);
const QUEUE_TICK_MS = Math.max(10_000, Number(process.env.QUEUE_TICK_MS || 30_000));
const GROUPS_CACHE_TTL_MS = 15_000;

const ALLOWED_GROUPS = new Set(
  (process.env.WHATSAPP_ALLOWED_GROUPS || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.endsWith("@g.us")),
);

if (!TOKEN) {
  console.error("FATAL: GATEWAY_TOKEN is required in .env");
  process.exit(1);
}

const startedAt = Date.now();

/**
 * Gateway lifecycle state machine:
 * DISCONNECTED | INITIALIZING | QR_REQUIRED | AUTHENTICATING | CONNECTED | RECONNECTING | AUTH_FAILURE
 */
const status = {
  state: "DISCONNECTED",
  connected: false,
  authenticated: false,
  phone: null,
  pushname: null,
  platform: null,
  lastQr: null,
  lastQrDataUrl: null,
  lastQrAt: null,
  lastConnectedAt: null,
  lastDisconnectedAt: null,
  lastDisconnectReason: null,
  lastError: null,
  reconnectAttempts: 0,
  manualDisconnect: false,
  groupsCount: 0,
};

/** @type {Client | null} */
let client = null;
let lifecycleLock = Promise.resolve();
let reconnectTimer = null;
let groupsCache = { fetchedAt: 0, groups: [] };

/**
 * In-memory bounded delivery acknowledgment tracker (messageId -> ack info).
 * whatsapp-web.js ack levels: -1 error, 0 pending, 1 server (SUBMITTED), 2 device (DELIVERED), 3 read (READ), 4 played.
 */
const ackMap = new Map();
const MAX_ACK_ENTRIES = 1000;

function recordAck(messageId, ack) {
  if (!messageId) return;
  const label = ack >= 3 ? "READ" : ack === 2 ? "DELIVERED" : ack === 1 ? "SUBMITTED" : ack < 0 ? "ERROR" : "PENDING";
  ackMap.set(messageId, { ack, status: label, updatedAt: new Date().toISOString() });
  if (ackMap.size > MAX_ACK_ENTRIES) {
    const firstKey = ackMap.keys().next().value;
    if (firstKey) ackMap.delete(firstKey);
  }
}

function safeTokenEquals(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractBearer(req) {
  const header = String(req.headers.authorization || "");
  if (!header.startsWith("Bearer ")) return "";
  return header.slice(7).trim();
}

function requireAuth(req, res, next) {
  if (!safeTokenEquals(extractBearer(req), TOKEN)) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  return next();
}

function sessionFolderExists() {
  try {
    const sessionDir = path.join(AUTH_DATA_PATH, `session-${AUTH_CLIENT_ID}`);
    if (fs.existsSync(sessionDir) && fs.readdirSync(sessionDir).length > 0) return true;
    const legacyDir = path.join(AUTH_DATA_PATH, "session");
    return fs.existsSync(legacyDir) && fs.readdirSync(legacyDir).length > 0;
  } catch {
    return false;
  }
}

/**
 * Migrate legacy default `session` folder to `session-<AUTH_CLIENT_ID>` once if present,
 * so existing saved LocalAuth credentials keep working seamlessly across upgrades.
 */
function resolveAuthClientId() {
  const namedDir = path.join(AUTH_DATA_PATH, `session-${AUTH_CLIENT_ID}`);
  const legacyDir = path.join(AUTH_DATA_PATH, "session");
  if (!fs.existsSync(namedDir) && fs.existsSync(legacyDir)) {
    return undefined; // Keep using existing legacy LocalAuth default session folder without forcing re-scan!
  }
  return AUTH_CLIENT_ID;
}

function clearStaleChromiumLocks(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.name === "SingletonLock" || entry.name === "SingletonCookie" || entry.name === "SingletonSocket") {
      try {
        fs.rmSync(fullPath, { force: true });
        console.log(`[WhatsApp Gateway] Removed stale lock: ${fullPath}`);
      } catch (err) {
        console.warn(`[WhatsApp Gateway] Could not remove ${fullPath}:`, err.message);
      }
    } else if (entry.isDirectory()) {
      clearStaleChromiumLocks(fullPath);
    }
  }
}

function clearPersistedSession() {
  try {
    if (fs.existsSync(AUTH_DATA_PATH)) {
      fs.rmSync(AUTH_DATA_PATH, { recursive: true, force: true });
      console.log(`[WhatsApp Gateway] Cleared persisted auth session at ${AUTH_DATA_PATH}`);
    }
  } catch (err) {
    console.warn("[WhatsApp Gateway] Failed to clear auth directory:", err.message);
  }
}

async function notifyErpWebhook(payload) {
  if (!ERP_WEBHOOK_URL) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    await fetch(ERP_WEBHOOK_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    console.warn(`[WhatsApp Gateway] ERP webhook (${payload.event}) skipped:`, err.message);
  } finally {
    clearTimeout(timer);
  }
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleAutoReconnect(reason) {
  if (!AUTO_RECONNECT || status.manualDisconnect) return;
  if (String(reason || "").toUpperCase() === "LOGOUT") {
    status.state = "QR_REQUIRED";
    status.lastError = "Device was logged out from WhatsApp. Generate a new QR code to re-link.";
    return;
  }
  if (status.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    status.state = "DISCONNECTED";
    status.lastError = `Reconnect paused after ${MAX_RECONNECT_ATTEMPTS} failed attempts. Click Reconnect or Generate QR Code.`;
    return;
  }
  clearReconnectTimer();
  status.reconnectAttempts += 1;
  const delayMs = Math.min(60_000, 5_000 * Math.pow(2, Math.min(status.reconnectAttempts - 1, 4)));
  status.state = "RECONNECTING";
  console.log(`[WhatsApp Gateway] Scheduling reconnect attempt #${status.reconnectAttempts} in ${delayMs / 1000}s...`);
  reconnectTimer = setTimeout(() => {
    void startClient({ clearSession: false, reason: "auto-reconnect" });
  }, delayMs);
}

function buildHealthPayload() {
  return {
    state: status.state,
    connected: status.connected,
    authenticated: status.authenticated,
    phone: status.phone,
    pushname: status.pushname,
    platform: status.platform,
    qrPending: Boolean(status.lastQr) && !status.connected,
    lastQrAt: status.lastQrAt,
    lastConnectedAt: status.lastConnectedAt,
    lastDisconnectedAt: status.lastDisconnectedAt,
    lastDisconnectReason: status.lastDisconnectReason,
    lastError: status.lastError,
    reconnectAttempts: status.reconnectAttempts,
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    authStrategy: "LocalAuth",
    authDataPath: path.basename(AUTH_DATA_PATH),
    sessionPersisted: sessionFolderExists(),
    groupsCount: status.groupsCount,
  };
}

function withLifecycleLock(fn) {
  const next = lifecycleLock.then(fn, fn);
  lifecycleLock = next.catch(() => {});
  return next;
}

async function destroyCurrentClient({ logout = false } = {}) {
  clearReconnectTimer();
  const active = client;
  client = null;
  status.connected = false;
  status.authenticated = false;
  status.lastQr = null;
  status.lastQrDataUrl = null;
  status.lastQrAt = null;
  groupsCache = { fetchedAt: 0, groups: [] };

  if (active) {
    try {
      active.removeAllListeners();
    } catch {}
    if (logout) {
      try {
        await active.logout();
      } catch (err) {
        console.warn("[WhatsApp Gateway] Logout warning:", err.message);
      }
    }
    try {
      await active.destroy();
    } catch (err) {
      console.warn("[WhatsApp Gateway] Destroy warning:", err.message);
    }
  }
}

async function startClient({ clearSession = false, reason = "manual" } = {}) {
  return withLifecycleLock(async () => {
    console.log(`[WhatsApp Gateway] Starting client (reason=${reason}, clearSession=${clearSession})`);
    status.manualDisconnect = false;
    status.lastError = null;
    await destroyCurrentClient({ logout: false });

    if (clearSession) {
      clearPersistedSession();
      status.phone = null;
      status.pushname = null;
      status.platform = null;
      status.reconnectAttempts = 0;
    }

    fs.mkdirSync(AUTH_DATA_PATH, { recursive: true });
    clearStaleChromiumLocks(AUTH_DATA_PATH);

    status.state = "INITIALIZING";
    const resolvedClientId = resolveAuthClientId();
    const authOpts = resolvedClientId ? { clientId: resolvedClientId, dataPath: AUTH_DATA_PATH } : { dataPath: AUTH_DATA_PATH };

    const instance = new Client({
      authStrategy: new LocalAuth(authOpts),
      puppeteer: {
        headless: true,
        ...(detectChromePath() ? { executablePath: detectChromePath() } : {}),
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-accelerated-2d-canvas",
          "--no-first-run",
          "--disable-gpu",
        ],
      },
    });
    client = instance;

    instance.on("qr", async (qr) => {
      if (client !== instance) return;
      status.connected = false;
      status.authenticated = false;
      status.state = "QR_REQUIRED";
      status.lastQr = qr;
      status.lastQrAt = new Date().toISOString();
      status.lastError = null;
      try {
        status.lastQrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
      } catch (err) {
        console.error("[WhatsApp Gateway] QR data URL generation failed:", err.message);
      }
      console.log("\n[WhatsApp Gateway] QR Code generated. Scan inside BridgeOne ERP or terminal:\n");
      qrcodeTerminal.generate(qr, { small: true });
    });

    instance.on("authenticated", () => {
      if (client !== instance) return;
      status.authenticated = true;
      status.state = "AUTHENTICATING";
      status.lastQr = null;
      status.lastQrDataUrl = null;
      status.lastError = null;
      console.log("[WhatsApp Gateway] Session authenticated; synchronizing WhatsApp Web...");
    });

    instance.on("auth_failure", (msg) => {
      if (client !== instance) return;
      status.connected = false;
      status.authenticated = false;
      status.state = "AUTH_FAILURE";
      status.lastError = msg || "Authentication failed. Click Generate QR Code to re-link.";
      console.error("[WhatsApp Gateway] Auth failure:", msg);
    });

    instance.on("ready", async () => {
      if (client !== instance) return;
      status.connected = true;
      status.authenticated = true;
      status.state = "CONNECTED";
      status.lastQr = null;
      status.lastQrDataUrl = null;
      status.lastQrAt = null;
      status.lastConnectedAt = new Date().toISOString();
      status.lastError = null;
      status.reconnectAttempts = 0;
      status.phone = instance.info?.wid?.user || null;
      status.pushname = instance.info?.pushname || null;
      status.platform = instance.info?.platform || null;
      console.log(`[WhatsApp Gateway] Connected as ${status.phone || "unknown"} (${status.pushname || "WhatsApp"})`);

      try {
        const groups = await fetchGroupsInternal(true);
        console.log(`[WhatsApp Gateway] Loaded ${groups.length} WhatsApp group(s).`);
      } catch (err) {
        console.warn("[WhatsApp Gateway] Could not preload groups on ready:", err.message);
      }

      void notifyErpWebhook({ event: "CONNECTED", phone: status.phone });
    });

    instance.on("message_ack", (msg, ack) => {
      if (client !== instance) return;
      const messageId = msg?.id?._serialized || null;
      if (!messageId) return;
      recordAck(messageId, ack);
      if (ack >= 2) {
        void notifyErpWebhook({ event: "MESSAGE_ACK", messageId, ack });
      }
    });

    instance.on("disconnected", (disconnectReason) => {
      if (client !== instance) return;
      status.connected = false;
      status.authenticated = false;
      status.lastDisconnectedAt = new Date().toISOString();
      status.lastDisconnectReason = String(disconnectReason || "UNKNOWN");
      status.lastError = `Disconnected: ${status.lastDisconnectReason}`;
      console.warn("[WhatsApp Gateway] Disconnected:", disconnectReason);
      if (status.manualDisconnect) {
        status.state = "DISCONNECTED";
      } else {
        scheduleAutoReconnect(disconnectReason);
      }
    });

    instance.initialize().catch((err) => {
      if (client !== instance) return;
      status.connected = false;
      status.authenticated = false;
      status.state = "DISCONNECTED";
      status.lastError = err instanceof Error ? err.message : "Initialization failed";
      console.error("[WhatsApp Gateway] Client initialization failed:", err);
      scheduleAutoReconnect("INIT_FAILED");
    });

    return buildHealthPayload();
  });
}

async function fetchGroupsInternal(forceRefresh = false) {
  if (!status.connected || !client) {
    throw new Error("WhatsApp session is offline");
  }
  if (!forceRefresh && groupsCache.groups.length > 0 && Date.now() - groupsCache.fetchedAt < GROUPS_CACHE_TTL_MS) {
    return groupsCache.groups;
  }
  const chats = await client.getChats();
  const groups = chats
    .filter((c) => c.isGroup)
    .map((c) => ({
      id: c.id._serialized,
      name: c.name || c.id._serialized,
      participantCount: Array.isArray(c.participants) ? c.participants.length : null,
      isReadOnly: Boolean(c.isReadOnly),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  groupsCache = { fetchedAt: Date.now(), groups };
  status.groupsCount = groups.length;
  return groups;
}

// ─── Public Liveness Endpoint (no sensitive credentials exposed) ─────────────

app.get("/", (_req, res) => {
  res.json({
    ok: true,
    service: "bridgeone-whatsapp-gateway",
    state: status.state,
    connected: status.connected,
  });
});

// ─── Legacy Standalone Browser QR Page (token-protected) ─────────────────────

app.get("/qr", async (req, res) => {
  const token = String(req.query.token || "").trim();
  if (!safeTokenEquals(token, TOKEN) && !safeTokenEquals(extractBearer(req), TOKEN)) {
    return res.status(401).send("Unauthorized");
  }
  if (status.connected) {
    return res.send(
      `<!doctype html><html><body style="font-family:sans-serif;text-align:center;padding:40px"><h2>WhatsApp Connected (${status.phone || "Linked"})</h2><p>You can close this tab.</p></body></html>`,
    );
  }
  if (!status.lastQrDataUrl) {
    return res.send(
      `<!doctype html><html><head><meta http-equiv="refresh" content="3"></head><body style="font-family:sans-serif;text-align:center;padding:40px"><h3>Waiting for QR code (${status.state})...</h3><p>Auto-refreshing every 3 seconds.</p></body></html>`,
    );
  }
  return res.send(
    `<!doctype html><html><head><meta http-equiv="refresh" content="10"></head><body style="font-family:sans-serif;text-align:center;padding:40px;background:#fff"><h2>Scan with WhatsApp (Linked Devices)</h2><img src="${status.lastQrDataUrl}" alt="WhatsApp QR" style="border:1px solid #ddd;border-radius:8px" /><p style="color:#555">Page refreshes automatically every 10s until connected.</p></body></html>`,
  );
});

// ─── Authenticated Management & Messaging APIs ───────────────────────────────

app.get("/health", requireAuth, (_req, res) => {
  res.json(buildHealthPayload());
});

app.get("/status", requireAuth, (_req, res) => {
  res.json({
    ...buildHealthPayload(),
    qrDataUrl: status.connected ? null : status.lastQrDataUrl,
  });
});

app.get("/qr-json", requireAuth, (_req, res) => {
  res.json({
    state: status.state,
    connected: status.connected,
    phone: status.phone,
    qrPending: Boolean(status.lastQrDataUrl) && !status.connected,
    qrDataUrl: status.connected ? null : status.lastQrDataUrl,
    generatedAt: status.lastQrAt,
    error: status.lastError,
  });
});

app.post("/connect", requireAuth, async (_req, res) => {
  if (status.connected) {
    return res.json({ ok: true, message: "Already connected", ...buildHealthPayload() });
  }
  if (status.state === "INITIALIZING" || status.state === "AUTHENTICATING") {
    return res.json({ ok: true, message: "Connection already in progress", ...buildHealthPayload() });
  }
  const health = await startClient({ clearSession: false, reason: "api-connect" });
  return res.json({ ok: true, message: "Connecting with persisted session...", ...health });
});

app.post("/reconnect", requireAuth, async (_req, res) => {
  status.reconnectAttempts = 0;
  const health = await startClient({ clearSession: false, reason: "api-reconnect" });
  return res.json({ ok: true, message: "Reconnecting WhatsApp gateway...", ...health });
});

app.post("/generate-qr", requireAuth, async (req, res) => {
  const clearSession = req.body?.clearSession !== false;
  status.reconnectAttempts = 0;
  const health = await startClient({ clearSession, reason: "api-generate-qr" });
  return res.json({
    ok: true,
    message: clearSession
      ? "Cleared previous session and initializing fresh QR code..."
      : "Initializing QR code...",
    ...health,
  });
});

app.post("/disconnect", requireAuth, async (req, res) => {
  const logout = Boolean(req.body?.logout);
  await withLifecycleLock(async () => {
    status.manualDisconnect = true;
    status.lastDisconnectedAt = new Date().toISOString();
    status.lastDisconnectReason = logout ? "ADMIN_LOGOUT" : "ADMIN_DISCONNECT";
    await destroyCurrentClient({ logout });
    if (logout) {
      clearPersistedSession();
      status.phone = null;
      status.pushname = null;
      status.platform = null;
    }
    status.state = "DISCONNECTED";
    status.lastError = null;
  });
  return res.json({
    ok: true,
    message: logout ? "WhatsApp device unlinked and session cleared." : "WhatsApp gateway disconnected (saved session preserved).",
    ...buildHealthPayload(),
  });
});

app.get("/groups", requireAuth, async (req, res) => {
  if (!status.connected) {
    return res.status(503).json({ error: "WhatsApp session is offline" });
  }
  try {
    const force = req.query.refresh === "1" || req.query.refresh === "true";
    const groups = await fetchGroupsInternal(force);
    res.json({ groups });
  } catch (err) {
    console.error("[WhatsApp Gateway] Failed to list groups:", err.message);
    res.status(502).json({ error: "Failed to fetch WhatsApp groups" });
  }
});

app.post("/join-invite", requireAuth, async (req, res) => {
  if (!status.connected || !client) {
    return res.status(503).json({ error: "WhatsApp session is offline" });
  }
  const raw = String(req.body?.invite || process.env.WHATSAPP_INVITE_CODE || "").trim();
  const code = raw.replace(/^https?:\/\/chat\.whatsapp\.com\//i, "").split("?")[0].trim();
  if (!code) {
    return res.status(400).json({ error: "Invite code or URL is required" });
  }
  try {
    const groupId = await client.acceptInvite(code);
    groupsCache = { fetchedAt: 0, groups: [] };
    res.json({ joined: true, groupId });
  } catch (err) {
    console.error("[WhatsApp Gateway] Invite accept failed:", err.message);
    res.status(502).json({ error: err.message || "Failed to join group" });
  }
});

app.post("/send", requireAuth, async (req, res) => {
  if (!status.connected || !client) {
    return res.status(503).json({ error: "WhatsApp offline" });
  }

  const targetGroupId = String(req.body?.groupId || DEFAULT_GROUP_ID || "").trim();
  if (!targetGroupId || !targetGroupId.endsWith("@g.us")) {
    return res.status(400).json({ error: "Valid WhatsApp groupId (@g.us) is required" });
  }

  if (ALLOWED_GROUPS.size > 0 && !ALLOWED_GROUPS.has(targetGroupId)) {
    return res.status(403).json({ error: "Target group is not in WHATSAPP_ALLOWED_GROUPS" });
  }

  const message = req.body?.message;
  if (typeof message !== "string" || !message.trim() || message.length > 2000) {
    return res.status(400).json({ error: "Invalid message" });
  }

  try {
    const sent = await client.sendMessage(targetGroupId, message, { sendSeen: false });
    const messageId = sent?.id?._serialized || null;
    if (messageId) recordAck(messageId, sent?.ack ?? 1);
    res.json({
      accepted: true,
      messageId,
      deliveryStatus: "SUBMITTED",
    });
  } catch (err) {
    console.error("[WhatsApp Gateway] Message send failed:", err.message);
    res.status(502).json({ error: err.message || "Send failed" });
  }
});

app.get("/acks", requireAuth, (req, res) => {
  const raw = String(req.query.ids || "").trim();
  const ids = raw ? raw.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 100) : [];
  const acks = {};
  for (const id of ids) {
    if (ackMap.has(id)) acks[id] = ackMap.get(id);
  }
  res.json({ acks });
});

// ─── Background Queue Sweeper Trigger (independent of any browser session) ───

const queueTicker = setInterval(() => {
  if (status.connected && ERP_WEBHOOK_URL) {
    void notifyErpWebhook({ event: "TICK" });
  }
}, QUEUE_TICK_MS);
queueTicker.unref?.();

const server = app.listen(PORT, HOST, () => {
  console.log(`[WhatsApp Gateway] Listening on http://${HOST}:${PORT}`);
  console.log(`[WhatsApp Gateway] Auth data path: ${AUTH_DATA_PATH} (persisted=${sessionFolderExists()})`);
});

async function shutdown() {
  console.log("\n[WhatsApp Gateway] Shutting down...");
  clearInterval(queueTicker);
  clearReconnectTimer();
  server.close();
  await destroyCurrentClient({ logout: false });
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

void startClient({ clearSession: false, reason: "startup" });
