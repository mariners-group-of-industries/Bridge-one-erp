"use client";

import {
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  Clock,
  Eye,
  Filter,
  Loader2,
  LogOut,
  MessageSquare,
  PauseCircle,
  Play,
  Plug,
  Plus,
  PowerOff,
  QrCode,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { ModalDialog } from "@/components/purchase/ModalDialog";
import { Button } from "@/components/ui/button";
import { Card, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { entityMasterDataBreadcrumbs } from "@/features/configuration/entity-master-data/breadcrumbs";
import { Checkbox, Field, FormGrid, Input, Select } from "@/features/configuration/entity-master-data/employee/components/kit";
import { gatewaysPaths } from "../../paths";
import {
  DEFAULT_CHECK_IN_TEMPLATE,
  DEFAULT_CHECK_OUT_TEMPLATE,
  DEFAULT_LATE_TEMPLATE,
  type NotificationRouteInput,
  type NotificationSettingInput,
} from "../schemas/attendance-notification.schema";
import {
  attendanceNotificationsApi,
  type DashboardFilterParams,
  type GatewayGroupDto,
  type GatewayHealthDto,
  type NotificationOutboxRow,
} from "../services/attendance-notifications.api";
import { GroupSearchSelect } from "./GroupSearchSelect";

const BREADCRUMBS = entityMasterDataBreadcrumbs(gatewaysPaths.attendanceNotifications);

const TEMPLATE_VARIABLES = [
  "{employee_name}",
  "{employee_id}",
  "{designation}",
  "{department}",
  "{office}",
  "{shift}",
  "{date}",
  "{time}",
  "{late_duration}",
  "{status}",
] as const;

const statusBadge = (status: string) => {
  switch (status) {
    case "DELIVERED":
      return "bg-success/15 text-success border-success/40";
    case "SENT":
      return "bg-accent/10 text-accent border-accent/30";
    case "FAILED":
      return "bg-danger/10 text-danger border-danger/30";
    case "EXPIRED":
    case "SKIPPED":
      return "bg-control text-ink-muted border-line";
    case "PROCESSING":
      return "bg-accent/10 text-accent border-accent/30";
    default:
      return "bg-warning/10 text-warning border-warning/30";
  }
};

const gatewayStateBadge = (state: GatewayHealthDto["state"]) => {
  switch (state) {
    case "CONNECTED":
      return { label: "Connected", cls: "bg-success/15 text-success border-success/30" };
    case "QR_REQUIRED":
      return { label: "QR Scan Required", cls: "bg-warning/15 text-warning border-warning/30" };
    case "INITIALIZING":
    case "AUTHENTICATING":
    case "RECONNECTING":
      return { label: state.replace(/_/g, " "), cls: "bg-accent/10 text-accent border-accent/30" };
    case "AUTH_FAILURE":
      return { label: "Auth Failure", cls: "bg-danger/10 text-danger border-danger/30" };
    case "UNCONFIGURED":
      return { label: "Not Configured", cls: "bg-control text-ink-muted border-line" };
    default:
      return { label: "Disconnected", cls: "bg-danger/10 text-danger border-danger/30" };
  }
};

const formatStamp = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-GB", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    })
    : "—";

const formatUptime = (sec: number | null) => {
  if (sec == null) return "—";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec % 60}s`;
  return `${sec}s`;
};

const formatLate = (mins: number) => {
  if (!mins || mins <= 0) return "0 min";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, "0")}m`;
};

function renderWhatsAppRichText(text: string) {
  const parts = text.split(/(\*[^*\n]+\*|_[^_\n]+_)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <strong key={idx} className="font-bold text-ink">
          {part.slice(1, -1)}
        </strong>
      );
    }
    if (part.startsWith("_") && part.endsWith("_") && part.length > 2) {
      return (
        <em key={idx} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function renderPreview(template: string, tab: "CHECK_IN" | "LATE" | "CHECK_OUT"): string {
  const status = tab === "CHECK_OUT" ? "Checked Out" : tab === "LATE" ? "Late" : "Present";
  const time = tab === "CHECK_OUT" ? "05:35 PM" : tab === "LATE" ? "09:43 AM" : "08:58 AM";
  const lateDuration = tab === "LATE" ? "18 min" : "0 min";
  return template
    .replaceAll("{employee_name}", "Md. Mizanur Rahman")
    .replaceAll("{name}", "Md. Mizanur Rahman")
    .replaceAll("{employee_id}", "EMP-101")
    .replaceAll("{id}", "EMP-101")
    .replaceAll("{designation}", "Assistant Manager, Supply Chain")
    .replaceAll("{department}", "Supply Chain")
    .replaceAll("{office}", "MBB_PLC-HO")
    .replaceAll("{shift}", "General Shift (GS)")
    .replaceAll("{date}", "02-12-2026")
    .replaceAll("{time}", time)
    .replaceAll("{attendance_time}", time)
    .replaceAll("{datetime}", `02-12-2026 at ${time}`)
    .replaceAll("{status}", status)
    .replaceAll("{late_duration}", lateDuration);
}

export function AttendanceNotificationsView() {
  const toast = useToast();

  // Log filters
  const [filters, setFilters] = useState<DashboardFilterParams>({ page: 1, pageSize: 25 });
  const queryKey = useMemo(() => `attendance-notifications:${JSON.stringify(filters)}`, [filters]);
  const res = useResource(queryKey, () => attendanceNotificationsApi.dashboard(filters));

  // Real-time gateway override & groups cache
  const [liveGateway, setLiveGateway] = useState<GatewayHealthDto | null>(null);
  const [liveGroups, setLiveGroups] = useState<GatewayGroupDto[] | null>(null);
  const [refreshingGroups, setRefreshingGroups] = useState(false);
  const [gwBusy, setGwBusy] = useState<string | null>(null);

  // Settings draft
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testEvent, setTestEvent] = useState<"CHECK_IN" | "LATE" | "CHECK_OUT">("LATE");
  const [processing, setProcessing] = useState(false);
  const [expiring, setExpiring] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [templateTab, setTemplateTab] = useState<"CHECK_IN" | "LATE" | "CHECK_OUT">("CHECK_IN");
  const [draft, setDraft] = useState<Partial<NotificationSettingInput>>({});
  const [viewRow, setViewRow] = useState<NotificationOutboxRow | null>(null);

  const gateway = liveGateway ?? res.data?.gateway ?? null;
  const groups = liveGroups ?? res.data?.groups ?? [];
  const server = res.data?.settings;

  const pollGatewayStatus = useCallback(async (silent = true) => {
    try {
      const next = await attendanceNotificationsApi.gatewayStatus();
      setLiveGateway((prev) => {
        if (prev && !prev.connected && next.connected) {
          void attendanceNotificationsApi
            .gatewayGroups(true)
            .then(({ groups: g }) => setLiveGroups(g))
            .catch(() => { });
          res.reload();
        }
        return next;
      });
    } catch (err) {
      if (!silent) toast.error(errorMessage(err));
    }
  }, [res, toast]);

  // Real-time polling: fast (3s) when awaiting QR scan / connecting, gentle (20s) when steady
  useEffect(() => {
    if (!gateway?.configured) return;
    const fast =
      gateway.state === "QR_REQUIRED" ||
      gateway.state === "INITIALIZING" ||
      gateway.state === "AUTHENTICATING" ||
      gateway.state === "RECONNECTING";
    const intervalMs = fast ? 3000 : 20_000;
    const id = window.setInterval(() => {
      void pollGatewayStatus(true);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [gateway?.configured, gateway?.state, pollGatewayStatus]);

  const form: NotificationSettingInput = {
    enabled: draft.enabled ?? server?.enabled ?? false,
    notifyCheckIn: draft.notifyCheckIn ?? server?.notifyCheckIn ?? true,
    notifyLate: draft.notifyLate ?? server?.notifyLate ?? true,
    notifyCheckOut: draft.notifyCheckOut ?? server?.notifyCheckOut ?? false,
    whatsappGroupId: draft.whatsappGroupId !== undefined ? draft.whatsappGroupId : (server?.whatsappGroupId ?? ""),
    whatsappGroupName: draft.whatsappGroupName !== undefined ? draft.whatsappGroupName : (server?.whatsappGroupName ?? ""),
    departmentFilter: draft.departmentFilter !== undefined ? draft.departmentFilter : (server?.departmentFilter ?? ""),
    messageTemplate: draft.messageTemplate ?? server?.checkInTemplate ?? server?.messageTemplate ?? DEFAULT_CHECK_IN_TEMPLATE,
    checkInTemplate: draft.checkInTemplate ?? server?.checkInTemplate ?? DEFAULT_CHECK_IN_TEMPLATE,
    lateTemplate: draft.lateTemplate ?? server?.lateTemplate ?? DEFAULT_LATE_TEMPLATE,
    checkOutTemplate: draft.checkOutTemplate ?? server?.checkOutTemplate ?? DEFAULT_CHECK_OUT_TEMPLATE,
    maxRetryAttempts: draft.maxRetryAttempts ?? server?.maxRetryAttempts ?? 5,
    maxNotificationAgeMinutes: draft.maxNotificationAgeMinutes ?? server?.maxNotificationAgeMinutes ?? 360,
    routes:
      draft.routes ??
      (server?.routes ?? []).map((r) => ({
        id: r.id,
        officeId: r.officeId,
        department: r.department,
        whatsappGroupId: r.whatsappGroupId,
        whatsappGroupName: r.whatsappGroupName,
        isActive: r.isActive,
      })),
  };

  const patch = (next: Partial<NotificationSettingInput>) => setDraft((prev) => ({ ...prev, ...next }));

  const activeTemplateKey =
    templateTab === "CHECK_IN" ? "checkInTemplate" : templateTab === "LATE" ? "lateTemplate" : "checkOutTemplate";
  const activeTemplateValue =
    (templateTab === "CHECK_IN"
      ? form.checkInTemplate
      : templateTab === "LATE"
        ? form.lateTemplate
        : form.checkOutTemplate) || "";

  const insertVariable = (token: string) => {
    const nextVal = activeTemplateValue ? `${activeTemplateValue} ${token}` : token;
    patch({
      [activeTemplateKey]: nextVal,
      ...(templateTab === "CHECK_IN" ? { messageTemplate: nextVal } : {}),
    });
  };

  const handleGatewayAction = async (action: "connect" | "reconnect" | "generate_qr" | "disconnect" | "logout") => {
    setGwBusy(action);
    try {
      const result = await attendanceNotificationsApi.gatewayAction(action);
      setLiveGateway(result.health);
      toast.success(result.message);
      if (result.health.connected) {
        void attendanceNotificationsApi
          .gatewayGroups(true)
          .then(({ groups: g }) => setLiveGroups(g))
          .catch(() => { });
      }
      if (action === "generate_qr" || action === "connect" || action === "reconnect") {
        window.setTimeout(() => void pollGatewayStatus(true), 2500);
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setGwBusy(null);
    }
  };

  const handleRefreshGroups = async () => {
    setRefreshingGroups(true);
    try {
      const { groups: fresh } = await attendanceNotificationsApi.gatewayGroups(true);
      setLiveGroups(fresh);
      toast.success(`Loaded ${fresh.length} WhatsApp group(s).`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRefreshingGroups(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const cleanedRoutes: NotificationRouteInput[] = (form.routes ?? [])
        .filter((r) => r.whatsappGroupId.trim())
        .map((r) => ({
          officeId: r.officeId || null,
          department: (r.department || "").trim() || null,
          whatsappGroupId: r.whatsappGroupId.trim(),
          whatsappGroupName: (r.whatsappGroupName || "").trim() || null,
          isActive: r.isActive,
        }));

      await attendanceNotificationsApi.saveSettings({
        enabled: form.enabled,
        notifyCheckIn: form.notifyCheckIn,
        notifyLate: form.notifyLate,
        notifyCheckOut: form.notifyCheckOut,
        whatsappGroupId: (form.whatsappGroupId || "").trim() || null,
        whatsappGroupName: (form.whatsappGroupName || "").trim() || null,
        departmentFilter: (form.departmentFilter || "").trim() || null,
        messageTemplate: (form.checkInTemplate || form.messageTemplate || DEFAULT_CHECK_IN_TEMPLATE).trim(),
        checkInTemplate: (form.checkInTemplate || DEFAULT_CHECK_IN_TEMPLATE).trim(),
        lateTemplate: (form.lateTemplate || DEFAULT_LATE_TEMPLATE).trim(),
        checkOutTemplate: (form.checkOutTemplate || DEFAULT_CHECK_OUT_TEMPLATE).trim(),
        maxRetryAttempts: Number(form.maxRetryAttempts || 5),
        maxNotificationAgeMinutes: Number(form.maxNotificationAgeMinutes || 360),
        routes: cleanedRoutes,
      });
      setDraft({});
      toast.success("Attendance notification settings & routing rules saved.");
      res.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const result = await attendanceNotificationsApi.sendTest({
        groupId: (form.whatsappGroupId || "").trim() || null,
        eventType: testEvent,
      });
      toast.success(`Test ${testEvent.replace("_", " ")} message sent${result.messageId ? ` (ID: ${result.messageId.slice(0, 18)}…)` : ""}.`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  const handleProcess = async () => {
    setProcessing(true);
    try {
      const result = await attendanceNotificationsApi.processQueue();
      if (result.paused) {
        toast.error(result.reason || "Queue paused because WhatsApp gateway is offline.");
      } else if (result.sent > 0) {
        toast.success(`Processed queue: ${result.sent} sent${result.expired ? `, ${result.expired} historical expired` : ""}.`);
      } else {
        toast.success(
          result.expired > 0
            ? `Expired ${result.expired} historical entry(ies); no eligible pending messages for today.`
            : "No eligible pending messages ready to send for today.",
        );
      }
      res.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setProcessing(false);
    }
  };

  const handleExpireStale = async () => {
    setExpiring(true);
    try {
      const { expired } = await attendanceNotificationsApi.expireStale();
      toast.success(expired > 0 ? `Archived ${expired} historical/expired queue item(s).` : "No stale historical items found.");
      res.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setExpiring(false);
    }
  };

  const handleRetry = async (row: NotificationOutboxRow, force = false) => {
    setRetryingId(row.id);
    try {
      const updated = await attendanceNotificationsApi.retryItem(row.id, force);
      if (updated.status === "SENT" || updated.status === "DELIVERED") {
        toast.success(`Message for ${row.employeeName} sent.`);
      } else {
        toast.error(updated.lastError || "Retry failed.");
      }
      res.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRetryingId(null);
    }
  };

  const addRoute = () => {
    const next: NotificationRouteInput[] = [
      ...(form.routes ?? []),
      {
        officeId: null,
        department: null,
        whatsappGroupId: form.whatsappGroupId || "",
        whatsappGroupName: form.whatsappGroupName || null,
        isActive: true,
      },
    ];
    patch({ routes: next });
  };

  const updateRoute = (idx: number, changes: Partial<NotificationRouteInput>) => {
    const next = [...(form.routes ?? [])];
    next[idx] = { ...next[idx], ...changes };
    patch({ routes: next });
  };

  const removeRoute = (idx: number) => {
    const next = [...(form.routes ?? [])];
    next.splice(idx, 1);
    patch({ routes: next });
  };

  const updateFilter = (changes: Partial<DashboardFilterParams>) => {
    setFilters((prev) => ({ ...prev, ...changes, page: changes.page ?? 1 }));
  };

  const stateBadge = gateway ? gatewayStateBadge(gateway.state) : gatewayStateBadge("UNCONFIGURED");
  const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" });

  return (
    <PageContainer full>
      <PageHead
        breadcrumbs={BREADCRUMBS}
        title="Attendance Notifications"
        subtitle="Real-time WhatsApp gateway management, office/department group routing, and durable ZKTeco attendance alerts."
        actions={
          <>
            <Button variant="secondary" onClick={() => { void pollGatewayStatus(false); res.reload(); }} loading={res.loading && !!res.data}>
              {!(res.loading && res.data) && <RefreshCw aria-hidden="true" />}
              Refresh Status
            </Button>
            <Button variant="primary" onClick={handleSave} loading={saving} disabled={!res.data}>
              Save Settings
            </Button>
          </>
        }
      />

      {res.error && !res.data ? (
        <Card>
          <ErrorState message={errorMessage(res.error)} onRetry={res.reload} />
        </Card>
      ) : !res.data ? (
        <Card>
          <LoadingState label="Loading WhatsApp gateway & attendance notification settings…" />
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {/* 1. Real-Time WhatsApp Gateway Management Panel */}
          <Card className="p-4 sm:p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="flex items-start gap-3">
                <span
                  className={cn(
                    "mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-lg",
                    gateway?.connected
                      ? "bg-success/15 text-success"
                      : gateway?.qrPending
                        ? "bg-warning/15 text-warning"
                        : "bg-danger/10 text-danger",
                  )}
                >
                  {gateway?.connected ? (
                    <Wifi className="size-5" />
                  ) : gateway?.qrPending ? (
                    <QrCode className="size-5" />
                  ) : (
                    <WifiOff className="size-5" />
                  )}
                </span>

                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-ink">WhatsApp Gateway Control</h2>
                    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold", stateBadge.cls)}>
                      {(gateway?.state === "INITIALIZING" || gateway?.state === "AUTHENTICATING" || gateway?.state === "RECONNECTING") && (
                        <Loader2 className="size-3 animate-spin" />
                      )}
                      {stateBadge.label}
                    </span>
                    {gateway?.provider !== "none" && (
                      <span className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                        <ShieldCheck className="size-3 text-accent" />
                        {gateway?.provider === "wasender"
                          ? "WasenderAPI Cloud"
                          : `whatsapp-web.js (${gateway?.authStrategy || "LocalAuth"})`}
                      </span>
                    )}
                    {gateway?.sessionPersisted && (
                      <span className="inline-flex items-center rounded border border-success/30 bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">
                        Persistent Session Saved
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
                    <span>
                      Linked Device:{" "}
                      <strong className="text-ink">
                        {gateway?.phone ? `+${gateway.phone}` : gateway?.connected ? "Connected" : "Not linked"}
                      </strong>
                      {gateway?.pushname ? ` (${gateway.pushname})` : ""}
                    </span>
                    {gateway?.uptimeSeconds != null && (
                      <span>
                        Uptime: <strong className="text-ink tabular-nums">{formatUptime(gateway.uptimeSeconds)}</strong>
                      </span>
                    )}
                    {gateway?.lastConnectedAt && (
                      <span>
                        Connected: <strong className="text-ink">{formatStamp(gateway.lastConnectedAt)}</strong>
                      </span>
                    )}
                    <span>
                      Groups: <strong className="text-ink tabular-nums">{groups.length || gateway?.groupsCount || 0}</strong>
                    </span>
                  </div>

                  {gateway?.error && (
                    <div className="rounded border border-danger/30 bg-danger/10 px-2.5 py-1.5 text-xs text-danger">
                      {gateway.error}
                    </div>
                  )}
                </div>
              </div>

              {/* Gateway Action Controls */}
              <div className="flex flex-wrap items-center gap-2">
                {gateway?.supportsQrControls && (
                  <>
                    <Button
                      variant="primary"
                      onClick={() => handleGatewayAction("generate_qr")}
                      loading={gwBusy === "generate_qr"}
                      disabled={Boolean(gwBusy)}
                    >
                      {gwBusy !== "generate_qr" && <QrCode aria-hidden="true" />}
                      Generate QR Code
                    </Button>
                    {!gateway.connected && (
                      <Button
                        variant="secondary"
                        onClick={() => handleGatewayAction("connect")}
                        loading={gwBusy === "connect"}
                        disabled={Boolean(gwBusy)}
                      >
                        {gwBusy !== "connect" && <Plug aria-hidden="true" />}
                        Connect
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      onClick={() => handleGatewayAction("reconnect")}
                      loading={gwBusy === "reconnect"}
                      disabled={Boolean(gwBusy)}
                    >
                      {gwBusy !== "reconnect" && <RotateCcw aria-hidden="true" />}
                      Reconnect
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => handleGatewayAction("disconnect")}
                      loading={gwBusy === "disconnect"}
                      disabled={Boolean(gwBusy) || gateway.state === "DISCONNECTED"}
                    >
                      {gwBusy !== "disconnect" && <PowerOff aria-hidden="true" />}
                      Disconnect
                    </Button>
                    {gateway.sessionPersisted && (
                      <Button
                        variant="secondary"
                        onClick={() => handleGatewayAction("logout")}
                        loading={gwBusy === "logout"}
                        disabled={Boolean(gwBusy)}
                      >
                        {gwBusy !== "logout" && <LogOut aria-hidden="true" />}
                        Unlink
                      </Button>
                    )}
                  </>
                )}
                <Button variant="secondary" onClick={() => void pollGatewayStatus(false)}>
                  <RefreshCw aria-hidden="true" />
                  Check Health
                </Button>
              </div>
            </div>

            {/* Embedded In-ERP QR Scanner Box */}
            {gateway?.supportsQrControls && !gateway.connected && (gateway.qrDataUrl || gateway.state === "QR_REQUIRED" || gateway.state === "INITIALIZING" || gateway.state === "AUTHENTICATING") && (
              <div className="mt-4 flex flex-col items-center gap-4 rounded-lg border border-warning/30 bg-canvas p-4 sm:flex-row">
                <div className="flex size-56 shrink-0 items-center justify-center rounded-lg border border-line bg-white p-2 shadow-2xs">
                  {gateway.qrDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={gateway.qrDataUrl} alt="WhatsApp Linked Device QR Code" className="size-full object-contain" />
                  ) : (
                    <div className="flex flex-col items-center gap-2 text-center text-xs text-ink-muted">
                      <Loader2 className="size-6 animate-spin text-accent" />
                      <span>
                        {gateway.state === "AUTHENTICATING"
                          ? "Authenticated! Loading WhatsApp session…"
                          : "Generating live QR code…"}
                      </span>
                    </div>
                  )}
                </div>
                <div className="space-y-2 text-xs text-ink">
                  <h3 className="text-sm font-semibold text-ink">Scan QR Code inside BridgeOne ERP</h3>
                  <ol className="list-decimal space-y-1 pl-4 text-ink-muted">
                    <li>Open WhatsApp on your dedicated notification phone.</li>
                    <li>
                      Tap <strong>Settings → Linked Devices → Link a Device</strong>.
                    </li>
                    <li>Point your camera at this QR code. Status updates automatically every 3 seconds.</li>
                  </ol>
                  <p className="text-[11px] text-ink-faint">
                    Session is persisted via <strong>LocalAuth</strong> on server storage so normal restarts reconnect automatically without re-scanning.
                    {gateway.lastQrAt ? ` · QR refreshed at ${formatStamp(gateway.lastQrAt)}` : ""}
                  </p>
                </div>
              </div>
            )}

            {/* Queue Pause Notice when Gateway Offline */}
            {!gateway?.connected && (
              <div className="mt-3 flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-ink">
                <PauseCircle className="mt-0.5 size-4 shrink-0 text-warning" />
                <div>
                  <strong>Delivery Queue Paused:</strong> ZKTeco attendance recording continues normally. Today&apos;s new attendance alerts are safely queued as <strong>PENDING</strong> (without burning retries) and will automatically resume once WhatsApp reconnects. Historical past-day alerts expire automatically and are never resent.
                </div>
              </div>
            )}
          </Card>

          {/* 2. Real-Time Delivery KPI Dashboard */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            <Card className="flex items-center gap-3 p-3.5">
              <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-md", gateway?.connected ? "bg-success/10 text-success" : "bg-danger/10 text-danger")}>
                {gateway?.connected ? <Wifi className="size-4" /> : <WifiOff className="size-4" />}
              </span>
              <div className="min-w-0">
                <div className="text-[11px] text-ink-muted">Gateway</div>
                <div className="truncate text-sm font-bold text-ink">{gateway?.connected ? "Online" : stateBadge.label}</div>
              </div>
            </Card>

            <Card className="flex items-center gap-3 p-3.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-warning/10 text-warning">
                <Clock className="size-4" />
              </span>
              <div>
                <div className="text-[11px] text-ink-muted">Pending (Today)</div>
                <div className="text-lg font-bold text-ink tabular-nums">{res.data.summary.todayPending}</div>
              </div>
            </Card>

            <Card className="flex items-center gap-3 p-3.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-accent/10 text-accent">
                <MessageSquare className="size-4" />
              </span>
              <div>
                <div className="text-[11px] text-ink-muted">Submitted</div>
                <div className="text-lg font-bold text-ink tabular-nums">{res.data.summary.sent}</div>
              </div>
            </Card>

            <Card className="flex items-center gap-3 p-3.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-success/10 text-success">
                <CheckCheck className="size-4" />
              </span>
              <div>
                <div className="text-[11px] text-ink-muted">Delivered</div>
                <div className="text-lg font-bold text-ink tabular-nums">{res.data.summary.delivered}</div>
              </div>
            </Card>

            <Card className="flex items-center gap-3 p-3.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-danger/10 text-danger">
                <AlertTriangle className="size-4" />
              </span>
              <div>
                <div className="text-[11px] text-ink-muted">Failed</div>
                <div className="text-lg font-bold text-ink tabular-nums">{res.data.summary.failed}</div>
              </div>
            </Card>

            <Card className="flex items-center gap-3 p-3.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-control text-ink-muted">
                <CheckCircle2 className="size-4" />
              </span>
              <div>
                <div className="text-[11px] text-ink-muted">Expired / Skipped</div>
                <div className="text-lg font-bold text-ink tabular-nums">{res.data.summary.expired + res.data.summary.skipped}</div>
              </div>
            </Card>
          </div>

          {/* 3. Notification Settings, Searchable Group Selection & Routing */}
          <Card className="p-4 sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <div>
                <h2 className="text-sm font-semibold text-ink">Notification Configuration &amp; Group Routing</h2>
                <p className="text-xs text-ink-muted">
                  Triggered automatically when ZKTeco biometric punches are processed by the ERP.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={testEvent}
                  onChange={(e) => setTestEvent(e.target.value as "CHECK_IN" | "LATE" | "CHECK_OUT")}
                  aria-label="Test message event type"
                  className="h-8 rounded-md border border-line bg-surface px-2.5 text-xs text-ink"
                >
                  <option value="CHECK_IN">Test Check-In</option>
                  <option value="LATE">Test Late Alert</option>
                  <option value="CHECK_OUT">Test Check-Out</option>
                </select>
                <Button
                  variant="secondary"
                  onClick={handleTest}
                  loading={testing}
                  disabled={!(form.whatsappGroupId || "").trim() || !gateway?.connected}
                >
                  {!testing && <Send aria-hidden="true" />}
                  Send Test Message
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-5">
              {/* Event Toggles */}
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <Checkbox label="Enable automatic WhatsApp notifications" checked={form.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
                <Checkbox label="Notify on Present Check-In" checked={form.notifyCheckIn} onChange={(e) => patch({ notifyCheckIn: e.target.checked })} />
                <Checkbox label="Notify on Late Attendance" checked={form.notifyLate} onChange={(e) => patch({ notifyLate: e.target.checked })} />
                <Checkbox label="Notify on Check-Out" checked={form.notifyCheckOut} onChange={(e) => patch({ notifyCheckOut: e.target.checked })} />
              </div>

              {/* Default Group (Searchable Dropdown) + Queue Controls */}
              <FormGrid>
                <Field label="Default WhatsApp Group (Searchable)">
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <GroupSearchSelect
                        groups={groups}
                        value={form.whatsappGroupId || ""}
                        selectedName={form.whatsappGroupName}
                        placeholder={gateway?.connected ? "Search linked WhatsApp groups..." : "Connect WhatsApp to load groups..."}
                        onChange={(id, name) => patch({ whatsappGroupId: id, whatsappGroupName: name })}
                      />
                    </div>
                    <Button
                      variant="secondary"
                      onClick={handleRefreshGroups}
                      loading={refreshingGroups}
                      disabled={!gateway?.connected}
                      title="Fetch live WhatsApp groups from connected session"
                    >
                      {!refreshingGroups && <RefreshCw aria-hidden="true" />}
                      Groups
                    </Button>
                  </div>
                </Field>

                <Field label="Fallback Group ID (@g.us)">
                  <Input
                    value={form.whatsappGroupId || ""}
                    onChange={(e) => patch({ whatsappGroupId: e.target.value })}
                    placeholder="1203630xxxxxxxxx@g.us"
                  />
                </Field>

                <Field label="Department Include Filter (optional, comma-separated)">
                  <Input
                    value={form.departmentFilter || ""}
                    onChange={(e) => patch({ departmentFilter: e.target.value })}
                    placeholder="Leave empty for all departments"
                  />
                </Field>

                <Field label="Max Retries &amp; Expiry Window (minutes)">
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      type="number"
                      min={1}
                      max={15}
                      value={String(form.maxRetryAttempts ?? 5)}
                      onChange={(e) => patch({ maxRetryAttempts: Number(e.target.value || 5) })}
                      placeholder="Retries (5)"
                    />
                    <Input
                      type="number"
                      min={15}
                      max={1440}
                      value={String(form.maxNotificationAgeMinutes ?? 360)}
                      onChange={(e) => patch({ maxNotificationAgeMinutes: Number(e.target.value || 360) })}
                      placeholder="Max age (360 min)"
                    />
                  </div>
                </Field>
              </FormGrid>

              {/* Office-wise & Department-wise Group Routing */}
              <div className="rounded-lg border border-line bg-canvas/50 p-3.5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-ink">Office-wise &amp; Department-wise WhatsApp Group Routing</h3>
                    <p className="text-[11px] text-ink-muted">
                      Priority: <strong>Office + Department</strong> → <strong>Department</strong> → <strong>Office</strong> → <strong>Default Group</strong>.
                    </p>
                  </div>
                  <Button variant="secondary" onClick={addRoute}>
                    <Plus aria-hidden="true" />
                    Add Routing Rule
                  </Button>
                </div>

                {(form.routes ?? []).length === 0 ? (
                  <div className="rounded border border-dashed border-line bg-surface px-3 py-4 text-center text-xs text-ink-muted">
                    No office/department routing rules configured. All notifications will use the Default WhatsApp Group above.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {(form.routes ?? []).map((route, idx) => (
                      <div key={idx} className="grid grid-cols-1 items-center gap-2 rounded-md border border-line bg-surface p-2.5 lg:grid-cols-12">
                        <div className="lg:col-span-3">
                          <Select
                            value={route.officeId || ""}
                            placeholder="Any Office"
                            options={res.data!.filterOptions.offices.map((o) => ({ value: o.id, label: o.name }))}
                            onChange={(e) => updateRoute(idx, { officeId: e.target.value || null })}
                          />
                        </div>
                        <div className="lg:col-span-3">
                          <Select
                            value={route.department || ""}
                            placeholder="Any Department"
                            options={res.data!.filterOptions.departments.map((d) => ({ value: d, label: d }))}
                            onChange={(e) => updateRoute(idx, { department: e.target.value || null })}
                          />
                        </div>
                        <div className="lg:col-span-4">
                          <GroupSearchSelect
                            groups={groups}
                            value={route.whatsappGroupId}
                            selectedName={route.whatsappGroupName}
                            placeholder="Select target WhatsApp group..."
                            onChange={(id, name) => updateRoute(idx, { whatsappGroupId: id, whatsappGroupName: name })}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 lg:col-span-2 lg:justify-end">
                          <Checkbox
                            label="Active"
                            checked={route.isActive}
                            onChange={(e) => updateRoute(idx, { isActive: e.target.checked })}
                          />
                          <button
                            type="button"
                            onClick={() => removeRoute(idx)}
                            title="Remove routing rule"
                            aria-label="Remove routing rule"
                            className="inline-flex size-7 items-center justify-center rounded border border-line text-danger hover:bg-danger/10"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Separate Event Message Templates + Live Preview */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="space-y-2.5 lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex rounded-md border border-line bg-canvas p-0.5 text-xs">
                      {(
                        [
                          { id: "CHECK_IN", label: "Check-In Template" },
                          { id: "LATE", label: "Late Attendance Template" },
                          { id: "CHECK_OUT", label: "Check-Out Template" },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setTemplateTab(t.id)}
                          className={cn(
                            "rounded px-3 py-1 font-medium transition-colors",
                            templateTab === t.id ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                          )}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const def =
                          templateTab === "CHECK_IN"
                            ? DEFAULT_CHECK_IN_TEMPLATE
                            : templateTab === "LATE"
                              ? DEFAULT_LATE_TEMPLATE
                              : DEFAULT_CHECK_OUT_TEMPLATE;
                        patch({
                          [activeTemplateKey]: def,
                          ...(templateTab === "CHECK_IN" ? { messageTemplate: def } : {}),
                        });
                      }}
                      className="text-[11px] font-medium text-accent hover:underline"
                    >
                      Reset Default
                    </button>
                  </div>

                  <textarea
                    rows={6}
                    value={activeTemplateValue}
                    onChange={(e) =>
                      patch({
                        [activeTemplateKey]: e.target.value,
                        ...(templateTab === "CHECK_IN" ? { messageTemplate: e.target.value } : {}),
                      })
                    }
                    className="w-full rounded-md border border-line bg-surface px-3 py-2 font-mono text-xs text-ink focus:border-accent-line focus:outline-none"
                  />

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-ink-muted">Insert variable:</span>
                    {TEMPLATE_VARIABLES.map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => insertVariable(v)}
                        className="rounded border border-line bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink hover:border-accent-line hover:text-accent"
                      >
                        {v}
                      </button>
                    ))}
                    <span className="ml-auto text-[11px] text-ink-faint">
                      Tip: WhatsApp bold er jonno <code className="rounded bg-canvas px-1 font-mono">*text*</code> use korun (jemon <code className="rounded bg-canvas px-1 font-mono">*Late Arrival*</code>)
                    </span>
                  </div>
                </div>

                {/* Live Rendered WhatsApp Preview */}
                <div className="flex flex-col rounded-lg border border-line bg-canvas p-3.5 lg:col-span-5">
                  <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                    <span>WhatsApp Preview ({templateTab.replace("_", " ")})</span>
                    <span className="text-success">Sample Data</span>
                  </div>
                  <div className="flex-1 whitespace-pre-wrap rounded-lg border border-success/25 bg-surface p-3 font-sans text-xs leading-relaxed text-ink shadow-2xs">
                    {renderWhatsAppRichText(renderPreview(activeTemplateValue, templateTab))}
                  </div>
                </div>
              </div>
            </div>
          </Card>

          {/* 4. Delivery Logs & Outbox with Filters & Retry Controls */}
          <Card>
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-ink">Delivery Logs &amp; Durable Queue</h2>
                <p className="text-xs text-ink-muted">
                  Deduplicated per employee per day/event · Showing {res.data.logs.length} of {res.data.pagination.total} record(s).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" onClick={handleExpireStale} loading={expiring}>
                  Clean Historical
                </Button>
                <Button variant="primary" onClick={handleProcess} loading={processing} disabled={!gateway?.connected}>
                  {!processing && <Play aria-hidden="true" />}
                  Process Pending Queue
                </Button>
              </div>
            </header>

            {/* Filter Bar */}
            <div className="grid grid-cols-2 gap-2 border-b border-line bg-canvas/60 px-4 py-3 sm:grid-cols-3 lg:grid-cols-7">
              <Input
                type="date"
                value={filters.dateFrom || ""}
                onChange={(e) => updateFilter({ dateFrom: e.target.value || undefined })}
                aria-label="From date"
              />
              <Input
                type="date"
                value={filters.dateTo || ""}
                onChange={(e) => updateFilter({ dateTo: e.target.value || undefined })}
                aria-label="To date"
              />
              <Select
                value={filters.officeId || ""}
                placeholder="All Offices"
                options={res.data.filterOptions.offices.map((o) => ({ value: o.id, label: o.name }))}
                onChange={(e) => updateFilter({ officeId: e.target.value || undefined })}
              />
              <Select
                value={filters.department || ""}
                placeholder="All Departments"
                options={res.data.filterOptions.departments.map((d) => ({ value: d, label: d }))}
                onChange={(e) => updateFilter({ department: e.target.value || undefined })}
              />
              <Select
                value={filters.status || ""}
                placeholder="All Statuses"
                options={[
                  { value: "PENDING", label: "Pending" },
                  { value: "PROCESSING", label: "Processing" },
                  { value: "SENT", label: "Submitted (Sent)" },
                  { value: "DELIVERED", label: "Delivered" },
                  { value: "FAILED", label: "Failed" },
                  { value: "EXPIRED", label: "Expired" },
                  { value: "SKIPPED", label: "Skipped" },
                ]}
                onChange={(e) => updateFilter({ status: e.target.value || undefined })}
              />
              <Input
                value={filters.search || ""}
                onChange={(e) => updateFilter({ search: e.target.value || undefined })}
                placeholder="Search employee / error..."
              />
              <Button
                variant="secondary"
                onClick={() => setFilters({ page: 1, pageSize: 25 })}
                disabled={!filters.dateFrom && !filters.dateTo && !filters.officeId && !filters.department && !filters.status && !filters.search}
              >
                <Filter aria-hidden="true" />
                Reset
              </Button>
            </div>

            {res.data.logs.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-ink-muted">No notification logs match the selected filters.</div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-line bg-canvas text-[11px] font-semibold uppercase text-ink-faint">
                        <th className="px-3 py-2.5">Employee</th>
                        <th className="px-3 py-2.5">Office / Dept</th>
                        <th className="px-3 py-2.5">Date &amp; Shift</th>
                        <th className="px-3 py-2.5">Event / Status</th>
                        <th className="px-3 py-2.5">Target Group</th>
                        <th className="px-3 py-2.5">Delivery</th>
                        <th className="px-3 py-2.5">Attempts</th>
                        <th className="px-3 py-2.5">Timestamp / Error</th>
                        <th className="px-3 py-2.5 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {res.data.logs.map((row) => {
                        const isHistorical = row.attendanceDate < todayStr || row.status === "EXPIRED";
                        const canRetry = row.status !== "SENT" && row.status !== "DELIVERED" && row.status !== "PROCESSING";
                        return (
                          <tr key={row.id} className="hover:bg-canvas/60">
                            <td className="px-3 py-2">
                              <div className="font-medium text-ink">{row.employeeName}</div>
                              <div className="text-[11px] text-ink-faint">
                                {row.employeeCode} · {row.designation || "—"}
                              </div>
                            </td>
                            <td className="px-3 py-2">
                              <div className="text-ink">{row.officeName || "—"}</div>
                              <div className="text-[11px] text-ink-faint">{row.department || "—"}</div>
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <div className="tabular-nums text-ink">{row.attendanceDate}</div>
                              <div className="text-[11px] text-ink-faint">{row.shiftName || "General"}</div>
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <div className="font-medium text-ink">{row.attendanceStatus}</div>
                              <div className="text-[11px] text-ink-faint">
                                {row.eventType.replace("_", " ")}
                                {row.lateMinutes > 0 ? ` · Late ${formatLate(row.lateMinutes)}` : ""}
                              </div>
                            </td>
                            <td className="max-w-[180px] truncate px-3 py-2 text-ink-muted" title={row.groupId}>
                              <div className="truncate font-medium text-ink">{row.groupName || row.groupId}</div>
                              {row.groupName && <div className="truncate font-mono text-[10.5px] text-ink-faint">{row.groupId}</div>}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <span className={cn("inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold", statusBadge(row.status))}>
                                {row.status}
                              </span>
                            </td>
                            <td className="px-3 py-2 tabular-nums text-ink-muted">{row.attempts}</td>
                            <td className="max-w-[240px] truncate px-3 py-2 text-ink-muted" title={row.lastError || row.deliveredAt || row.sentAt || ""}>
                              {row.status === "DELIVERED"
                                ? `Delivered ${formatStamp(row.deliveredAt || row.sentAt)}`
                                : row.status === "SENT"
                                  ? `Sent ${formatStamp(row.sentAt)}`
                                  : row.lastError || "Queued"}
                            </td>
                            <td className="px-2 py-2 text-center whitespace-nowrap">
                              <div className="row-actions flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setViewRow(row)}
                                  title="Inspect message & delivery details"
                                  aria-label="Inspect message details"
                                  className="inline-flex size-6 items-center justify-center rounded text-accent hover:bg-accent/10"
                                >
                                  <Eye className="size-3.5" />
                                </button>
                                {canRetry && (
                                  <button
                                    type="button"
                                    disabled={retryingId === row.id || !gateway?.connected}
                                    onClick={() => handleRetry(row, isHistorical)}
                                    title={
                                      !gateway?.connected
                                        ? "Connect WhatsApp before retrying"
                                        : isHistorical
                                          ? "Force resend historical notification"
                                          : "Retry sending now"
                                    }
                                    aria-label="Retry notification"
                                    className="inline-flex size-6 items-center justify-center rounded text-warning hover:bg-warning/10 disabled:opacity-40"
                                  >
                                    {retryingId === row.id ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination */}
                {res.data.pagination.totalPages > 1 && (
                  <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-ink-muted">
                    <span>
                      Page {res.data.pagination.page} of {res.data.pagination.totalPages} ({res.data.pagination.total} total)
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        disabled={res.data.pagination.page <= 1}
                        onClick={() => updateFilter({ page: res.data!.pagination.page - 1 })}
                      >
                        Previous
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={res.data.pagination.page >= res.data.pagination.totalPages}
                        onClick={() => updateFilter({ page: res.data!.pagination.page + 1 })}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </Card>
        </div>
      )}

      {/* Message & Delivery Detail Modal */}
      <ModalDialog
        isOpen={Boolean(viewRow)}
        onClose={() => setViewRow(null)}
        title={viewRow ? `Notification Details — ${viewRow.employeeName} (${viewRow.employeeCode})` : "Details"}
        maxWidth="2xl"
      >
        {viewRow && (
          <div className="space-y-4 text-xs">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              <div className="flex justify-between gap-2 border-b border-line/60 py-1">
                <dt className="font-semibold text-ink-muted">Status</dt>
                <dd>
                  <span className={cn("inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold", statusBadge(viewRow.status))}>
                    {viewRow.status}
                  </span>
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line/60 py-1">
                <dt className="font-semibold text-ink-muted">Attendance Date</dt>
                <dd className="tabular-nums text-ink">{viewRow.attendanceDate}</dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line/60 py-1">
                <dt className="font-semibold text-ink-muted">Office / Department</dt>
                <dd className="text-ink">
                  {viewRow.officeName || "—"} / {viewRow.department || "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line/60 py-1">
                <dt className="font-semibold text-ink-muted">Shift / Late</dt>
                <dd className="text-ink">
                  {viewRow.shiftName || "General"}
                  {viewRow.lateMinutes > 0 ? ` · Late ${formatLate(viewRow.lateMinutes)}` : ""}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line/60 py-1">
                <dt className="font-semibold text-ink-muted">Target Group</dt>
                <dd className="truncate font-mono text-[11px] text-ink">{viewRow.groupName ? `${viewRow.groupName} (${viewRow.groupId})` : viewRow.groupId}</dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line/60 py-1">
                <dt className="font-semibold text-ink-muted">Gateway Message ID</dt>
                <dd className="truncate font-mono text-[11px] text-ink">{viewRow.gatewayMessageId || "—"}</dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line/60 py-1">
                <dt className="font-semibold text-ink-muted">Attempts / Next Retry</dt>
                <dd className="text-ink">
                  {viewRow.attempts} · {formatStamp(viewRow.nextRetryAt)}
                </dd>
              </div>
              <div className="flex justify-between gap-2 border-b border-line/60 py-1">
                <dt className="font-semibold text-ink-muted">Sent / Delivered</dt>
                <dd className="text-ink">
                  {formatStamp(viewRow.sentAt)} / {formatStamp(viewRow.deliveredAt)}
                </dd>
              </div>
            </dl>

            {viewRow.lastError && (
              <div className="rounded border border-danger/30 bg-danger/10 p-3 text-danger">
                <div className="mb-0.5 font-semibold">Error / Pause Reason</div>
                <div className="break-words">{viewRow.lastError}</div>
              </div>
            )}

            <div>
              <div className="mb-1.5 font-semibold text-ink-muted">Rendered WhatsApp Message</div>
              <pre className="whitespace-pre-wrap rounded-lg border border-line bg-canvas p-3 font-sans text-xs leading-relaxed text-ink">
                {viewRow.messageText}
              </pre>
            </div>
          </div>
        )}
      </ModalDialog>
    </PageContainer>
  );
}
