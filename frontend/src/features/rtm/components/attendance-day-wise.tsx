"use client";

import { Check, Download, PencilLine, Search, Trash2, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { CONTROL, TextAreaField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { useSession } from "@/lib/auth/session";
import { cn } from "@/lib/cn";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { ATTENDANCE_STATUSES, FLAG_LABELS, STATUS_LABELS, type AttendanceStatus, type DayAttendance, type DayAttendanceRow } from "../lib/attendance";
import { rtmPaths } from "../paths";
import { rtmApi, today } from "../services/rtm.api";
import { useListExport } from "./sales-filters";

const STATUS_VARIANT: Record<AttendanceStatus, "success" | "warning" | "danger" | "primary" | "neutral"> = {
  PRESENT: "success",
  LATE: "warning",
  HALF_DAY: "warning",
  ABSENT: "danger",
  NOT_IN_YET: "neutral",
  LEAVE: "primary",
  OFF_DAY: "neutral",
};

/** "13:05" → "1:05 PM". */
const clock = (t: string | null) => {
  if (!t) return "—";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const duration = (min: number | null) => (min === null ? "—" : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`);
const flagText = (r: DayAttendanceRow) => r.flags.map((f) => FLAG_LABELS[f]).join(", ");

/**
 * Employee Tracking › Attendance (Day Wise): each sales person's status for a day
 * (Present / Late / Half Day / Absent / Leave / Off Day) by the SR Attendance
 * Config, the flags of the day, and manual entries with their approval.
 */
export function AttendanceDayWise({ nodeId, srId }: { nodeId: string; srId: string }) {
  const toast = useToast();
  const can = useFeaturePermissions(rtmPaths.employeeTracking);
  const { user } = useSession();
  const [date, setDate] = useState(today());
  const [status, setStatus] = useState<AttendanceStatus | "">("");
  const [query, setQuery] = useState("");
  const [entering, setEntering] = useState<DayAttendanceRow | null>(null);
  const [rejecting, setRejecting] = useState<DayAttendanceRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const data = useResource(`rtm-attendance-${date}-${nodeId}-${srId}`, () => rtmApi.get<DayAttendance>("employee-tracking/attendance", { date, nodeId, srId }));
  const exporter = useListExport<DayAttendanceRow>("employee-tracking", {
    title: `Attendance ${date}`,
    headers: ["SL", "Code", "Name", "Designation", "Office", "Status", "Check In", "Check Out", "Late (min)", "Work Hours", "Visits", "Flags", "Manual Entry"],
    row: (r, i) => [i + 1, r.code, r.name, r.designation, r.office, STATUS_LABELS[r.status], clock(r.checkIn), clock(r.checkOut), r.lateMin, duration(r.workMin), r.visits, flagText(r), r.manual ? `${r.manual.status} · ${r.manual.reason}` : null],
  });

  const q = query.trim().toLowerCase();
  const rows = (data.data?.rows ?? []).filter((r) => (!status || r.status === status) && (!q || `${r.code} ${r.name} ${r.designation ?? ""} ${r.office}`.toLowerCase().includes(q)));

  const act = async (key: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await fn();
      toast.success(done);
      data.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const columns: Column<DayAttendanceRow>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => i + 1, className: "w-12 text-right tabular-nums" },
    { id: "code", header: "Code", cell: (r) => <span className="font-mono text-xs font-semibold">{r.code}</span>, sortValue: (r) => r.code },
    {
      id: "name",
      header: "Name",
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-semibold text-ink">{r.name}</span>
          <span className="text-[12px] text-ink-faint">{[r.designation, r.office].filter(Boolean).join(" · ")}</span>
        </span>
      ),
      sortValue: (r) => r.name,
    },
    { id: "status", header: "Status", cell: (r) => <Badge variant={STATUS_VARIANT[r.status]}>{STATUS_LABELS[r.status]}</Badge>, sortValue: (r) => ATTENDANCE_STATUSES.indexOf(r.status) },
    {
      id: "in",
      header: "Check In",
      cell: (r) => (
        <span className="flex flex-col tabular-nums">
          {clock(r.checkIn)}
          {r.lateMin !== null && <span className="text-[12px] text-warning">{r.lateMin} min late</span>}
        </span>
      ),
      sortValue: (r) => r.checkIn ?? "",
    },
    { id: "out", header: "Check Out", cell: (r) => <span className="tabular-nums">{clock(r.checkOut)}</span>, sortValue: (r) => r.checkOut ?? "" },
    { id: "hours", header: "Work Hours", cell: (r) => <span className="tabular-nums">{duration(r.workMin)}</span>, sortValue: (r) => r.workMin ?? -1, hideBelow: "md" },
    { id: "visits", header: "Visits", cell: (r) => r.visits, className: "text-right tabular-nums", sortValue: (r) => r.visits, hideBelow: "md" },
    {
      id: "flags",
      header: "Flags",
      cell: (r) =>
        r.flags.length ? (
          <span className="flex flex-wrap gap-1">
            {r.flags.map((f) => (
              <Badge key={f} variant={f === "MANUAL" || f === "AUTO_CHECK_OUT" ? "primary" : f === "MANUAL_PENDING" ? "warning" : "danger"}>
                {FLAG_LABELS[f]}
              </Badge>
            ))}
          </span>
        ) : (
          <span className="text-ink-faint">—</span>
        ),
    },
    {
      id: "manual",
      header: "Manual Entry",
      cell: (r) => {
        const m = r.manual;
        if (!m) return <span className="text-ink-faint">—</span>;
        return (
          <span className="flex max-w-64 flex-col text-[12px]">
            <span className="text-ink">
              {[m.checkIn && `In ${clock(m.checkIn)}`, m.checkOut && `Out ${clock(m.checkOut)}`].filter(Boolean).join(" · ")}
              <span className={cn("ml-1 font-semibold", m.status === "APPROVED" ? "text-success" : m.status === "REJECTED" ? "text-danger" : "text-warning")}>
                {m.status === "APPROVED" ? "Approved" : m.status === "REJECTED" ? "Rejected" : "Pending"}
              </span>
            </span>
            <span className="text-ink-muted" title={m.reason}>
              {m.reason}
            </span>
            <span className="text-ink-faint">
              By {m.requestedBy}
              {m.decidedBy && m.status !== "PENDING" ? ` · ${m.status === "APPROVED" ? "approved" : "rejected"} by ${m.decidedBy}` : ""}
              {m.decisionNote ? ` · ${m.decisionNote}` : ""}
            </span>
          </span>
        );
      },
      hideBelow: "lg",
    },
    {
      id: "action",
      header: "Action",
      cell: (r) => {
        const m = r.manual;
        const pending = m?.status === "PENDING";
        const mine = !!m && m.requestedById === user?.id;
        return (
          <div className="flex items-center gap-0.5">
            {can.create && r.manualAllowed && m?.status !== "APPROVED" && r.status !== "OFF_DAY" && r.status !== "LEAVE" && (
              <Button variant="ghost" size="icon" aria-label={`Manual entry for ${r.name}`} title={m ? "Change the manual entry" : "Manual entry"} onClick={() => setEntering(r)}>
                <PencilLine />
              </Button>
            )}
            {can.approve && pending && !mine && (
              <>
                <Button variant="ghost" size="icon" aria-label={`Approve ${r.name}'s manual entry`} title="Approve" loading={busy === `approve-${m.id}`} disabled={busy !== null} onClick={() => act(`approve-${m.id}`, () => rtmApi.post(`employee-tracking/attendance/manual/${m.id}/approve`), "Manual entry approved.")}>
                  {busy !== `approve-${m.id}` && <Check className="text-success" />}
                </Button>
                <Button variant="ghost" size="icon" aria-label={`Reject ${r.name}'s manual entry`} title="Reject" disabled={busy !== null} onClick={() => setRejecting(r)}>
                  <X className="text-danger" />
                </Button>
              </>
            )}
            {can.create && m && m.status !== "APPROVED" && (
              <Button variant="ghost" size="icon" aria-label={`Remove ${r.name}'s manual entry`} title="Remove the manual entry" loading={busy === `delete-${m.id}`} disabled={busy !== null} onClick={() => act(`delete-${m.id}`, () => rtmApi.del(`employee-tracking/attendance/manual/${m.id}`), "Manual entry removed.")}>
                {busy !== `delete-${m.id}` && <Trash2 />}
              </Button>
            )}
          </div>
        );
      },
      className: "w-32",
    },
  ];

  const counts = data.data?.counts;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3 rounded border border-line bg-surface px-4 py-3">
        <TextField label="Date" type="date" value={date} max={today()} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-44" />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
          <StatusChip label="All" value={data.data?.rows.length ?? 0} active={!status} onClick={() => setStatus("")} />
          {ATTENDANCE_STATUSES.filter((s) => s !== "NOT_IN_YET" || (counts?.NOT_IN_YET ?? 0) > 0).map((s) => (
            <StatusChip key={s} label={STATUS_LABELS[s]} value={counts?.[s] ?? 0} variant={STATUS_VARIANT[s]} active={status === s} onClick={() => setStatus(status === s ? "" : s)} />
          ))}
        </div>
      </div>

      {data.error ? (
        <ErrorState message={data.error.message} onRetry={data.reload} />
      ) : !data.data ? (
        <LoadingState />
      ) : (
        <Card className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <h2 className="mr-auto text-sm font-semibold text-ink">
              Attendance <span className="ml-1 text-xs font-medium text-ink-muted tabular-nums">{rows.length}</span>
            </h2>
            <label className="relative w-full sm:w-64">
              <span className="sr-only">Search employee</span>
              <Search aria-hidden="true" className="pointer-events-none absolute top-2 left-2 size-4 text-ink-faint" />
              <input type="search" value={query} placeholder="Search code, name, office…" onChange={(e) => setQuery(e.target.value)} className={cn(CONTROL, "h-8 pl-7")} />
            </label>
            {can.export && (
              <Button size="sm" loading={exporter.exporting} disabled={!rows.length} onClick={() => exporter.download(rows)}>
                {!exporter.exporting && <Download />} Excel
              </Button>
            )}
          </div>
          <DataTable
            sheet
            rows={rows}
            columns={columns}
            getRowId={(r) => r.employeeId}
            getRowLabel={(r) => r.name}
            emptyState={<EmptyState title="No Data Found">No one in this part of the sales force for the day, or none with this status.</EmptyState>}
          />
          <p className="border-t border-line px-4 py-2 text-xs text-ink-faint">
            Status follows the SR Attendance Config of each person (RTM › Configuration); without one only the Work start time applies. Off Day and Leave come from the SR Calendar, approved leave, Calendar Setup and the weekly holiday.
          </p>
        </Card>
      )}

      {entering && data.data && <ManualEntryDialog row={entering} date={data.data.date} onClose={(saved) => (setEntering(null), saved && data.reload())} />}
      {rejecting?.manual && (
        <RejectDialog
          row={rejecting}
          onClose={(done) => {
            setRejecting(null);
            if (done) data.reload();
          }}
        />
      )}
    </div>
  );
}

function StatusChip({ label, value, active, variant, onClick }: { label: string; value: number; active: boolean; variant?: keyof typeof CHIP; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors",
        active ? "border-accent-line bg-accent-soft text-ink" : "border-line bg-surface text-ink-muted hover:bg-hover",
      )}
    >
      {variant && <span aria-hidden="true" className={cn("size-2 rounded-full", CHIP[variant])} />}
      {label}
      <span className="tabular-nums text-ink">{value}</span>
    </button>
  );
}
const CHIP = { success: "bg-success", warning: "bg-warning", danger: "bg-danger", primary: "bg-primary", neutral: "bg-ink-faint" };

function ManualEntryDialog({ row, date, onClose }: { row: DayAttendanceRow; date: string; onClose: (saved: boolean) => void }) {
  const toast = useToast();
  const m = row.manual?.status === "APPROVED" ? null : row.manual;
  const [checkIn, setCheckIn] = useState(m?.checkIn ?? row.checkIn ?? "");
  const [checkOut, setCheckOut] = useState(m?.checkOut ?? row.checkOut ?? "");
  const [reason, setReason] = useState(m?.reason ?? "");
  const [saving, setSaving] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const saved = await rtmApi.post<{ status: string }>("employee-tracking/attendance/manual", { employeeId: row.employeeId, date, checkIn, checkOut, reason });
      toast.success(saved.status === "APPROVED" ? "Manual entry saved." : "Manual entry saved. It counts once approved.");
      onClose(true);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      open
      title="Manual Entry"
      description={`${row.code} · ${row.name} — ${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}. For a day the phone did not record; leave a time empty to keep the phone's.`}
      onClose={() => onClose(false)}
      onSubmit={save}
      footer={
        <>
          <Button type="button" onClick={() => onClose(false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={saving}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Check In" type="time" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
        <TextField label="Check Out" type="time" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
        <TextAreaField label="Reason" required className="sm:col-span-2" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Phone had no GPS at the market" />
      </div>
    </Dialog>
  );
}

function RejectDialog({ row, onClose }: { row: DayAttendanceRow; onClose: (done: boolean) => void }) {
  const toast = useToast();
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const reject = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await rtmApi.post(`employee-tracking/attendance/manual/${row.manual!.id}/reject`, { note });
      toast.success("Manual entry rejected.");
      onClose(true);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      open
      title="Reject Manual Entry"
      description={`${row.code} · ${row.name}: ${row.manual!.reason}`}
      onClose={() => onClose(false)}
      onSubmit={reject}
      footer={
        <>
          <Button type="button" onClick={() => onClose(false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" loading={saving}>
            Reject
          </Button>
        </>
      }
    >
      <TextAreaField label="Reason" required rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
    </Dialog>
  );
}
