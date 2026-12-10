"use client";

import { ArrowLeft, Crosshair, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { BusinessUnitField } from "@/components/ui/business-unit-field";
import { Button, buttonClasses } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { CheckboxField, SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { ApiClientError, errorMessage } from "@/lib/api/client";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { readPosition } from "../lib/position";
import { configuration } from "../navigation";
import { rtmPaths } from "../paths";
import { rtmApi } from "../services/rtm.api";
import type { AttendanceConfigRow, AutoCheckOut, CheckInPlace, OutsideAction } from "../lib/attendance-config";
import { StatusSwitch } from "../components/status-switch";

/**
 * RTM › Configuration › SR Attendance Config: the sales force's working hours and
 * check-in rules, for the whole business unit or one office and/or designation.
 * The most specific active config applies to an employee.
 */

interface ConfigList {
  businessUnitId: string;
  businessUnits: { id: string; name: string }[];
  offices: { id: string; name: string }[];
  designations: string[];
  configs: AttendanceConfigRow[];
}

const PLACE_LABELS: Record<CheckInPlace, string> = {
  ANYWHERE: "Anywhere",
  FIXED_POINT: "Fixed point (office / distributor)",
  NEAR_OUTLET: "Near an outlet of the SR's area",
};
const AUTO_LABELS: Record<AutoCheckOut, string> = {
  OFF: "Off: the day stays open",
  OUT_TIME: "At Out Time",
  LAST_ACTIVITY: "At the last activity of the day",
};
const dash = <span className="text-ink-faint">—</span>;

/** "09:00" → "9:00 AM". */
const clock = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const appliesTo = (c: Pick<AttendanceConfigRow, "officeName" | "designation">) =>
  c.officeName && c.designation ? `${c.designation} · ${c.officeName}` : c.designation ? `${c.designation} (all offices)` : c.officeName ? `${c.officeName} (everyone)` : "Business unit default";

export function AttendanceConfigView() {
  const can = useFeaturePermissions(rtmPaths.configuration);
  const toast = useToast();
  const [unit, setUnit] = useState<string | undefined>();
  const list = useResource(`rtm-attendance-configs:${unit ?? ""}`, () => rtmApi.get<ConfigList>("configuration/attendance", { businessUnitId: unit }));
  const [editing, setEditing] = useState<AttendanceConfigRow | "new" | null>(null);
  const [removing, setRemoving] = useState<AttendanceConfigRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const data = list.data;
  const hasDefault = !!data?.configs.some((c) => !c.officeId && !c.designation);

  const toggle = async (c: AttendanceConfigRow) => {
    setBusy(c.id);
    try {
      await rtmApi.put(`configuration/attendance/${c.id}`, { isActive: !c.isActive });
      toast.success(`${appliesTo(c)}: ${c.isActive ? "deactivated" : "activated"}.`);
      list.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!removing) return;
    setBusy(removing.id);
    try {
      await rtmApi.del(`configuration/attendance/${removing.id}`);
      toast.success(`${appliesTo(removing)}: config deleted.`);
      setRemoving(null);
      list.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const columns: Column<AttendanceConfigRow>[] = [
    { id: "sl", header: "SL", cell: (_c, i) => i + 1, className: "w-14 text-center tabular-nums" },
    {
      id: "scope",
      header: "Applies To",
      cell: (c) => <span className={c.officeId || c.designation ? "font-medium text-ink" : "font-semibold text-ink"}>{appliesTo(c)}</span>,
      sortValue: (c) => appliesTo(c),
    },
    {
      id: "hours",
      header: "Working Hours",
      cell: (c) => (
        <span className="flex flex-col tabular-nums">
          <span>
            {clock(c.inTime)} – {clock(c.outTime)}
          </span>
          <span className="text-[12px] text-ink-faint">
            Late after {c.lateGraceMin} min{c.earlyLeaveGraceMin ? ` · early leave ${c.earlyLeaveGraceMin} min` : ""}
          </span>
        </span>
      ),
      sortValue: (c) => c.inTime,
    },
    {
      id: "rules",
      header: "Half Day / Absent",
      hideBelow: "lg",
      cell: (c) =>
        c.halfDayAfter || c.absentAfter || c.minWorkHours ? (
          <span className="flex flex-col text-[12px] tabular-nums text-ink-muted">
            {c.halfDayAfter && <span>Half Day after {clock(c.halfDayAfter)}</span>}
            {c.absentAfter && <span>Absent after {clock(c.absentAfter)}</span>}
            {c.minWorkHours !== null && <span>Min {c.minWorkHours} h work</span>}
          </span>
        ) : (
          dash
        ),
    },
    {
      id: "place",
      header: "Check-in Place",
      hideBelow: "md",
      cell: (c) =>
        c.checkInPlace === "ANYWHERE" ? (
          <span className="text-ink-muted">Anywhere</span>
        ) : (
          <span className="flex flex-col">
            <span>
              {c.checkInPlace === "FIXED_POINT" ? "Fixed point" : "Near outlet"} · {c.radiusM} m
            </span>
            <span className="text-[12px] text-ink-faint">{c.outsideAction === "BLOCK" ? "Blocked outside" : "Marked out of area"}</span>
          </span>
        ),
    },
    {
      id: "proof",
      header: "Proof",
      hideBelow: "lg",
      cell: (c) => {
        const tags = [c.selfieOnCheckIn && "Selfie in", c.selfieOnCheckOut && "Selfie out", c.maxAccuracyM !== null && `GPS ≤ ${c.maxAccuracyM} m`].filter(Boolean) as string[];
        return tags.length ? (
          <span className="flex flex-wrap gap-1">
            {tags.map((t) => (
              <Badge key={t} variant="neutral">
                {t}
              </Badge>
            ))}
          </span>
        ) : (
          dash
        );
      },
    },
    {
      id: "manual",
      header: "Manual",
      hideBelow: "lg",
      cell: (c) => (c.manualAllowed ? (c.manualNeedsApproval ? "Allowed, needs approval" : "Allowed") : "Not allowed"),
    },
    {
      id: "status",
      header: "Status",
      className: "w-28 text-center",
      cell: (c) => <StatusSwitch on={c.isActive} label={appliesTo(c)} disabled={!can.edit} busy={busy === c.id} onToggle={() => toggle(c)} />,
      sortValue: (c) => (c.isActive ? 0 : 1),
    },
    ...(can.edit || can.delete
      ? [
          {
            id: "actions",
            header: "Action",
            className: "w-24 text-center",
            cell: (c: AttendanceConfigRow) => (
              <span className="inline-flex items-center gap-0.5">
                {can.edit && (
                  <Button variant="ghost" size="icon" aria-label={`Edit ${appliesTo(c)}`} title="Edit" onClick={() => setEditing(c)}>
                    <Pencil />
                  </Button>
                )}
                {can.delete && (
                  <Button variant="ghost" size="icon" aria-label={`Delete ${appliesTo(c)}`} title="Delete" onClick={() => setRemoving(c)}>
                    <Trash2 />
                  </Button>
                )}
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <PageContainer full>
      <PageHead
        title="SR Attendance Config"
        subtitle="Working hours and check-in rules of the sales force. The most specific active config applies: office + designation, then designation, then office, then the business unit default."
        breadcrumbs={[{ label: configuration.label, href: rtmPaths.configuration }]}
        actions={
          <>
            <Link href={rtmPaths.configuration} className={buttonClasses()}>
              <ArrowLeft /> Back
            </Link>
            {can.create && data && (
              <Button variant="primary" onClick={() => setEditing("new")}>
                <Plus /> Attendance Config
              </Button>
            )}
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {list.error ? (
          <ErrorState message={list.error.message} onRetry={list.reload} />
        ) : !data ? (
          <LoadingState />
        ) : (
          <>
            <Card className="flex flex-wrap items-end gap-4 p-4">
              <BusinessUnitField units={data.businessUnits} value={data.businessUnitId} onChange={setUnit} className="w-full max-w-sm" />
              {!hasDefault && data.configs.length > 0 && (
                <p className="text-xs text-warning">No business unit default yet: employees no config matches keep the RTM Settings work start time.</p>
              )}
            </Card>
            <Card>
              <DataTable
                rows={data.configs}
                columns={columns}
                getRowId={(c) => c.id}
                getRowLabel={(c) => appliesTo(c)}
                modifiedAt={(c) => c.updatedAt}
                search={{ placeholder: "Search office or designation…", match: (c, q) => appliesTo(c).toLowerCase().includes(q) }}
                emptyState={
                  <EmptyState title="No attendance config yet">
                    Until one is added, late check-ins follow the single Work start time in RTM Settings. Start with the business unit default.
                  </EmptyState>
                }
              />
            </Card>
          </>
        )}
      </div>
      {editing && data && (
        <AttendanceConfigForm
          key={editing === "new" ? "new" : editing.id}
          config={editing === "new" ? null : editing}
          list={data}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={!!removing}
        title="Delete attendance config"
        message={removing ? `Delete the config for ${appliesTo(removing)}? Its employees fall back to the next matching config.` : ""}
        busy={!!removing && busy === removing.id}
        onConfirm={remove}
        onClose={() => setRemoving(null)}
      />
    </PageContainer>
  );
}

// ── Form ─────────────────────────────────────────────────────────────────────

interface FormValues {
  officeId: string;
  designation: string;
  inTime: string;
  lateGraceMin: string;
  outTime: string;
  earlyLeaveGraceMin: string;
  halfDayAfter: string;
  absentAfter: string;
  minWorkHours: string;
  checkInPlace: CheckInPlace;
  latitude: string;
  longitude: string;
  radiusM: string;
  outsideAction: OutsideAction;
  maxAccuracyM: string;
  selfieOnCheckIn: boolean;
  selfieOnCheckOut: boolean;
  firstVisitWithinMin: string;
  autoCheckOut: AutoCheckOut;
  manualAllowed: boolean;
  manualNeedsApproval: boolean;
  isActive: boolean;
}

const str = (v: number | string | null) => (v === null ? "" : String(v));

function initial(c: AttendanceConfigRow | null): FormValues {
  return {
    officeId: c?.officeId ?? "",
    designation: c?.designation ?? "",
    inTime: c?.inTime ?? "09:00",
    lateGraceMin: str(c?.lateGraceMin ?? 15),
    outTime: c?.outTime ?? "18:00",
    earlyLeaveGraceMin: str(c?.earlyLeaveGraceMin ?? 0),
    halfDayAfter: c?.halfDayAfter ?? "",
    absentAfter: c?.absentAfter ?? "",
    minWorkHours: str(c?.minWorkHours ?? null),
    checkInPlace: c?.checkInPlace ?? "ANYWHERE",
    latitude: str(c?.latitude ?? null),
    longitude: str(c?.longitude ?? null),
    radiusM: str(c?.radiusM ?? null),
    outsideAction: c?.outsideAction ?? "FLAG",
    maxAccuracyM: str(c?.maxAccuracyM ?? null),
    selfieOnCheckIn: c?.selfieOnCheckIn ?? false,
    selfieOnCheckOut: c?.selfieOnCheckOut ?? false,
    firstVisitWithinMin: str(c?.firstVisitWithinMin ?? null),
    autoCheckOut: c?.autoCheckOut ?? "OFF",
    manualAllowed: c?.manualAllowed ?? true,
    manualNeedsApproval: c?.manualNeedsApproval ?? true,
    isActive: c?.isActive ?? true,
  };
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-3 border-t border-line pt-3 first:border-0 first:pt-0">
      <legend className="sr-only">{title}</legend>
      <div>
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {hint && <p className="text-xs text-ink-muted">{hint}</p>}
      </div>
      {children}
    </fieldset>
  );
}

function AttendanceConfigForm({ config, list, onClose, onSaved }: { config: AttendanceConfigRow | null; list: ConfigList; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [v, setV] = useState<FormValues>(() => initial(config));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setV((current) => ({ ...current, [key]: value }));
    setErrors((current) => (current[key] ? { ...current, [key]: "" } : current));
  };
  const text = (key: keyof FormValues) => (e: { target: { value: string } }) => set(key, e.target.value as never);
  const err = (key: keyof FormValues) => errors[key] || undefined;
  // A designation no employee has yet (typed earlier) stays selectable.
  const designations = [...new Set([...list.designations, ...(v.designation ? [v.designation] : [])])];

  const pickHere = async () => {
    setLocating(true);
    try {
      const p = await readPosition();
      setV((current) => ({ ...current, latitude: p.latitude.toFixed(7), longitude: p.longitude.toFixed(7) }));
      setErrors((current) => ({ ...current, latitude: "", longitude: "" }));
      toast.success(`Location set (accuracy about ${Math.round(p.accuracy)} m).`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLocating(false);
    }
  };

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    setSaving(true);
    const body = { ...v, businessUnitId: list.businessUnitId };
    try {
      if (config) await rtmApi.put(`configuration/attendance/${config.id}`, body);
      else await rtmApi.post("configuration/attendance", body);
      toast.success(`${appliesTo({ officeName: list.offices.find((o) => o.id === v.officeId)?.name ?? null, designation: v.designation || null })}: config ${config ? "saved" : "created"}.`);
      onSaved();
    } catch (error) {
      if (error instanceof ApiClientError && error.fieldErrors) setErrors(Object.fromEntries(Object.entries(error.fieldErrors).map(([k, m]) => [k, m[0] ?? ""])));
      toast.error(errorMessage(error));
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      size="xl"
      title={config ? "Edit Attendance Config" : "Create Attendance Config"}
      description="Times are Bangladesh time. Leave an optional field empty to switch that rule off."
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <Button type="button" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={saving}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Section title="Applies to" hint="Leave both empty for the business unit default.">
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectField label="Office / Branch" value={v.officeId} error={err("officeId")} onChange={text("officeId")} options={[{ value: "", label: "All offices" }, ...list.offices.map((o) => ({ value: o.id, label: o.name }))]} />
            <SelectField label="Designation" value={v.designation} error={err("designation")} onChange={text("designation")} options={[{ value: "", label: "All designations" }, ...designations.map((d) => ({ value: d, label: d }))]} />
          </div>
        </Section>

        <Section title="Working hours">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <TextField label="In Time" type="time" required value={v.inTime} error={err("inTime")} onChange={text("inTime")} />
            <TextField label="Late Grace (min)" type="number" inputMode="numeric" min={0} max={240} value={v.lateGraceMin} error={err("lateGraceMin")} hint="Check-in after In Time + this is Late." onChange={text("lateGraceMin")} />
            <TextField label="Out Time" type="time" required value={v.outTime} error={err("outTime")} onChange={text("outTime")} />
            <TextField label="Early Leave Grace (min)" type="number" inputMode="numeric" min={0} max={240} value={v.earlyLeaveGraceMin} error={err("earlyLeaveGraceMin")} hint="Check-out before Out Time − this is Early Leave." onChange={text("earlyLeaveGraceMin")} />
            <TextField label="Half Day if check-in after" type="time" value={v.halfDayAfter} error={err("halfDayAfter")} onChange={text("halfDayAfter")} />
            <TextField label="Absent if no check-in by" type="time" value={v.absentAfter} error={err("absentAfter")} onChange={text("absentAfter")} />
            <TextField label="Minimum Working Hours" type="number" inputMode="decimal" min={0.5} max={24} step={0.5} value={v.minWorkHours} error={err("minWorkHours")} hint="Fewer hours worked is a Half Day." onChange={text("minWorkHours")} />
            <SelectField label="Auto Check-out" value={v.autoCheckOut} error={err("autoCheckOut")} hint="When the SR forgets to check out." onChange={text("autoCheckOut")} options={(Object.keys(AUTO_LABELS) as AutoCheckOut[]).map((k) => ({ value: k, label: AUTO_LABELS[k] }))} />
          </div>
        </Section>

        <Section title="Check-in place" hint="Where the phone must be when the SR checks in.">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SelectField label="Check-in Place" value={v.checkInPlace} error={err("checkInPlace")} onChange={text("checkInPlace")} options={(Object.keys(PLACE_LABELS) as CheckInPlace[]).map((k) => ({ value: k, label: PLACE_LABELS[k] }))} className="lg:col-span-2" />
            {v.checkInPlace !== "ANYWHERE" && (
              <>
                <TextField label="Allowed Radius (m)" type="number" inputMode="numeric" min={10} max={50000} required value={v.radiusM} error={err("radiusM")} onChange={text("radiusM")} />
                <SelectField
                  label="Outside the radius"
                  value={v.outsideAction}
                  error={err("outsideAction")}
                  onChange={text("outsideAction")}
                  options={[
                    { value: "FLAG", label: "Allow, mark Out of area" },
                    { value: "BLOCK", label: "Block the check-in" },
                  ]}
                />
              </>
            )}
            {v.checkInPlace === "FIXED_POINT" && (
              <>
                <TextField label="Latitude" type="number" inputMode="decimal" step="any" required value={v.latitude} error={err("latitude")} onChange={text("latitude")} />
                <TextField label="Longitude" type="number" inputMode="decimal" step="any" required value={v.longitude} error={err("longitude")} onChange={text("longitude")} />
                <div className="flex items-end sm:col-span-2">
                  <Button type="button" onClick={pickHere} loading={locating}>
                    {!locating && <Crosshair />} Use my current location
                  </Button>
                </div>
              </>
            )}
            {v.checkInPlace === "NEAR_OUTLET" && <p className="text-xs text-ink-muted sm:col-span-2 lg:col-span-4">The SR must be within the radius of any approved outlet of their Sales Setup area that has a location.</p>}
          </div>
        </Section>

        <Section title="Proof">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <TextField label="GPS Accuracy Limit (m)" type="number" inputMode="numeric" min={5} max={5000} value={v.maxAccuracyM} error={err("maxAccuracyM")} hint="A less accurate position is refused." onChange={text("maxAccuracyM")} />
            <TextField label="First Outlet Visit Within (min)" type="number" inputMode="numeric" min={1} max={720} value={v.firstVisitWithinMin} error={err("firstVisitWithinMin")} hint="Flagged when the first visit comes later." onChange={text("firstVisitWithinMin")} />
            <CheckboxField label="Selfie at check-in" checked={v.selfieOnCheckIn} onChange={(e) => set("selfieOnCheckIn", e.target.checked)} className="justify-center" />
            <CheckboxField label="Selfie at check-out" checked={v.selfieOnCheckOut} onChange={(e) => set("selfieOnCheckOut", e.target.checked)} className="justify-center" />
          </div>
        </Section>

        <Section title="Manual attendance & status" hint="A supervisor entering someone's check-in / check-out by hand.">
          <div className="flex flex-wrap gap-x-6 gap-y-3">
            <CheckboxField
              label="Manual attendance allowed"
              checked={v.manualAllowed}
              onChange={(e) => {
                set("manualAllowed", e.target.checked);
                if (!e.target.checked) set("manualNeedsApproval", false);
              }}
            />
            <CheckboxField label="Manual attendance needs approval" disabled={!v.manualAllowed} checked={v.manualNeedsApproval} onChange={(e) => set("manualNeedsApproval", e.target.checked)} />
            <CheckboxField label="Active" checked={v.isActive} onChange={(e) => set("isActive", e.target.checked)} />
          </div>
        </Section>
      </div>
    </Dialog>
  );
}
