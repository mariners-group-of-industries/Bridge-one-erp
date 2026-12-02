import crypto from "crypto";

export type GatewayProvider = "wwebjs" | "wasender" | "none";

export type GatewayState =
  | "DISCONNECTED"
  | "INITIALIZING"
  | "QR_REQUIRED"
  | "AUTHENTICATING"
  | "CONNECTED"
  | "RECONNECTING"
  | "AUTH_FAILURE"
  | "UNCONFIGURED";

export interface GatewayHealth {
  provider: GatewayProvider;
  configured: boolean;
  connected: boolean;
  authenticated: boolean;
  state: GatewayState;
  phone: string | null;
  pushname: string | null;
  platform: string | null;
  qrPending: boolean;
  qrDataUrl: string | null;
  lastQrAt: string | null;
  lastConnectedAt: string | null;
  lastDisconnectedAt: string | null;
  lastDisconnectReason: string | null;
  reconnectAttempts: number;
  uptimeSeconds: number | null;
  authStrategy: string | null;
  sessionPersisted: boolean;
  groupsCount: number;
  supportsQrControls: boolean;
  wwebjsConfigured: boolean;
  wasenderConfigured: boolean;
  error?: string;
}

export interface GatewayGroup {
  id: string;
  name: string;
  participantCount?: number | null;
  isReadOnly?: boolean;
}

export interface GatewaySendResult {
  accepted: boolean;
  messageId: string | null;
  deliveryStatus: "SUBMITTED" | "DELIVERED";
}

export interface GatewayAckInfo {
  ack: number;
  status: string;
  updatedAt: string;
}

export class GatewayOfflineError extends Error {
  readonly offline = true;
  constructor(message: string) {
    super(message);
    this.name = "GatewayOfflineError";
  }
}

export class GatewayRateLimitError extends Error {
  readonly retryAfterSec: number;
  constructor(message: string, retryAfterSec = 65) {
    super(message);
    this.name = "GatewayRateLimitError";
    this.retryAfterSec = retryAfterSec;
  }
}

const WASENDER_BASE_URL = (process.env.WASENDER_BASE_URL || "https://www.wasenderapi.com/api").trim().replace(/\/+$/, "");

function wwebjsConfig(): { url: string; token: string } | null {
  const url = (process.env.WHATSAPP_GATEWAY_URL || "").trim().replace(/\/+$/, "");
  const token = (process.env.WHATSAPP_GATEWAY_TOKEN || "").trim();
  if (!url || !token) return null;
  return { url, token };
}

function wasenderConfig(): { apiKey: string; baseUrl: string } | null {
  const apiKey = (process.env.WASENDER_API_KEY || "").trim();
  if (!apiKey) return null;
  return { apiKey, baseUrl: WASENDER_BASE_URL };
}

function preferredProvider(): "wwebjs" | "wasender" | "auto" {
  const raw = (process.env.WHATSAPP_PROVIDER || "auto").trim().toLowerCase();
  if (raw === "wwebjs" || raw === "wasender") return raw;
  return "auto";
}

export function verifyGatewayBearerToken(authHeader: string | null): boolean {
  const cfg = wwebjsConfig();
  if (!cfg || !authHeader || !authHeader.startsWith("Bearer ")) return false;
  const supplied = authHeader.slice(7).trim();
  const a = Buffer.from(supplied, "utf8");
  const b = Buffer.from(cfg.token, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function rawFetchJson<T>(url: string, token: string, init: RequestInit = {}, timeoutMs = 6000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(init.headers || {}),
      },
      signal: controller.signal,
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 429) {
      const retryHeader = Number(res.headers.get("retry-after") || body.retry_after || 65);
      throw new GatewayRateLimitError(
        String(body.message || body.error || "WhatsApp provider rate limit reached. Retrying automatically."),
        Number.isFinite(retryHeader) && retryHeader > 0 ? retryHeader : 65,
      );
    }
    if (res.status === 503) {
      throw new GatewayOfflineError(String(body.error || body.message || "WhatsApp offline"));
    }
    if (!res.ok) {
      const msg = String(body.error || body.message || `Gateway responded with HTTP ${res.status}`);
      if (/offline|not connected|disconnected|qr/i.test(msg)) {
        throw new GatewayOfflineError(msg);
      }
      throw new Error(msg);
    }
    return body as T;
  } catch (err) {
    if (err instanceof GatewayOfflineError || err instanceof GatewayRateLimitError) throw err;
    const msg = err instanceof Error ? err.message : "Gateway unreachable";
    if (/abort|econnrefused|fetch failed|network|timeout/i.test(msg)) {
      throw new GatewayOfflineError(`Gateway unreachable: ${msg}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function wwebjsHealth(includeQr = false): Promise<GatewayHealth> {
  const cfg = wwebjsConfig();
  const hasWasender = Boolean(wasenderConfig());
  if (!cfg) {
    return {
      provider: "none",
      configured: false,
      connected: false,
      authenticated: false,
      state: "UNCONFIGURED",
      phone: null,
      pushname: null,
      platform: null,
      qrPending: false,
      qrDataUrl: null,
      lastQrAt: null,
      lastConnectedAt: null,
      lastDisconnectedAt: null,
      lastDisconnectReason: null,
      reconnectAttempts: 0,
      uptimeSeconds: null,
      authStrategy: null,
      sessionPersisted: false,
      groupsCount: 0,
      supportsQrControls: false,
      wwebjsConfigured: false,
      wasenderConfigured: hasWasender,
    };
  }
  try {
    const endpoint = includeQr ? "/status" : "/health";
    const data = await rawFetchJson<Record<string, unknown>>(`${cfg.url}${endpoint}`, cfg.token, {}, 4000);
    const connected = Boolean(data.connected);
    const qrPending = Boolean(data.qrPending) && !connected;
    const rawState = typeof data.state === "string" ? (data.state as GatewayState) : connected ? "CONNECTED" : qrPending ? "QR_REQUIRED" : "DISCONNECTED";
    return {
      provider: "wwebjs",
      configured: true,
      connected,
      authenticated: Boolean(data.authenticated ?? connected),
      state: rawState,
      phone: typeof data.phone === "string" ? data.phone : null,
      pushname: typeof data.pushname === "string" ? data.pushname : null,
      platform: typeof data.platform === "string" ? data.platform : null,
      qrPending,
      qrDataUrl: typeof data.qrDataUrl === "string" ? data.qrDataUrl : null,
      lastQrAt: typeof data.lastQrAt === "string" ? data.lastQrAt : null,
      lastConnectedAt: typeof data.lastConnectedAt === "string" ? data.lastConnectedAt : null,
      lastDisconnectedAt: typeof data.lastDisconnectedAt === "string" ? data.lastDisconnectedAt : null,
      lastDisconnectReason: typeof data.lastDisconnectReason === "string" ? data.lastDisconnectReason : null,
      reconnectAttempts: typeof data.reconnectAttempts === "number" ? data.reconnectAttempts : 0,
      uptimeSeconds: typeof data.uptimeSeconds === "number" ? data.uptimeSeconds : null,
      authStrategy: typeof data.authStrategy === "string" ? data.authStrategy : "LocalAuth",
      sessionPersisted: Boolean(data.sessionPersisted),
      groupsCount: typeof data.groupsCount === "number" ? data.groupsCount : 0,
      supportsQrControls: true,
      wwebjsConfigured: true,
      wasenderConfigured: hasWasender,
      ...(typeof data.lastError === "string" && data.lastError ? { error: data.lastError } : {}),
    };
  } catch (err) {
    return {
      provider: "wwebjs",
      configured: true,
      connected: false,
      authenticated: false,
      state: "DISCONNECTED",
      phone: null,
      pushname: null,
      platform: null,
      qrPending: false,
      qrDataUrl: null,
      lastQrAt: null,
      lastConnectedAt: null,
      lastDisconnectedAt: null,
      lastDisconnectReason: null,
      reconnectAttempts: 0,
      uptimeSeconds: null,
      authStrategy: "LocalAuth",
      sessionPersisted: false,
      groupsCount: 0,
      supportsQrControls: true,
      wwebjsConfigured: true,
      wasenderConfigured: hasWasender,
      error: err instanceof Error ? err.message : "Gateway unreachable",
    };
  }
}

async function wasenderHealth(): Promise<GatewayHealth> {
  const cfg = wasenderConfig();
  const hasWwebjs = Boolean(wwebjsConfig());
  if (!cfg) {
    return {
      provider: "none",
      configured: false,
      connected: false,
      authenticated: false,
      state: "UNCONFIGURED",
      phone: null,
      pushname: null,
      platform: null,
      qrPending: false,
      qrDataUrl: null,
      lastQrAt: null,
      lastConnectedAt: null,
      lastDisconnectedAt: null,
      lastDisconnectReason: null,
      reconnectAttempts: 0,
      uptimeSeconds: null,
      authStrategy: null,
      sessionPersisted: false,
      groupsCount: 0,
      supportsQrControls: false,
      wwebjsConfigured: hasWwebjs,
      wasenderConfigured: false,
    };
  }
  try {
    const data = await rawFetchJson<{ status?: string; phone?: string; data?: { status?: string; phone?: string } }>(
      `${cfg.baseUrl}/status`,
      cfg.apiKey,
      {},
      5000,
    );
    const st = String(data.status || data.data?.status || "").toLowerCase();
    const connected = st === "connected" || st === "open" || st === "ready";
    const qrPending = st === "need_scan" || st === "qr_required";
    return {
      provider: "wasender",
      configured: true,
      connected,
      authenticated: connected,
      state: connected ? "CONNECTED" : qrPending ? "QR_REQUIRED" : st === "connecting" ? "INITIALIZING" : "DISCONNECTED",
      phone: data.phone || data.data?.phone || null,
      pushname: "WasenderAPI Cloud Session",
      platform: "wasenderapi.com",
      qrPending,
      qrDataUrl: null,
      lastQrAt: null,
      lastConnectedAt: null,
      lastDisconnectedAt: null,
      lastDisconnectReason: null,
      reconnectAttempts: 0,
      uptimeSeconds: null,
      authStrategy: "Managed Cloud Session",
      sessionPersisted: connected,
      groupsCount: 0,
      supportsQrControls: false,
      wwebjsConfigured: hasWwebjs,
      wasenderConfigured: true,
    };
  } catch (err) {
    return {
      provider: "wasender",
      configured: true,
      connected: false,
      authenticated: false,
      state: "DISCONNECTED",
      phone: null,
      pushname: null,
      platform: null,
      qrPending: false,
      qrDataUrl: null,
      lastQrAt: null,
      lastConnectedAt: null,
      lastDisconnectedAt: null,
      lastDisconnectReason: null,
      reconnectAttempts: 0,
      uptimeSeconds: null,
      authStrategy: "Managed Cloud Session",
      sessionPersisted: false,
      groupsCount: 0,
      supportsQrControls: false,
      wwebjsConfigured: hasWwebjs,
      wasenderConfigured: true,
      error: err instanceof Error ? err.message : "WasenderAPI unreachable",
    };
  }
}

export async function getGatewayHealth(includeQr = false): Promise<GatewayHealth> {
  const pref = preferredProvider();
  const hasWwebjs = Boolean(wwebjsConfig());
  const hasWasender = Boolean(wasenderConfig());

  if (pref === "wasender") return wasenderHealth();
  if (pref === "wwebjs") return wwebjsHealth(includeQr);

  // Auto mode: prefer self-hosted wwebjs when configured & reachable; fall back to WasenderAPI when wwebjs is not configured or unreachable.
  if (hasWwebjs) {
    const local = await wwebjsHealth(includeQr);
    if (local.connected || local.qrPending || local.state === "INITIALIZING" || local.state === "AUTHENTICATING" || local.state === "RECONNECTING" || !hasWasender) {
      return local;
    }
    const cloud = await wasenderHealth();
    if (cloud.connected) return cloud;
    return local;
  }
  if (hasWasender) return wasenderHealth();
  return wwebjsHealth(false);
}

export async function getGatewayQr() {
  const cfg = wwebjsConfig();
  if (!cfg) {
    const cloud = await wasenderHealth();
    return {
      provider: cloud.provider,
      state: cloud.state,
      connected: cloud.connected,
      phone: cloud.phone,
      qrPending: cloud.qrPending,
      qrDataUrl: null,
      generatedAt: null,
      error: cloud.configured ? "QR scanning is managed in your WasenderAPI dashboard." : "WhatsApp gateway is not configured.",
    };
  }
  const data = await rawFetchJson<{
    state?: GatewayState;
    connected?: boolean;
    phone?: string | null;
    qrPending?: boolean;
    qrDataUrl?: string | null;
    generatedAt?: string | null;
    error?: string | null;
  }>(`${cfg.url}/qr-json`, cfg.token, {}, 5000);
  return {
    provider: "wwebjs" as const,
    state: data.state ?? (data.connected ? "CONNECTED" : data.qrPending ? "QR_REQUIRED" : "DISCONNECTED"),
    connected: Boolean(data.connected),
    phone: data.phone ?? null,
    qrPending: Boolean(data.qrPending),
    qrDataUrl: data.qrDataUrl ?? null,
    generatedAt: data.generatedAt ?? null,
    error: data.error ?? null,
  };
}

export async function performGatewayAction(
  action: "connect" | "reconnect" | "generate_qr" | "disconnect" | "logout",
): Promise<{ ok: boolean; message: string; health: GatewayHealth }> {
  const cfg = wwebjsConfig();
  if (!cfg) {
    throw new Error("Self-hosted whatsapp-web.js gateway (WHATSAPP_GATEWAY_URL / WHATSAPP_GATEWAY_TOKEN) is required for lifecycle controls.");
  }

  const endpointMap: Record<typeof action, { path: string; body?: Record<string, unknown> }> = {
    connect: { path: "/connect" },
    reconnect: { path: "/reconnect" },
    generate_qr: { path: "/generate-qr", body: { clearSession: true } },
    disconnect: { path: "/disconnect", body: { logout: false } },
    logout: { path: "/disconnect", body: { logout: true } },
  };

  const target = endpointMap[action];
  const res = await rawFetchJson<Record<string, unknown>>(
    `${cfg.url}${target.path}`,
    cfg.token,
    {
      method: "POST",
      body: JSON.stringify(target.body ?? {}),
    },
    15000,
  );
  const health = await wwebjsHealth(true);
  return {
    ok: Boolean(res.ok ?? true),
    message: typeof res.message === "string" ? res.message : `Gateway action "${action}" completed.`,
    health,
  };
}

export async function listGatewayGroups(forceRefresh = false): Promise<GatewayGroup[]> {
  const pref = preferredProvider();
  const wCfg = wwebjsConfig();
  const cCfg = wasenderConfig();

  const fetchWwebjs = async () => {
    if (!wCfg) throw new GatewayOfflineError("WhatsApp gateway not configured");
    const suffix = forceRefresh ? "?refresh=1" : "";
    const data = await rawFetchJson<{ groups?: GatewayGroup[] }>(`${wCfg.url}/groups${suffix}`, wCfg.token, {}, 8000);
    return Array.isArray(data.groups) ? data.groups : [];
  };

  const fetchWasender = async () => {
    if (!cCfg) throw new GatewayOfflineError("WasenderAPI not configured");
    const data = await rawFetchJson<{ data?: Array<{ id?: string; jid?: string; name?: string }> }>(
      `${cCfg.baseUrl}/groups`,
      cCfg.apiKey,
      {},
      10000,
    );
    const items = Array.isArray(data.data) ? data.data : [];
    return items
      .map((g) => ({
        id: String(g.id || g.jid || "").trim(),
        name: String(g.name || g.id || g.jid || "").trim(),
      }))
      .filter((g) => g.id.endsWith("@g.us"))
      .sort((a, b) => a.name.localeCompare(b.name));
  };

  if (pref === "wasender") return fetchWasender();
  if (pref === "wwebjs") return fetchWwebjs();

  if (wCfg) {
    try {
      return await fetchWwebjs();
    } catch {
      if (cCfg) return fetchWasender();
      throw new GatewayOfflineError("WhatsApp gateway is offline");
    }
  }
  if (cCfg) return fetchWasender();
  return [];
}

export async function sendGatewayMessage(groupId: string, message: string): Promise<GatewaySendResult> {
  const pref = preferredProvider();
  const wCfg = wwebjsConfig();
  const cCfg = wasenderConfig();

  const sendViaWwebjs = async (): Promise<GatewaySendResult> => {
    if (!wCfg) throw new GatewayOfflineError("WhatsApp gateway is not configured.");
    const data = await rawFetchJson<{ accepted?: boolean; messageId?: string | null; deliveryStatus?: string }>(
      `${wCfg.url}/send`,
      wCfg.token,
      { method: "POST", body: JSON.stringify({ groupId, message }) },
      15000,
    );
    return {
      accepted: Boolean(data.accepted),
      messageId: data.messageId ?? null,
      deliveryStatus: data.deliveryStatus === "DELIVERED" ? "DELIVERED" : "SUBMITTED",
    };
  };

  const sendViaWasender = async (): Promise<GatewaySendResult> => {
    if (!cCfg) throw new GatewayOfflineError("WasenderAPI is not configured.");
    const data = await rawFetchJson<{ success?: boolean; data?: { msgId?: string | number; status?: string } }>(
      `${cCfg.baseUrl}/send-message`,
      cCfg.apiKey,
      { method: "POST", body: JSON.stringify({ to: groupId, text: message }) },
      15000,
    );
    return {
      accepted: Boolean(data.success ?? true),
      messageId: data.data?.msgId != null ? `wasender:${String(data.data.msgId)}` : null,
      deliveryStatus: "SUBMITTED",
    };
  };

  if (pref === "wasender") return sendViaWasender();
  if (pref === "wwebjs") return sendViaWwebjs();

  if (wCfg) {
    try {
      return await sendViaWwebjs();
    } catch (err) {
      if (err instanceof GatewayOfflineError && cCfg) {
        return sendViaWasender();
      }
      throw err;
    }
  }
  if (cCfg) return sendViaWasender();
  throw new GatewayOfflineError("WhatsApp gateway is not configured (WHATSAPP_GATEWAY_URL / WHATSAPP_GATEWAY_TOKEN or WASENDER_API_KEY missing).");
}

export async function getGatewayAcks(messageIds: string[]): Promise<Record<string, GatewayAckInfo>> {
  const cfg = wwebjsConfig();
  if (!cfg || messageIds.length === 0) return {};
  const validIds = messageIds.filter((id) => id && !id.startsWith("wasender:")).slice(0, 80);
  if (validIds.length === 0) return {};
  try {
    const query = encodeURIComponent(validIds.join(","));
    const data = await rawFetchJson<{ acks?: Record<string, GatewayAckInfo> }>(`${cfg.url}/acks?ids=${query}`, cfg.token, {}, 4000);
    return data.acks ?? {};
  } catch {
    return {};
  }
}
