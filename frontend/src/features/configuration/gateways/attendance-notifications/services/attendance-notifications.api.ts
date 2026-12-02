import { apiRequest } from "@/lib/api/client";
import type { NotificationSettingInput } from "../schemas/attendance-notification.schema";

export interface NotificationRouteDto {
  id: string;
  officeId: string | null;
  officeName: string | null;
  department: string | null;
  whatsappGroupId: string;
  whatsappGroupName: string | null;
  isActive: boolean;
}

export interface NotificationSettingsDto {
  id: string | null;
  enabled: boolean;
  notifyCheckIn: boolean;
  notifyLate: boolean;
  notifyCheckOut: boolean;
  whatsappGroupId: string | null;
  whatsappGroupName: string | null;
  departmentFilter: string | null;
  messageTemplate: string;
  checkInTemplate: string;
  lateTemplate: string;
  checkOutTemplate: string;
  maxRetryAttempts: number;
  maxNotificationAgeMinutes: number;
  updatedBy: string | null;
  updatedAt: string | null;
  routes: NotificationRouteDto[];
}

export interface GatewayHealthDto {
  provider: "wwebjs" | "wasender" | "none";
  configured: boolean;
  connected: boolean;
  authenticated: boolean;
  state:
    | "DISCONNECTED"
    | "INITIALIZING"
    | "QR_REQUIRED"
    | "AUTHENTICATING"
    | "CONNECTED"
    | "RECONNECTING"
    | "AUTH_FAILURE"
    | "UNCONFIGURED";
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

export interface GatewayGroupDto {
  id: string;
  name: string;
  participantCount?: number | null;
  isReadOnly?: boolean;
}

export interface NotificationOutboxRow {
  id: string;
  employeeCode: string;
  employeeName: string;
  designation: string | null;
  department: string | null;
  officeId: string | null;
  officeName: string | null;
  shiftName: string | null;
  lateMinutes: number;
  attendanceDate: string;
  eventType: string;
  attendanceStatus: string;
  punchTime: string;
  groupId: string;
  groupName: string | null;
  messageText: string;
  status: string;
  attempts: number;
  gatewayMessageId: string | null;
  lastError: string | null;
  nextRetryAt: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  expiredAt: string | null;
  createdAt: string;
}

export interface NotificationDashboardDto {
  settings: NotificationSettingsDto;
  gateway: GatewayHealthDto;
  groups: GatewayGroupDto[];
  summary: {
    pending: number;
    processing: number;
    sent: number;
    delivered: number;
    failed: number;
    expired: number;
    skipped: number;
    todayPending: number;
  };
  logs: NotificationOutboxRow[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  filterOptions: {
    offices: Array<{ id: string; name: string }>;
    departments: string[];
  };
}

export interface DashboardFilterParams {
  dateFrom?: string;
  dateTo?: string;
  officeId?: string;
  department?: string;
  status?: string;
  eventType?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

const BASE = "/api/configuration/gateways/attendance-notifications";
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

function buildQuery(params: DashboardFilterParams = {}): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      sp.set(k, String(v).trim());
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

export const attendanceNotificationsApi = {
  dashboard: (params: DashboardFilterParams = {}) =>
    apiRequest<NotificationDashboardDto>(`${BASE}${buildQuery(params)}`),
  saveSettings: (body: NotificationSettingInput) =>
    apiRequest<NotificationSettingsDto>(BASE, json("PUT", body)),
  gatewayStatus: () => apiRequest<GatewayHealthDto>(`${BASE}/gateway/status`),
  gatewayAction: (action: "connect" | "reconnect" | "generate_qr" | "disconnect" | "logout") =>
    apiRequest<{ ok: boolean; message: string; health: GatewayHealthDto }>(`${BASE}/gateway/action`, json("POST", { action })),
  gatewayGroups: (refresh = false) =>
    apiRequest<{ groups: GatewayGroupDto[] }>(`${BASE}/gateway/groups${refresh ? "?refresh=1" : ""}`),
  sendTest: (body: { groupId?: string | null; eventType?: "CHECK_IN" | "LATE" | "CHECK_OUT"; message?: string }) =>
    apiRequest<{ accepted: boolean; messageId: string | null }>(`${BASE}/test`, json("POST", body)),
  processQueue: () =>
    apiRequest<{ sent: number; failed: number; expired: number; paused: boolean; reason?: string }>(`${BASE}/process`, json("POST", {})),
  expireStale: () => apiRequest<{ expired: number }>(`${BASE}/outbox/expire-stale`, json("POST", {})),
  retryItem: (id: string, force = false) =>
    apiRequest<NotificationOutboxRow>(`${BASE}/outbox/${id}/retry`, json("POST", { force })),
};
