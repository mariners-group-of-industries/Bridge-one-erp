"use client";

import { useState } from "react";
import { X, Clock, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AttendanceRecord } from "../types";
import { isoToDmy } from "@/components/ui/date-input";

interface AttendanceEditModalProps {
  record: AttendanceRecord | null;
  open: boolean;
  onClose: () => void;
  /** Submits the adjustment for HR approval; resolves true when it was accepted. */
  onSave: (updated: { inTime: string; outTime: string; requestedStatus: string; remarks: string }) => Promise<boolean>;
}

export function AttendanceEditModal({ record, open, onClose, onSave }: AttendanceEditModalProps) {
  if (!open || !record) return null;
  // Keyed by record so each opened record starts from its own values.
  return <AttendanceEditForm key={record.id} record={record} onClose={onClose} onSave={onSave} />;
}

function AttendanceEditForm({
  record,
  onClose,
  onSave,
}: Omit<AttendanceEditModalProps, "open" | "record"> & { record: AttendanceRecord }) {
  const inLocked = Boolean(record.inTimeLocked && record.inTime);
  const outLocked = Boolean(record.outTimeLocked && record.outTime);
  const [inTime, setInTime] = useState(record.inTime || "");
  const [outTime, setOutTime] = useState(record.outTime || "");
  // requestAttendance reads "Present (Pending HR approval)"; the select needs the bare status.
  const [requestedStatus, setRequestedStatus] = useState(
    record.requestAttendance?.split(" (")[0] || "Present",
  );
  const [remarks, setRemarks] = useState(record.remarks || "Worked");
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const accepted = await onSave({
      inTime: inLocked ? "" : inTime,
      outTime: outLocked ? "" : outTime,
      requestedStatus,
      remarks,
    });
    setSaving(false);
    if (accepted) onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-lg rounded-xl border border-line bg-surface shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line bg-canvas px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Clock className="size-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-ink">Manual Attendance Adjustment</h2>
              <p className="text-[12px] text-ink-muted">
                {record.employeeName} ({record.employeeCode}) • {isoToDmy(record.date)} ({record.day})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-ink-muted hover:bg-hover hover:text-ink"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="flex items-center justify-between font-semibold text-ink">
                <span>In-Time</span>
                {inLocked && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-ink-muted">
                    <Lock className="size-3" /> Machine locked
                  </span>
                )}
              </label>
              <input
                type="text"
                value={inTime}
                readOnly={inLocked}
                disabled={inLocked}
                onChange={(e) => !inLocked && setInTime(e.target.value)}
                placeholder="e.g. 9:00 AM"
                className="w-full h-8 text-xs rounded border border-line-strong bg-surface px-2.5 text-ink focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:bg-control disabled:text-ink-muted"
              />
            </div>
            <div className="space-y-1">
              <label className="flex items-center justify-between font-semibold text-ink">
                <span>Out-Time</span>
                {outLocked && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-ink-muted">
                    <Lock className="size-3" /> Machine locked
                  </span>
                )}
              </label>
              <input
                type="text"
                value={outTime}
                readOnly={outLocked}
                disabled={outLocked}
                onChange={(e) => !outLocked && setOutTime(e.target.value)}
                placeholder="e.g. 6:00 PM"
                className="w-full h-8 text-xs rounded border border-line-strong bg-surface px-2.5 text-ink focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:bg-control disabled:text-ink-muted"
              />
            </div>
          </div>
          {(inLocked || outLocked) && (
            <p className="rounded border border-line bg-canvas px-2.5 py-1.5 text-[11px] text-ink-muted">
              Times recorded by the biometric punch machine are locked and cannot be modified. You can still update status, remarks, or missing punches.
            </p>
          )}

          <div className="space-y-1">
            <label className="font-semibold text-ink">Requested Attendance Status</label>
            <select
              value={requestedStatus}
              onChange={(e) => setRequestedStatus(e.target.value)}
              className="w-full h-8 text-xs rounded border border-line-strong bg-surface px-2.5 text-ink focus:border-primary focus:outline-none"
            >
              <option value="Present">Present</option>
              <option value="Late">Late</option>
              <option value="Absent">Absent</option>
              <option value="Leave">Leave</option>
              <option value="Offday">Offday</option>
              <option value="Holiday">Holiday</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-ink">Remarks / Reason</label>
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="e.g. Worked, Official Duty, Biometric Device Error"
              className="w-full h-8 text-xs rounded border border-line-strong bg-surface px-2.5 text-ink focus:border-primary focus:outline-none"
            />
          </div>

          <div className="rounded border border-accent-line/60 bg-accent-soft/40 p-2.5 text-[12px] text-ink-muted">
            Shift: <strong className="text-ink">{record.calendarName}</strong> | Department:{" "}
            <strong className="text-ink">{record.department}</strong>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <Button variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" type="submit" loading={saving}>
              Submit for HR Approval
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
