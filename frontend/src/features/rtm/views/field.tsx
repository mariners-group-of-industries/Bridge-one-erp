"use client";

import { ArrowLeft, CalendarRange, Check, Eraser, Eye, Filter, MapPin, Plus, Search, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { CONTROL, CheckboxField, SelectField, TextAreaField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { rtmPaths } from "../paths";
import { employeeTracking, outletTracking, salesLayerTransfer, srCalendarSetup, tourPlanSetup } from "../navigation";
import { monthStart, rtmApi, today, type Lookups, type TerritoryFilters } from "../services/rtm.api";
import { DateRange, FilterBar, RtmPage, SimpleTable, StatusBadge, options, useAction } from "../components/kit";
import { EMPTY_TERRITORY, LayerFields, TerritoryFields, deepestNode, nodeOf, useTerritory, type TerritoryValue } from "../components/sales-filters";
import { AttendanceDayWise } from "../components/attendance-day-wise";
import { MyFieldDay } from "../components/my-field-day";
import { TeamMap } from "../components/team-map";
import { RouteMap, STATUS_COLORS, STATUS_LABELS, formatClock, type MapOutlet, type OutletDayStatus, type RoutePoint } from "../components/route-map";

// ── SR Calendar Setup ────────────────────────────────────────────────────────

const DAY_TYPE_OPTIONS = [
  { value: "WORKING", label: "Working" },
  { value: "WEEKEND", label: "Weekend" },
  { value: "HOLIDAY", label: "Holiday" },
  { value: "LEAVE", label: "Leave" },
];

const DAY_TYPE_CLASSES: Record<string, string> = {
  WORKING: "bg-success/10 text-success border-success/30",
  WEEKEND: "bg-warning/10 text-warning border-warning/30",
  HOLIDAY: "bg-danger/10 text-danger border-danger/30",
  LEAVE: "bg-primary/10 text-primary border-primary/30",
};

interface CalendarDay {
  day: string;
  weekday: string;
  dayType: string;
  remarks: string;
  routeNodeId: string;
  routeName: string | null;
  saved: boolean;
  /** Base Point of the SR's saved routes (Edit opens on it). */
  basePointId: string | null;
}

/** One weekday of an Is Repeated calendar. */
interface WeeklyRoute {
  index: number;
  weekday: string;
  routeNodeId: string;
  routeName: string | null;
  basePointId: string | null;
}

/** Last day of a YYYY-MM month. */
const monthEndOf = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

interface CalendarRow {
  employeeId: string;
  code: string;
  name: string;
  position: string | null;
  territory: string | null;
  status: "ACTIVE" | "INACTIVE";
  from: string | null;
  to: string | null;
}

const CALENDAR_STATUS = [
  { value: "ACTIVE", label: "Active" },
  { value: "INACTIVE", label: "Inactive" },
  { value: "", label: "All" },
];

/**
 * SR Calendar Setup (as on Managerium): SR calendars by Base Point (from Sales Setup),
 * Employee and Status. Nothing is listed until a Base Point is picked.
 * Create / Edit open the month calendar.
 */
export function SrCalendarSetupView() {
  const can = useFeaturePermissions(rtmPaths.srCalendarSetup);
  const territory = useResource("rtm-sr-calendar-options", () => rtmApi.get<TerritoryFilters>("sr-calendar-setup/options"));
  const empty: { area: TerritoryValue; employeeId: string; status: string } = { area: EMPTY_TERRITORY, employeeId: "", status: "ACTIVE" };
  const [draft, setDraft] = useState(empty);
  const [applied, setApplied] = useState(empty);
  const appliedNode = nodeOf(applied.area);
  const query = { nodeId: appliedNode, employeeId: applied.employeeId, status: applied.status };
  const list = useResource(appliedNode ? `rtm-calendars-${JSON.stringify(query)}` : null, () => rtmApi.get<CalendarRow[]>("sr-calendar-setup/list", query));
  const [open, setOpen] = useState<{ employeeId: string; name?: string; code?: string } | null>(null);

  // Employees placed under the picked area in Sales Setup.
  const draftNode = nodeOf(draft.area);
  const under = new Set((territory.data?.salesForce ?? []).filter((s) => s.nodeIds.includes(draftNode)).map((s) => s.id));
  const employees = draftNode ? (territory.data?.salesForce ?? []).filter((s) => under.has(s.id)) : [];
  const statusLabel = CALENDAR_STATUS.find((s) => s.value === applied.status)?.label;
  const same = JSON.stringify(draft) === JSON.stringify(applied);

  const columns: Column<CalendarRow>[] = [
    { id: "sl", header: "SL", cell: (_row, index) => <span className="tabular-nums">{index + 1}</span> },
    { id: "name", header: "Employee Name", cell: (row) => <span className="font-medium text-ink">{row.name} <span className="text-ink-faint">({row.code})</span></span> },
    { id: "position", header: "Position", cell: (row) => row.position ?? "—" },
    { id: "territory", header: "Territory", cell: (row) => row.territory ?? "—" },
    { id: "status", header: "Status", cell: (row) => <Badge variant={row.status === "ACTIVE" ? "success" : "neutral"}>{row.status === "ACTIVE" ? "Active" : "Inactive"}</Badge> },
    {
      id: "action",
      header: "Action",
      cell: (row) => (
        <Button variant="ghost" size="sm" onClick={() => setOpen({ employeeId: row.employeeId, name: row.name, code: row.code })}>
          {can.edit ? "Edit" : "View"}
        </Button>
      ),
    },
  ];

  return (
    <RtmPage
      page={srCalendarSetup}
      actions={
        !open && can.create && (
        <Button variant="primary" onClick={() => setOpen({ employeeId: "" })}>
          <Plus aria-hidden="true" />
          SR Calendar Create
        </Button>
        )
      }
    >
      {!open && (
      <>
      <FilterBar>
        <span className="flex w-full items-center gap-2 text-xs text-ink-muted">
          <Filter aria-hidden="true" className="size-3.5" />
          Filter By {statusLabel && <Badge variant="primary">Status: {statusLabel}</Badge>}
        </span>
        <TerritoryFields
          basePointOnly
          withSr={false}
          territory={territory.data}
          value={draft.area}
          onChange={(area) => setDraft((d) => ({ ...d, area, employeeId: employees.some((s) => s.id === d.employeeId) && nodeOf(area) === draftNode ? d.employeeId : "" }))}
        />
        <SelectField
          label="Employee"
          className="w-64"
          value={draft.employeeId}
          disabled={!draftNode}
          onChange={(e) => setDraft((d) => ({ ...d, employeeId: e.target.value }))}
          options={options(employees, (s) => `${s.name} (${s.code})`, (s) => s.id, !draftNode ? "Pick a base point first" : employees.length ? "All employees" : "No employees here")}
        />
        <SelectField label="Status" className="w-44" value={draft.status} onChange={(e) => setDraft((d) => ({ ...d, status: e.target.value }))} options={CALENDAR_STATUS} />
        <Button variant="primary" disabled={!draftNode} title={draftNode ? undefined : "Pick a base point first"} loading={list.loading && same} onClick={() => (same ? list.reload() : setApplied(draft))}>
          View
        </Button>
      </FilterBar>

      {territory.error ? (
        <ErrorState message={territory.error.message} onRetry={territory.reload} />
      ) : !territory.data ? (
        <LoadingState />
      ) : !territory.data.layers.some((layer) => layer.nodes.length) ? (
        <Card><EmptyState title="No Sales Setup area available" /></Card>
      ) : !appliedNode ? (
        <Card>
          <EmptyState title="Pick a base point">Choose the Base Point, then View.</EmptyState>
        </Card>
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : list.data.length === 0 ? (
        <Card>
          <EmptyState title="No Data Found">{can.create ? "Try changing the filters, or add one with SR Calendar Create." : "Try changing the filters."}</EmptyState>
        </Card>
      ) : (
        <DataTable sheet rows={list.data} getRowId={(row) => row.employeeId} getRowLabel={(row) => row.name} columns={columns} />
      )}
      </>
      )}

      {open && (
        <SrCalendarForm
          employeeId={open.employeeId}
          canSave={open.employeeId ? can.edit : can.create}
          srs={open.name && !territory.data?.salesForce.some((s) => s.id === open.employeeId)
            ? [...(territory.data?.salesForce ?? []), { id: open.employeeId, name: open.name, code: open.code ?? "", designation: null }]
            : territory.data?.salesForce ?? []}
          territory={territory.data}
          onBack={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            list.reload();
          }}
        />
      )}
    </RtmPage>
  );
}

const DATE_DMY = (date: string) => `${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}`;
const DAY_NAME = (weekday: string) => weekday.charAt(0) + weekday.slice(1).toLowerCase();

/**
 * Create / Edit SR Calendar Setup (as on Managerium): Base Point and Employee, then
 * - Is Repeated: the 7 weekdays, a Route for each; saved, the same route comes back every 7 days;
 * - otherwise From Date – To Date: every date in it with its Category (day type) and Route.
 */
function SrCalendarForm({
  employeeId: initial,
  srs,
  canSave,
  territory,
  onBack,
  onSaved,
}: {
  employeeId: string;
  srs: Lookups["srs"];
  canSave: boolean;
  territory: TerritoryFilters | undefined;
  onBack: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const creating = !initial;
  const pointOf = (id: string) => territory?.basePoints.find((bp) => territory.salesForce.find((s) => s.id === id)?.nodeIds.includes(bp.id))?.id ?? "";
  const thisMonth = today().slice(0, 7);
  const [repeated, setRepeated] = useState(false);
  // Sales Setup area (National › Division › Territory › Base Point); the calendar needs the Base Point.
  const [area, setArea] = useState<TerritoryValue>(() => ({ ...EMPTY_TERRITORY, basePointId: initial ? pointOf(initial) : "" }));
  const basePointId = area.basePointId;
  const [employeeId, setEmployeeId] = useState(initial);
  const [range, setRange] = useState({ from: monthStart(), to: monthEndOf(thisMonth) });
  // What Generate loaded (Edit loads the current month straight away).
  type Loaded = { employeeId: string; weekly: true } | { employeeId: string; weekly: false; from: string; to: string };
  const [generated, setGenerated] = useState<Loaded | null>(initial ? { employeeId: initial, weekly: false, from: monthStart(), to: monthEndOf(thisMonth) } : null);
  const calendar = useResource(generated && !generated.weekly ? `rtm-calendar-${generated.employeeId}-${generated.from}-${generated.to}` : null, () =>
    rtmApi.get<CalendarDay[]>("sr-calendar-setup", { employeeId: generated!.employeeId, from: (generated as { from: string }).from, to: (generated as { to: string }).to }),
  );
  const weekly = useResource(generated?.weekly ? `rtm-calendar-weekly-${generated.employeeId}` : null, () =>
    rtmApi.get<WeeklyRoute[]>("sr-calendar-setup", { employeeId: generated!.employeeId, weekly: "1" }),
  );
  const [rows, setRows] = useState<Record<string, { dayType: string; routeNodeId: string }>>({});
  const [weekRoutes, setWeekRoutes] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<{ basePointId?: string; employeeId?: string; from?: string; to?: string }>({});
  const [saving, setSaving] = useState(false);

  const days = calendar.data ?? [];
  const week = weekly.data ?? [];
  // Edit: an SR not assigned in Sales Setup opens on the Base Point of their saved routes.
  const effectivePoint = basePointId || days[0]?.basePointId || week[0]?.basePointId || "";
  const shownArea: TerritoryValue = effectivePoint && !basePointId ? { ...EMPTY_TERRITORY, basePointId: effectivePoint } : area;
  // Only the sales force placed under the picked area (Edit keeps its SR).
  const picked = nodeOf(shownArea);
  const under = new Set((territory?.salesForce ?? []).filter((s) => picked && s.nodeIds.includes(picked)).map((s) => s.id));
  const employees = srs.filter((s) => under.has(s.id) || (!creating && s.id === employeeId));
  // The SR's own routes (Sales Setup: on the base point, or the routes they are placed on), in Sales Setup order (code).
  const assigned = new Set(territory?.salesForce.find((s) => s.id === employeeId)?.nodeIds ?? []);
  const atPoint = (territory?.routes ?? []).filter((r) => r.parentId === effectivePoint);
  const routes = (atPoint.some((r) => assigned.has(r.id)) ? atPoint.filter((r) => assigned.has(r.id)) : atPoint).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  const rowOf = (d: CalendarDay) => rows[d.day] ?? { dayType: d.dayType, routeNodeId: d.routeNodeId };
  const routeOfWeekday = (w: WeeklyRoute) => weekRoutes[w.weekday] ?? w.routeNodeId;
  const loaded = generated?.weekly ? weekly : calendar;

  function generate() {
    if (!basePointId && effectivePoint) setArea({ ...EMPTY_TERRITORY, basePointId: effectivePoint });
    const next = {
      basePointId: effectivePoint ? undefined : "Select down to the base point.",
      employeeId: employeeId ? undefined : "Select the employee.",
      from: repeated || range.from ? undefined : "Pick the from date.",
      to: repeated ? undefined : !range.to ? "Pick the to date." : range.from && range.to < range.from ? "To Date must be on or after From Date." : undefined,
    };
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;
    setRows({});
    setWeekRoutes({});
    const target: Loaded = repeated ? { employeeId, weekly: true } : { employeeId, weekly: false, from: range.from, to: range.to };
    if (JSON.stringify(target) === JSON.stringify(generated)) loaded.reload();
    else setGenerated(target);
  }

  async function save() {
    if (!canSave) return;
    if (!generated || !loaded.data) {
      toast.error("Select the base point and employee, then Generate.");
      return;
    }
    setSaving(true);
    const submit = creating ? rtmApi.post : rtmApi.put;
    try {
      if (generated.weekly) {
        const result = await submit<{ from: string; to: string }>("sr-calendar-setup", {
          employeeId: generated.employeeId,
          routes: week.map((w) => ({ weekday: w.weekday, routeNodeId: routeOfWeekday(w) || undefined })),
        });
        toast.success(`SR calendar saved: the routes repeat every week from ${DATE_DMY(result.from)} to ${DATE_DMY(result.to)}.`);
      } else {
        await submit("sr-calendar-setup", {
          employeeId: generated.employeeId,
          days: days.map((d) => ({ day: d.day, dayType: rowOf(d).dayType, routeNodeId: (rowOf(d).dayType === "WORKING" && rowOf(d).routeNodeId) || undefined })),
        });
        toast.success("SR calendar saved.");
      }
      onSaved();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  /** `taken`: routes already set on another weekday (Is Repeated), left out so each route is used once a week. */
  const routeSelect = (label: string, value: string, onChange: (id: string) => void, savedName: string | null, disabled = false, taken: ReadonlySet<string> = new Set()) => (
    <select aria-label={label} value={disabled ? "" : value} disabled={disabled || !canSave} title={disabled ? "No route on a weekend, holiday or leave" : undefined} onChange={(e) => onChange(e.target.value)} className={cn(CONTROL, "h-8 w-full")}>
      <option value="">{disabled ? "—" : "Select Route"}</option>
      {/* A saved route that is no longer under this base point still shows. */}
      {value && !routes.some((r) => r.id === value) && <option value={value}>{savedName ?? "Saved route"}</option>}
      {routes
        .filter((r) => r.id === value || !taken.has(r.id))
        .map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
    </select>
  );
  /** Routes set on the other weekdays than `weekday`. */
  const takenBesides = (weekday: string) => new Set(week.filter((w) => w.weekday !== weekday).map(routeOfWeekday).filter(Boolean));

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <div className="flex items-center gap-2 px-4 py-3">
          <Button variant="ghost" size="icon" aria-label="Back to SR Calendar Setup" onClick={onBack} disabled={saving}>
            <ArrowLeft />
          </Button>
          <h2 className="text-base font-semibold text-ink">{creating ? "Create SR Calendar Setup" : canSave ? "Edit SR Calendar Setup" : "View SR Calendar"}</h2>
          {canSave && <Button variant="primary" className="ml-auto" loading={saving} disabled={!loaded.data} onClick={save}>
            Save
          </Button>}
        </div>
      </Card>

      <Card>
        <div className="flex flex-col gap-3 p-4">
          <CheckboxField
            label="Is Repeated"
            checked={repeated}
            onChange={(e) => {
              setRepeated(e.target.checked);
              setGenerated(null);
              setRows({});
              setWeekRoutes({});
            }}
          />
          <div className="flex flex-wrap items-end gap-3">
            <TerritoryFields
              basePointOnly
              required
              withSr={false}
              territory={territory}
              value={shownArea}
              onChange={(next) => {
                setArea(next);
                setRows({});
                setWeekRoutes({});
                setErrors((e) => ({ ...e, basePointId: undefined }));
                // Edit keeps the SR; Create keeps it only while it is under the new pick.
                const n = nodeOf(next);
                if (creating && !(territory?.salesForce ?? []).some((s) => s.id === employeeId && n && s.nodeIds.includes(n))) {
                  setEmployeeId("");
                  setGenerated(null);
                }
              }}
            />
            <SelectField
              label="Employee"
              required
              className="w-64"
              value={employeeId}
              error={errors.employeeId}
              disabled={!creating}
              onChange={(e) => {
                setEmployeeId(e.target.value);
                setGenerated(null);
              }}
              options={options(employees, (s) => `${s.name} (${s.code})`, (s) => s.id, !picked ? "Pick a base point first" : employees.length ? "Select Employee" : "No employees here")}
            />
            {!repeated && (
              <>
                <TextField label="From Date" required type="date" className="w-44" max={range.to || undefined} value={range.from} error={errors.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
                <TextField label="To Date" required type="date" className="w-44" min={range.from || undefined} value={range.to} error={errors.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
              </>
            )}
            <Button variant="primary" loading={loaded.loading} onClick={generate}>
              Generate
            </Button>
          </div>
          {repeated && <p className="text-xs text-ink-muted">Set a route for each weekday. Saved, the same route comes back every 7 days (from today, for a year). Dates marked Holiday or Leave keep that.</p>}
          {effectivePoint && routes.length === 0 && <p className="text-xs text-warning">This base point has no routes yet. Add them under it in Sales Setup.</p>}
          {errors.basePointId && <p role="alert" className="text-xs text-danger">{errors.basePointId}</p>}
          {creating && picked && employees.length === 0 && <p className="text-xs text-warning">Nobody is placed under this area in Sales Setup. Assign the SR there first.</p>}
        </div>
      </Card>

      <Card>
        {!generated ? (
          <EmptyState title="No Data Found">{repeated ? "Select the base point and employee, then Generate." : "Select the base point, employee and dates, then Generate."}</EmptyState>
        ) : loaded.error ? (
          <ErrorState message={loaded.error.message} onRetry={loaded.reload} />
        ) : !loaded.data ? (
          <LoadingState />
        ) : generated.weekly ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-accent-soft text-xs font-semibold text-ink">
                <tr>
                  <th scope="col" className="w-24 px-3 py-2 text-center">Date</th>
                  <th scope="col" className="w-36 px-3 py-2 text-center">Day</th>
                  <th scope="col" className="px-3 py-2 text-left">Route Name</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {week.map((w) => (
                  <tr key={w.weekday}>
                    <td className="px-3 py-1.5 text-center tabular-nums">{w.index}</td>
                    <td className="px-3 py-1.5 text-center">{DAY_NAME(w.weekday)}</td>
                    <td className="px-3 py-1">{routeSelect(`Route for every ${DAY_NAME(w.weekday)}`, routeOfWeekday(w), (id) => setWeekRoutes((cur) => ({ ...cur, [w.weekday]: id })), w.routeName, false, takenBesides(w.weekday))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="max-h-[65vh] overflow-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="sticky top-0 z-10 bg-accent-soft text-xs font-semibold text-ink">
                <tr>
                  <th scope="col" className="w-32 px-3 py-2 text-center">Date</th>
                  <th scope="col" className="w-36 px-3 py-2 text-center">Day</th>
                  <th scope="col" className="w-56 px-3 py-2 text-left">Category</th>
                  <th scope="col" className="px-3 py-2 text-left">Route Name</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {days.map((d) => {
                  const row = rowOf(d);
                  const off = row.dayType !== "WORKING";
                  return (
                    <tr key={d.day} className={cn(off && "bg-canvas")}>
                      <td className="px-3 py-1.5 text-center tabular-nums">{DATE_DMY(d.day)}</td>
                      <td className="px-3 py-1.5 text-center">{DAY_NAME(d.weekday)}</td>
                      <td className="px-3 py-1">
                        <select
                          aria-label={`Category for ${DATE_DMY(d.day)}`}
                          value={row.dayType}
                          disabled={!canSave}
                          onChange={(e) => setRows((current) => ({ ...current, [d.day]: { dayType: e.target.value, routeNodeId: e.target.value === "WORKING" ? row.routeNodeId : "" } }))}
                          className={cn(CONTROL, "h-8 w-full", DAY_TYPE_CLASSES[row.dayType])}
                        >
                          {DAY_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-1">{routeSelect(`Route for ${DATE_DMY(d.day)}`, row.routeNodeId, (id) => setRows((current) => ({ ...current, [d.day]: { ...row, routeNodeId: id } })), d.routeName, off)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

// ── Tour Plan Setup ──────────────────────────────────────────────────────────

interface Tsm {
  id: string;
  code: string;
  name: string;
  designation: string | null;
  territories: string[];
}

interface PlanDay {
  date: string;
  dayType: string | null;
  dayRemarks: string | null;
  plan: { id: string; priority: string | null; activity: string | null; pointNodeId: string | null; point: string | null; startTime: string | null; endTime: string | null; remarks: string | null; status: string; approvedBy: string | null } | null;
}

interface PlanMonth {
  days: PlanDay[];
  points: { id: string; name: string; layer: string; level: number }[];
}

interface PlanRow {
  date: string;
  priority: string;
  activity: string;
  pointNodeId: string;
  startTime: string;
  endTime: string;
  remarks: string;
}

const PRIORITIES = [
  { value: "", label: "—" },
  { value: "HIGH", label: "High" },
  { value: "MEDIUM", label: "Medium" },
  { value: "LOW", label: "Low" },
];
const ACTIVITIES = ["Market visit", "Outlet visit", "Distributor visit", "Route ride", "Market survey", "Meeting", "Training", "Office work", "Leave", "Holiday"];
const TOUR_LABELS = { PENDING: "Pending approval", APPROVED: "Approved", REJECTED: "Rejected" };
const WEEKDAY = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
const OFF_DAY: Record<string, string> = { WEEKEND: "Weekend", HOLIDAY: "Holiday", LEAVE: "Leave" };
const emptyRow = (d: PlanDay): PlanRow => ({
  date: d.date,
  priority: d.plan?.priority ?? "",
  activity: d.plan?.activity ?? (d.dayType && OFF_DAY[d.dayType] ? (d.dayType === "LEAVE" ? "Leave" : "Holiday") : ""),
  pointNodeId: d.plan?.pointNodeId ?? "",
  startTime: d.plan?.startTime ?? (d.dayType && OFF_DAY[d.dayType] ? "" : "09:00"),
  endTime: d.plan?.endTime ?? (d.dayType && OFF_DAY[d.dayType] ? "" : "17:00"),
  remarks: d.plan?.remarks ?? "",
});

interface TourPlanListRow {
  employeeId: string;
  code: string;
  name: string;
  designation: string | null;
  territories: string[];
  year: number;
  month: number;
  days: number;
  pending: number;
  approved: number;
  rejected: number;
  status: "PENDING" | "APPROVED" | "REJECTED";
}

type PlanTarget = { employeeId: string; year: string; month: string };
const monthValue = (year: string, month: string) => `${year}-${month.padStart(2, "0")}`;
const monthLabel = (year: string | number, month: string | number) =>
  new Date(Date.UTC(Number(year), Number(month) - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * Tour Plan Setup (as on Managerium): Month Year and View list the employees with a
 * tour plan in that month; Create (or Edit) opens the month's plan.
 */
export function TourPlanSetupView() {
  const can = useFeaturePermissions(rtmPaths.tourPlanSetup);
  const now = new Date();
  const [draft, setDraft] = useState(monthValue(String(now.getFullYear()), String(now.getMonth() + 1)));
  const [applied, setApplied] = useState(draft);
  const [year, month] = applied.split("-");
  const list = useResource(`rtm-tour-list-${applied}`, () => rtmApi.get<TourPlanListRow[]>("tour-plan-setup/list", { year, month: String(Number(month)) }));
  const [open, setOpen] = useState<PlanTarget | null>(null);
  const { busy, run } = useAction(list.reload);
  const columns: Column<TourPlanListRow>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => <span className="tabular-nums">{i + 1}</span>, className: "w-12 text-right" },
    {
      id: "employee",
      header: "Employee",
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-medium text-ink">
            {r.name} <span className="text-ink-faint">({r.code})</span>
          </span>
          {r.territories.length > 0 && <span className="text-[12px] text-ink-muted">{r.territories.join(", ")}</span>}
        </span>
      ),
      sortValue: (r) => r.name,
    },
    { id: "designation", header: "Designation", cell: (r) => r.designation ?? "—" },
    { id: "month", header: "Month", cell: (r) => monthLabel(r.year, r.month), className: "whitespace-nowrap" },
    { id: "days", header: "Planned Days", cell: (r) => r.days, sortValue: (r) => r.days, className: "text-right tabular-nums" },
    { id: "pending", header: "Pending", cell: (r) => r.pending, className: "text-right tabular-nums" },
    { id: "approved", header: "Approved", cell: (r) => r.approved, className: "text-right tabular-nums" },
    { id: "rejected", header: "Rejected", cell: (r) => r.rejected, className: "text-right tabular-nums" },
    { id: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} labels={TOUR_LABELS} /> },
    {
      id: "action",
      header: "Action",
      cell: (r) => {
        const key = `${r.employeeId}-${r.year}-${r.month}`;
        const body = { employeeId: r.employeeId, year: r.year, month: r.month };
        return (
          <div className="flex items-center gap-0.5">
            <Button variant="ghost" size="sm" onClick={() => setOpen({ employeeId: r.employeeId, year: String(r.year), month: String(r.month) })}>
              {can.edit ? "Edit" : "View"}
            </Button>
            {can.approve && r.pending > 0 && (
              <>
                <Button variant="ghost" size="icon" aria-label={`Approve ${r.name}'s pending days`} title="Approve every pending day" className="hover:text-success" loading={busy === `a-${key}`} onClick={() => run(`a-${key}`, () => rtmApi.post("tour-plan-setup/month/approve", body), `${r.name}: ${r.pending} day(s) approved.`)}>
                  {busy !== `a-${key}` && <Check />}
                </Button>
                <Button variant="ghost" size="icon" aria-label={`Reject ${r.name}'s pending days`} title="Reject every pending day" className="hover:text-danger" loading={busy === `r-${key}`} onClick={() => run(`r-${key}`, () => rtmApi.post("tour-plan-setup/month/reject", body), `${r.name}: ${r.pending} day(s) rejected.`)}>
                  {busy !== `r-${key}` && <X />}
                </Button>
              </>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <RtmPage
      page={tourPlanSetup}
      actions={
        !open &&
        can.create && (
          <Button variant="primary" onClick={() => setOpen({ employeeId: "", year, month: String(Number(month)) })}>
            <Plus aria-hidden="true" /> Create
          </Button>
        )
      }
    >
      {open ? (
        <TourPlanForm
          initial={open}
          onBack={() => {
            setOpen(null);
            list.reload();
          }}
        />
      ) : (
        <>
          <FilterBar>
            <TextField label="Month Year" required type="month" className="w-48" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <Button variant="primary" className="mb-px" loading={list.loading} onClick={() => (draft === applied ? list.reload() : setApplied(draft))}>
              {!list.loading && <Eye />} View
            </Button>
          </FilterBar>
          {list.error ? (
            <ErrorState message={list.error.message} onRetry={list.reload} />
          ) : !list.data ? (
            <LoadingState />
          ) : list.data.length === 0 ? (
            <Card>
              <EmptyState title="No Data Found">No tour plan for {monthLabel(year, month)}. Make one with Create.</EmptyState>
            </Card>
          ) : (
            <DataTable sheet rows={list.data} columns={columns} getRowId={(r) => r.employeeId} getRowLabel={(r) => r.name} />
          )}
        </>
      )}
    </RtmPage>
  );
}

/**
 * Create / Edit Tour Plan Setup: pick the employee and month (Full Month), Generate
 * the month (one row per day, weekends / holidays / leave from the SR calendar
 * marked), fill each day and Save. Saved days wait for approval; approved days are locked.
 */
function TourPlanForm({ initial, onBack }: { initial: PlanTarget; onBack: () => void }) {
  const toast = useToast();
  const tsms = useResource("rtm-tour-tsms", () => rtmApi.get<Tsm[]>("tour-plan-setup/tsms"));
  const can = useFeaturePermissions(rtmPaths.tourPlanSetup);
  const creating = !initial.employeeId;
  const [employeeId, setEmployeeId] = useState(initial.employeeId);
  const [period, setPeriod] = useState(monthValue(initial.year, initial.month));
  const [year, month] = [period.split("-")[0], String(Number(period.split("-")[1]))];
  // Edit opens the employee's month straight away; Create waits for Generate.
  const [target, setTarget] = useState<PlanTarget | null>(creating ? null : initial);
  const data = useResource(target ? `rtm-tour-month-${target.employeeId}-${target.year}-${target.month}` : null, () => rtmApi.get<PlanMonth>("tour-plan-setup/month", target!));
  const [rows, setRows] = useState<Record<string, PlanRow>>({});
  const [loadedKey, setLoadedKey] = useState("");
  const [saving, setSaving] = useState(false);
  const { busy, run } = useAction(data.reload);
  const dataKey = data.data ? `${target?.employeeId}-${target?.year}-${target?.month}-${JSON.stringify(data.data.days.map((d) => d.plan?.id ?? ""))}` : "";
  // Fill the grid from what was loaded (once per load, so edits are kept while typing).
  if (data.data && dataKey !== loadedKey) {
    setLoadedKey(dataKey);
    setRows(Object.fromEntries(data.data.days.map((d) => [d.date, emptyRow(d)])));
  }
  const generate = () => {
    if (!employeeId) {
      toast.error("Choose the employee.");
      return;
    }
    const next = { employeeId, year, month };
    if (target && JSON.stringify(target) === JSON.stringify(next)) {
      setLoadedKey("");
      data.reload();
    } else setTarget(next);
  };
  const locked = (d: PlanDay) => d.plan?.status === "APPROVED" || d.plan?.status === "COMPLETED";
  const setRow = (date: string, patch: Partial<PlanRow>) => setRows((r) => ({ ...r, [date]: { ...r[date], ...patch } }));
  const save = async () => {
    if (!target || !data.data) return;
    const days = data.data.days.filter((d) => !locked(d)).map((d) => rows[d.date]).filter((r) => r && r.activity);
    const bad = days.find((r) => r.startTime && r.endTime && r.endTime <= r.startTime);
    if (bad) {
      toast.error(`${bad.date}: the end time must be after the start time.`);
      return;
    }
    setSaving(true);
    try {
      await rtmApi.post("tour-plan-setup/month", { ...target, days });
      toast.success(`Tour plan saved: ${days.length} day(s) sent for approval.`);
      setLoadedKey("");
      data.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  const tsm = tsms.data?.find((t) => t.id === target?.employeeId);
  const points = data.data?.points ?? [];
  const editable = can.create || can.edit;
  const days = data.data?.days ?? [];

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <div className="flex items-center gap-2 px-4 py-3">
          <Button variant="ghost" size="icon" aria-label="Back to Tour Plan Setup" onClick={onBack} disabled={saving}>
            <ArrowLeft />
          </Button>
          <h2 className="text-base font-semibold text-ink">{creating ? "Create Tour Plan Setup" : "Edit Tour Plan Setup"}</h2>
          {editable && (
            <Button variant="primary" className="ml-auto" onClick={save} loading={saving} disabled={!data.data}>
              Save
            </Button>
          )}
        </div>
      </Card>
      <FilterBar>
        <SelectField
          label="Employee"
          required
          className="w-72"
          value={employeeId}
          disabled={!creating}
          onChange={(e) => setEmployeeId(e.target.value)}
          options={options(
            tsms.data,
            (t) => `${t.code} · ${t.name}${t.designation ? ` – ${t.designation}` : ""}${t.territories.length ? ` (${t.territories.join(", ")})` : ""}`,
            (t) => t.id,
            tsms.loading ? "Loading employees…" : tsms.data?.length ? "Select Employee" : "No employees found",
          )}
        />
        <TextField label="Month Year" required type="month" className="w-48" value={period} onChange={(e) => setPeriod(e.target.value)} />
        <label className="mb-1.5 inline-flex items-center gap-2 text-[13px] text-ink">
          <input type="radio" name="tour-plan-span" checked readOnly className="size-4 accent-(--primary)" /> Full Month
        </label>
        <Button variant="primary" onClick={generate} loading={data.loading} className="mb-px ml-auto">
          {!data.loading && <CalendarRange />} Generate Tour Plan
        </Button>
      </FilterBar>

      {!target ? (
        <EmptyState title="Generate a tour plan">Choose the employee and the month, then Generate Tour Plan.</EmptyState>
      ) : data.error ? (
        <ErrorState message={data.error.message} onRetry={data.reload} />
      ) : !data.data ? (
        <LoadingState />
      ) : (
        <Card>
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
            <h2 className="mr-auto text-sm font-semibold text-ink">
              Plan Setup (Full Month) · {tsm ? `${tsm.code} · ${tsm.name}` : "Tour plan"} <span className="ml-1 text-xs font-medium text-ink-muted">{new Date(Date.UTC(Number(target.year), Number(target.month) - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}</span>
            </h2>
            <span className="text-xs text-ink-muted">{days.filter((d) => d.plan).length} of {days.length} days saved</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead className="bg-grid-head text-xs text-grid-head-ink">
                <tr className="border-y border-grid-head-line">
                  {["SL", "Date", "Day", "Priority", "Activity", "Point", "Start Time", "End Time", "Remarks", "Action"].map((h) => (
                    <th key={h} scope="col" className={cn("border-r border-grid-head-line px-2 py-2 text-left font-bold whitespace-nowrap first:border-l", h === "SL" && "text-right")}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {days.map((d, i) => {
                  const r = rows[d.date] ?? emptyRow(d);
                  const off = d.dayType ? OFF_DAY[d.dayType] : undefined;
                  const ro = locked(d) || !editable;
                  return (
                    <tr key={d.date} className={cn("border-b border-line align-middle", off && "bg-canvas")}>
                      <td className="px-2 py-1 text-right tabular-nums">{i + 1}</td>
                      <td className="px-2 py-1 whitespace-nowrap tabular-nums">{d.date}</td>
                      <td className="px-2 py-1 whitespace-nowrap">
                        {WEEKDAY(d.date)}
                        {off && <span className="ml-1 text-[12px] font-semibold text-warning">{off}</span>}
                      </td>
                      <td className="px-2 py-1">
                        <select aria-label={`Priority on ${d.date}`} disabled={ro} value={r.priority} onChange={(e) => setRow(d.date, { priority: e.target.value })} className={cn(CONTROL, "h-7 w-24")}>
                          {PRIORITIES.map((p) => (
                            <option key={p.value} value={p.value}>{p.label}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1">
                        <select aria-label={`Activity on ${d.date}`} disabled={ro} value={r.activity} onChange={(e) => setRow(d.date, { activity: e.target.value })} className={cn(CONTROL, "h-7 w-36")}>
                          <option value="">—</option>
                          {[...new Set([...ACTIVITIES, ...(r.activity ? [r.activity] : [])])].map((a) => (
                            <option key={a} value={a}>{a}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1">
                        <select aria-label={`Point on ${d.date}`} disabled={ro} value={r.pointNodeId} onChange={(e) => setRow(d.date, { pointNodeId: e.target.value })} className={cn(CONTROL, "h-7 w-44")}>
                          <option value="">—</option>
                          {points.map((p) => (
                            <option key={p.id} value={p.id}>{p.name} ({p.layer})</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1">
                        <input aria-label={`Start time on ${d.date}`} type="time" disabled={ro} value={r.startTime} onChange={(e) => setRow(d.date, { startTime: e.target.value })} className={cn(CONTROL, "h-7 w-28")} />
                      </td>
                      <td className="px-2 py-1">
                        <input aria-label={`End time on ${d.date}`} type="time" disabled={ro} value={r.endTime} min={r.startTime || undefined} onChange={(e) => setRow(d.date, { endTime: e.target.value })} className={cn(CONTROL, "h-7 w-28", r.startTime && r.endTime && r.endTime <= r.startTime && "border-danger")} />
                      </td>
                      <td className="px-2 py-1">
                        <input aria-label={`Remarks on ${d.date}`} disabled={ro} value={r.remarks} maxLength={300} placeholder={d.dayRemarks ?? ""} onChange={(e) => setRow(d.date, { remarks: e.target.value })} className={cn(CONTROL, "h-7 min-w-40")} />
                      </td>
                      <td className="px-2 py-1">
                        <div className="flex items-center gap-0.5 whitespace-nowrap">
                          {d.plan && <StatusBadge status={d.plan.status} labels={TOUR_LABELS} />}
                          {can.approve && d.plan?.status === "PENDING" && (
                            <>
                              <Button variant="ghost" size="icon" aria-label={`Approve ${d.date}`} title="Approve" className="hover:text-success" loading={busy === `a-${d.plan.id}`} onClick={() => run(`a-${d.plan!.id}`, () => rtmApi.post(`tour-plan-setup/${d.plan!.id}/approve`), `${d.date} approved.`)}>
                                {busy !== `a-${d.plan.id}` && <Check />}
                              </Button>
                              <Button variant="ghost" size="icon" aria-label={`Reject ${d.date}`} title="Reject" className="hover:text-danger" loading={busy === `r-${d.plan.id}`} onClick={() => run(`r-${d.plan!.id}`, () => rtmApi.post(`tour-plan-setup/${d.plan!.id}/reject`), `${d.date} rejected.`)}>
                                {busy !== `r-${d.plan.id}` && <X />}
                              </Button>
                            </>
                          )}
                          {!ro && (r.activity || r.priority || r.pointNodeId || r.remarks) && (
                            <Button variant="ghost" size="icon" aria-label={`Clear ${d.date}`} title="Clear the day (saved on Save)" onClick={() => setRow(d.date, { priority: "", activity: "", pointNodeId: "", remarks: "" })}>
                              <Eraser />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {editable && (
            <div className="flex justify-end border-t border-line px-4 py-2.5">
              <Button variant="primary" onClick={save} loading={saving}>
                Save tour plan
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

// ── Sales Layer Transfer ─────────────────────────────────────────────────────

interface LayerNode {
  id: string;
  code: string;
  name: string;
  layerId: string;
  layer: string;
  level: number;
  parentId: string | null;
  parent: string | null;
  children: number;
  outlets: number;
  employees: { id: string; code: string; name: string; channel: string | null }[];
}

type LayerTransferType = "TRANSFER" | "MERGE" | "EMPLOYEE" | "AREA";

interface LayerTransfer {
  id: string;
  number: string;
  transferDate: string;
  type: LayerTransferType;
  layer: string;
  source: { code: string; name: string; parent: string | null };
  destination: { code: string; name: string; parent: string | null };
  employee: string | null;
  remarks: string | null;
  status: string;
  requestedBy: string;
  approvedBy: string | null;
  appliedAt: string | null;
  updatedAt: string;
}

/** Managerium's two transfer types (EMPLOYEE / AREA are transfers raised before). */
const LAYER_TRANSFER_TYPES = [
  { value: "TRANSFER", label: "Transfer" },
  { value: "MERGE", label: "Merge" },
];
const TYPE_LABELS: Record<LayerTransferType, string> = { TRANSFER: "Transfer", MERGE: "Merge", AREA: "Transfer", EMPLOYEE: "Employee transfer" };
const LAYER_STATUS_LABELS = { PENDING: "Pending", COMPLETED: "Approved", REJECTED: "Rejected" };
const LAYER_STATUSES = [
  { value: "", label: "Select Status" },
  { value: "PENDING", label: "Pending" },
  { value: "COMPLETED", label: "Approved" },
  { value: "REJECTED", label: "Rejected" },
];
const TYPE_HINTS = {
  TRANSFER: "Everything under the From layer (its areas with all below them, or its outlets) moves under the To layer. The From layer stays.",
  MERGE: "The From layer joins the To layer: its areas, outlets, people, sales reps, customers and future plans move to the To layer, and the From layer is closed.",
};

/** Layers present in the tree, by level (several business units' layers of a level show once). */
const layersOf = (nodes: LayerNode[]) => [...new Map(nodes.map((n) => [n.level, { level: n.level, name: n.layer }])).values()].sort((a, b) => a.level - b.level);
const nodeText = (n: { name: string; parent: string | null }) => (n.parent ? `${n.name} (${n.parent})` : n.name);
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
/** What sits under a node: its areas (named after the next layer) and outlets. */
const underText = (n: LayerNode, childLayer: string | undefined) =>
  [n.children ? plural(n.children, childLayer ?? "area") : "", n.outlets ? plural(n.outlets, "outlet") : ""].filter(Boolean).join(", ") || "nothing under it";

/** Sales Layer Transfer (Managerium): list with Status, Dynamic Layers, Transfer Type and dates; Create opens the form. */
export function SalesLayerTransferView() {
  const nodes = useResource("rtm-sales-layer-nodes", () => rtmApi.get<LayerNode[]>("sales-layer-transfer/nodes"));
  const can = useFeaturePermissions(rtmPaths.salesLayerTransfer);
  const toast = useToast();
  const [draft, setDraft] = useState({ status: "", layerLevel: "", type: "", from: monthStart(), to: today() });
  // Nothing is listed until Dynamic Layers and Transfer Type are chosen and View is pressed.
  const [applied, setApplied] = useState<typeof draft | null>(null);
  const key = applied ? JSON.stringify(applied) : null;
  const list = useResource(key ? `rtm-layer-transfers-${key}` : null, () => rtmApi.get<LayerTransfer[]>("sales-layer-transfer", applied!));
  const [creating, setCreating] = useState(false);
  const [viewing, setViewing] = useState<LayerTransfer | null>(null);
  const { busy, run } = useAction(() => {
    list.reload();
    nodes.reload();
  });
  const layers = layersOf(nodes.data ?? []);
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));
  const view = () => {
    const problem = !draft.layerLevel ? "Choose the Dynamic Layers." : !draft.type ? "Choose the Transfer Type." : !draft.from || !draft.to ? "Choose the From and To dates." : null;
    if (problem) {
      toast.error(problem);
      return;
    }
    if (JSON.stringify(draft) === key) list.reload();
    else setApplied(draft);
  };
  const columns: Column<LayerTransfer>[] = [
    { id: "sl", header: "SL", cell: (_t, i) => i + 1, className: "w-12 text-right tabular-nums" },
    { id: "number", header: "Transfer ID", cell: (t) => <span className="font-mono text-xs font-semibold">{t.number}</span>, sortValue: (t) => t.number },
    {
      id: "type",
      header: "Transfer Type",
      cell: (t) =>
        t.employee ? (
          <span className="flex flex-col">
            <span>{TYPE_LABELS[t.type]}</span>
            <span className="text-[12px] text-ink-faint">{t.employee}</span>
          </span>
        ) : (
          TYPE_LABELS[t.type]
        ),
      sortValue: (t) => TYPE_LABELS[t.type],
    },
    {
      id: "source",
      header: "Source",
      cell: (t) => (
        <span className="flex flex-col">
          <span>{t.source.name}</span>
          <span className="text-[12px] text-ink-faint">
            {t.layer}
            {t.source.parent ? ` · ${t.source.parent}` : ""}
          </span>
        </span>
      ),
      sortValue: (t) => t.source.name,
    },
    {
      id: "destination",
      header: "Destination",
      cell: (t) => (
        <span className="flex flex-col">
          <span>{t.destination.name}</span>
          <span className="text-[12px] text-ink-faint">
            {t.layer}
            {t.destination.parent ? ` · ${t.destination.parent}` : ""}
          </span>
        </span>
      ),
      sortValue: (t) => t.destination.name,
    },
    { id: "status", header: "Status", cell: (t) => <StatusBadge status={t.status} labels={LAYER_STATUS_LABELS} />, sortValue: (t) => t.status },
    {
      id: "action",
      header: "Action",
      cell: (t) => (
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon" aria-label={`View ${t.number}`} title="View" onClick={() => setViewing(t)}>
            <Eye />
          </Button>
          {can.approve && t.status === "PENDING" && (
            <>
              <Button variant="ghost" size="icon" aria-label={`Approve ${t.number}`} title="Approve" className="hover:text-success" loading={busy === `a-${t.id}`} onClick={() => run(`a-${t.id}`, () => rtmApi.post(`sales-layer-transfer/${t.id}/approve`), `${t.number} approved and applied.`)}>
                {busy !== `a-${t.id}` && <Check />}
              </Button>
              <Button variant="ghost" size="icon" aria-label={`Reject ${t.number}`} title="Reject" className="hover:text-danger" loading={busy === `r-${t.id}`} onClick={() => run(`r-${t.id}`, () => rtmApi.post(`sales-layer-transfer/${t.id}/reject`), `${t.number} rejected.`)}>
                {busy !== `r-${t.id}` && <X />}
              </Button>
            </>
          )}
        </div>
      ),
      className: "w-28",
    },
  ];

  if (creating) {
    return (
      <RtmPage page={salesLayerTransfer}>
        <LayerTransferForm
          nodes={nodes.data ?? []}
          loading={nodes.loading}
          onBack={(saved) => {
            setCreating(false);
            if (saved) list.reload();
          }}
        />
      </RtmPage>
    );
  }

  return (
    <RtmPage
      page={salesLayerTransfer}
      actions={
        can.create && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" /> Sales Layer Transfer
          </Button>
        )
      }
    >
      <FilterBar>
        <SelectField label="Status" className="w-44" value={draft.status} onChange={(e) => set({ status: e.target.value })} options={LAYER_STATUSES} />
        <SelectField
          label="Dynamic Layers"
          required
          className="w-48"
          value={draft.layerLevel}
          onChange={(e) => set({ layerLevel: e.target.value })}
          options={[{ value: "", label: nodes.loading ? "Loading layers…" : "Select Dynamic Layers" }, ...layers.map((l) => ({ value: String(l.level), label: l.name }))]}
        />
        <SelectField label="Transfer Type" required className="w-48" value={draft.type} onChange={(e) => set({ type: e.target.value })} options={[{ value: "", label: "Select Transfer Type" }, ...LAYER_TRANSFER_TYPES]} />
        <DateRange from={draft.from} to={draft.to} onChange={(from, to) => set({ from, to })} />
        <Button variant="primary" loading={list.loading} onClick={view} className="mb-px">
          {!list.loading && <Eye />} View
        </Button>
      </FilterBar>
      {!applied ? (
        <Card>
          <EmptyState title="No Data Found">Choose the Dynamic Layers and Transfer Type, then press View.</EmptyState>
        </Card>
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <Card>
          <DataTable sheet rows={list.data} columns={columns} getRowId={(t) => t.id} getRowLabel={(t) => t.number} emptyState={<EmptyState title="No Data Found">Try changing the filters.</EmptyState>} />
        </Card>
      )}
      {viewing && (
        <Dialog open size="lg" title={`Sales Layer Transfer ${viewing.number}`} description={`${TYPE_LABELS[viewing.type]} · ${viewing.layer}`} onClose={() => setViewing(null)} footer={<Button onClick={() => setViewing(null)}>Close</Button>}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[13px]">
            {(
              [
                ["Date", viewing.transferDate],
                ["Status", <StatusBadge key="s" status={viewing.status} labels={LAYER_STATUS_LABELS} />],
                ["From Source Layer", nodeText(viewing.source)],
                ["To Source Layer", nodeText(viewing.destination)],
                ["Employee", viewing.employee],
                ["Requested by", viewing.requestedBy],
                ["Approved by", viewing.approvedBy],
                ["Applied", viewing.appliedAt ? formatDateTime(viewing.appliedAt) : null],
                ["Remarks", viewing.remarks],
              ] as [string, ReactNode][]
            ).map(([label, value]) => (
              <div key={label} className="flex flex-col">
                <dt className="text-xs font-medium text-ink-muted">{label}</dt>
                <dd className="text-ink">{value || "—"}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      )}
    </RtmPage>
  );
}

/** Managerium's Sales Layer Transfer form: Effective Portion (layer, type), Layer Portion (from, to, remarks), Save. */
function LayerTransferForm({ nodes, loading, onBack }: { nodes: LayerNode[]; loading: boolean; onBack: (saved: boolean) => void }) {
  const toast = useToast();
  const layers = layersOf(nodes);
  const [level, setLevel] = useState("");
  const [type, setType] = useState<"" | "TRANSFER" | "MERGE">("");
  const [sourceId, setSourceId] = useState("");
  const [destinationId, setDestinationId] = useState("");
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);
  const onLayer = nodes.filter((n) => String(n.level) === level);
  const childLayer = layers.find((l) => String(l.level - 1) === level)?.name;
  const source = nodes.find((n) => n.id === sourceId);
  const destination = nodes.find((n) => n.id === destinationId);
  // A transfer needs something under the From layer; a merge can fold any node.
  const sources = type === "TRANSFER" ? onLayer.filter((n) => n.children > 0 || n.outlets > 0) : onLayer;
  // Same layer and business unit (the layer id is per business unit).
  const destinations = onLayer.filter((n) => n.id !== sourceId && (!source || n.layerId === source.layerId));
  const ready = !!level && !!type;
  const submit = async () => {
    const problem = !level ? "Choose the Dynamic Layers." : !type ? "Choose the Transfer Type." : !sourceId ? "Choose the From Source Layer." : !destinationId ? "Choose the To Source Layer." : null;
    if (problem) {
      toast.error(problem);
      return;
    }
    setSaving(true);
    try {
      await rtmApi.post("sales-layer-transfer", { type, sourceNodeId: sourceId, destinationNodeId: destinationId, remarks });
      toast.success(`${type === "MERGE" ? "Merge" : "Transfer"} sent for approval. It is applied once approved.`);
      onBack(true);
    } catch (error) {
      toast.error(errorMessage(error));
      setSaving(false);
    }
  };
  const portion = (title: string) => (
    <div className="flex items-center gap-3">
      <span aria-hidden="true" className="h-px w-16 bg-line" />
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      <span aria-hidden="true" className="h-px flex-1 bg-line" />
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <div className="flex items-center gap-2 px-4 py-3">
          <Button variant="ghost" size="icon" aria-label="Back to Sales Layer Transfer" onClick={() => onBack(false)} disabled={saving}>
            <ArrowLeft />
          </Button>
          <h2 className="text-base font-semibold text-ink">Sales Layer Transfer</h2>
          <Button variant="primary" className="ml-auto" onClick={submit} loading={saving}>
            Save
          </Button>
        </div>
      </Card>
      <Card>
        <div className="flex flex-col gap-4 p-4">
          {portion("Effective Portion")}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SelectField
              label="Dynamic Layers"
              required
              value={level}
              onChange={(e) => {
                setLevel(e.target.value);
                setSourceId("");
                setDestinationId("");
              }}
              options={[{ value: "", label: loading ? "Loading layers…" : "Select Dynamic Layers" }, ...layers.map((l) => ({ value: String(l.level), label: l.name }))]}
            />
            <SelectField
              label="Transfer Type"
              required
              value={type}
              onChange={(e) => {
                setType(e.target.value as "" | "TRANSFER" | "MERGE");
                setSourceId("");
                setDestinationId("");
              }}
              options={[{ value: "", label: "Select Transfer Type" }, ...LAYER_TRANSFER_TYPES]}
            />
            {type && <p className="self-end pb-1 text-xs text-ink-muted sm:col-span-2">{TYPE_HINTS[type]}</p>}
          </div>
          {portion("Layer Portion")}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SelectField
              label="From Source Layer"
              required
              disabled={!ready}
              value={sourceId}
              onChange={(e) => {
                setSourceId(e.target.value);
                if (e.target.value === destinationId) setDestinationId("");
              }}
              options={[
                { value: "", label: ready && !sources.length ? "Nothing on this layer to transfer" : "Select Source Layer" },
                ...sources.map((n) => ({ value: n.id, label: `${nodeText(n)} · ${underText(n, childLayer)}` })),
              ]}
            />
            <SelectField
              label="To Source Layer"
              required
              disabled={!ready || !sourceId}
              value={destinationId}
              onChange={(e) => setDestinationId(e.target.value)}
              options={[{ value: "", label: "Select Source Layer" }, ...destinations.map((n) => ({ value: n.id, label: nodeText(n) }))]}
            />
            <TextAreaField label="Remarks" className="sm:col-span-2" rows={2} maxLength={500} placeholder="Remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </div>
          {source && destination && (
            <p role="status" className="rounded-md border border-line bg-accent-soft px-3 py-2 text-[13px] text-ink">
              {type === "MERGE"
                ? `${source.name} joins ${destination.name}: ${underText(source, childLayer)}${source.employees.length ? `, ${plural(source.employees.length, "assigned person")}` : ""} move to ${destination.name}, and ${source.name} is closed.`
                : `${underText(source, childLayer)} under ${source.name} move under ${destination.name}. ${source.name} stays.`}{" "}
              Nothing changes until it is approved.
            </p>
          )}
        </div>
      </Card>
    </div>
  );
}

// ── Employee Tracking ────────────────────────────────────────────────────────

interface VisitRow {
  id: string;
  employee: string;
  kind: string;
  time: string;
  outlet: string | null;
  latitude: number | null;
  longitude: number | null;
  remarks: string | null;
  accuracyM: number | null;
  distanceM: number | null;
  outOfArea: boolean;
  hasPhoto: boolean;
}

interface TrackingSummaryRow {
  employeeId: string;
  employee: string;
  checkIn: string | null;
  checkOut: string | null;
  late: boolean;
  outOfArea: boolean;
  visits: number;
  outletsVisited: number;
  lastLocation: { latitude: number; longitude: number; at: string } | null;
}

interface TrackingData {
  summary: TrackingSummaryRow[];
  visits: VisitRow[];
}

const KIND_LABELS: Record<string, string> = {
  CHECK_IN: "Check-in",
  CHECK_OUT: "Check-out",
  VISIT: "Outlet visit",
};

interface EmployeeActivityRow {
  employeeId: string;
  code: string;
  name: string;
  designation: string | null;
  area: string | null;
  layer: string | null;
  supervisor: string | null;
  activeToday: boolean;
  lastActivityAt: string | null;
  lastActivity: string | null;
  location: { latitude: number; longitude: number; at: string; place: string | null } | null;
}

const mapUrl = (l: { latitude: number; longitude: number }) => `https://www.google.com/maps?q=${l.latitude},${l.longitude}`;
/** The Dhaka calendar day of a moment (YYYY-MM-DD). */
const dhakaDate = (iso: string) => new Date(new Date(iso).getTime() + 6 * 3_600_000).toISOString().slice(0, 10);

/**
 * Employee Tracking (Managerium): where the sales force is. Filter by the Sales
 * Setup layers and Sales Rep; Employee Wise lists each person's last activity and
 * place, Area Wise adds their area, layer and supervisor with everyone on a map.
 * Activity comes from My Field Day (Check In / Visit / Check Out) and the retail
 * orders and No Orders a sales rep saves in the field.
 */
export function EmployeeTrackingView() {
  const territory = useTerritory();
  const [layers, setLayers] = useState<Record<string, string>>({});
  const [srId, setSrId] = useState("");
  const [applied, setApplied] = useState({ nodeId: "", srId: "" });
  const [tab, setTab] = useState<"employee" | "area" | "attendance">("employee");
  const list = useResource(`rtm-emp-activity-${applied.nodeId}-${applied.srId}`, () => rtmApi.get<EmployeeActivityRow[]>("employee-tracking/employees", applied), { refreshInterval: 60_000 });
  const [query, setQuery] = useState("");
  const [viewing, setViewing] = useState<EmployeeActivityRow | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const filter = () => {
    const next = { nodeId: deepestNode(territory.data, layers), srId };
    if (next.nodeId === applied.nodeId && next.srId === applied.srId) list.reload();
    else setApplied(next);
  };
  const q = query.trim().toLowerCase();
  const rows = (list.data ?? []).filter((r) => !q || `${r.code} ${r.name} ${r.designation ?? ""} ${r.area ?? ""} ${r.supervisor ?? ""}`.toLowerCase().includes(q));
  const markers = rows
    .filter((r) => r.location)
    .map((r) => ({
      id: r.employeeId,
      name: `${r.name} (${r.code})`,
      detail: `${formatDateTime(r.location!.at)}${r.location!.place ? ` · ${r.location!.place}` : ""}`,
      latitude: r.location!.latitude,
      longitude: r.location!.longitude,
      activeToday: r.activeToday,
    }));

  const lastActivityColumn: Column<EmployeeActivityRow> = {
    id: "last",
    header: "Last Activity Date Time",
    cell: (r) =>
      r.lastActivityAt ? (
        <span className="flex flex-col">
          <span className="tabular-nums">{formatDateTime(r.lastActivityAt)}</span>
          <span className={cn("text-[12px]", r.activeToday ? "text-success" : "text-ink-faint")}>
            {KIND_LABELS[r.lastActivity ?? ""] ?? r.lastActivity}
            {r.activeToday ? " · active today" : ""}
          </span>
        </span>
      ) : (
        <span className="text-ink-faint">No activity yet</span>
      ),
    sortValue: (r) => r.lastActivityAt ?? "",
  };
  const locationColumn: Column<EmployeeActivityRow> = {
    id: "location",
    header: "Last Update Location",
    cell: (r) =>
      r.location ? (
        <a href={mapUrl(r.location)} target="_blank" rel="noreferrer" className="inline-flex flex-col hover:underline" title="Open in Google Maps">
          <span className="inline-flex items-center gap-1 text-[13px]">
            <MapPin aria-hidden="true" className="size-3.5 shrink-0 text-ink-faint" />
            {r.location.place ?? `${r.location.latitude.toFixed(5)}, ${r.location.longitude.toFixed(5)}`}
          </span>
          <span className="text-[12px] text-ink-faint tabular-nums">{formatDateTime(r.location.at)}</span>
        </a>
      ) : (
        <span className="text-ink-faint">—</span>
      ),
  };
  const actionColumn = (onMap: boolean): Column<EmployeeActivityRow> => ({
    id: "action",
    header: "Action",
    cell: (r) => (
      <div className="flex items-center gap-0.5">
        <Button variant="ghost" size="icon" aria-label={`View ${r.name}'s day`} title="View the day's trail" disabled={!r.lastActivityAt} onClick={() => setViewing(r)}>
          <Eye />
        </Button>
        {onMap && (
          <Button variant="ghost" size="icon" aria-label={`Show ${r.name} on the map`} title="Show on the map" disabled={!r.location} onClick={() => setPinned(r.employeeId)}>
            <MapPin />
          </Button>
        )}
      </div>
    ),
    className: onMap ? "w-24" : "w-16",
  });
  const base: Column<EmployeeActivityRow>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => i + 1, className: "w-12 text-right tabular-nums" },
    { id: "code", header: "Code", cell: (r) => <span className="font-mono text-xs font-semibold">{r.code}</span>, sortValue: (r) => r.code },
    { id: "name", header: "Name", cell: (r) => <span className="font-semibold text-ink">{r.name}</span>, sortValue: (r) => r.name },
    { id: "designation", header: "Designation", cell: (r) => r.designation ?? "—", sortValue: (r) => r.designation ?? "" },
  ];
  const employeeColumns = [...base, lastActivityColumn, locationColumn, actionColumn(false)];
  const areaColumns = [
    ...base,
    { id: "area", header: "Area", cell: (r: EmployeeActivityRow) => r.area ?? "—", sortValue: (r: EmployeeActivityRow) => r.area ?? "" },
    { id: "layer", header: "Layer", cell: (r: EmployeeActivityRow) => r.layer ?? "—", sortValue: (r: EmployeeActivityRow) => r.layer ?? "" },
    { id: "supervisor", header: "Supervisor", cell: (r: EmployeeActivityRow) => r.supervisor ?? "—", sortValue: (r: EmployeeActivityRow) => r.supervisor ?? "" },
    lastActivityColumn,
    actionColumn(true),
  ];
  const activeCount = rows.filter((r) => r.activeToday).length;

  const table = (columns: Column<EmployeeActivityRow>[]) => (
    <Card className="min-w-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <h2 className="mr-auto text-sm font-semibold text-ink">
          Sales force <span className="ml-1 text-xs font-medium text-ink-muted tabular-nums">{rows.length}</span>
          <span className="ml-2 text-xs font-medium text-success tabular-nums">{activeCount} active today</span>
        </h2>
        <label className="relative w-full sm:w-64">
          <span className="sr-only">Search employee</span>
          <Search aria-hidden="true" className="pointer-events-none absolute top-2 left-2 size-4 text-ink-faint" />
          <input type="search" value={query} placeholder="Search code, name, area…" onChange={(e) => setQuery(e.target.value)} className={cn(CONTROL, "h-8 pl-7")} />
        </label>
      </div>
      <DataTable sheet rows={rows} columns={columns} getRowId={(r) => r.employeeId} getRowLabel={(r) => r.name} emptyState={<EmptyState title="No Data Found">No one is assigned to this part of the sales base in Configuration › Sales Setup.</EmptyState>} />
    </Card>
  );

  return (
    <RtmPage page={employeeTracking}>
      <MyFieldDay className="mb-3" />
      <Tabs
        label="Employee tracking"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "employee", label: "Employee Tracking(Employee Wise)" },
          { id: "area", label: "Employee Tracking(Area Wise)" },
          { id: "attendance", label: "Attendance(Day Wise)" },
        ]}
      >
        <FilterBar>
          <LayerFields
            value={layers}
            srId={srId}
            territory={territory.data}
            onChange={(l, sr) => {
              setLayers(l);
              setSrId(sr);
            }}
          />
          <Button variant="primary" loading={list.loading} onClick={filter} className="mb-px">
            {!list.loading && <Filter />} Filter
          </Button>
        </FilterBar>
        {tab === "attendance" ? (
          <AttendanceDayWise nodeId={applied.nodeId} srId={applied.srId} />
        ) : list.error ? (
          <ErrorState message={list.error.message} onRetry={list.reload} />
        ) : !list.data ? (
          <LoadingState />
        ) : tab === "employee" ? (
          table(employeeColumns)
        ) : (
          <div className="grid gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            {table(areaColumns)}
            <TeamMap markers={markers} selectedId={pinned} className="h-[560px] xl:sticky xl:top-16" />
          </div>
        )}
      </Tabs>
      {viewing?.lastActivityAt && <DayTrail employee={viewing} date={dhakaDate(viewing.lastActivityAt)} onClose={() => setViewing(null)} />}
    </RtmPage>
  );
}

/** One employee's field day: check-in, visits and check-out. */
function DayTrail({ employee, date: initial, onClose }: { employee: EmployeeActivityRow; date: string; onClose: () => void }) {
  const [date, setDate] = useState(initial);
  const data = useResource(`rtm-emp-trail-${employee.employeeId}-${date}`, () => rtmApi.get<TrackingData>("employee-tracking", { date, employeeId: employee.employeeId }));
  const day = data.data?.summary[0];
  return (
    <Dialog open size="xl" title={`${employee.code} · ${employee.name}`} description={employee.designation ?? undefined} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <TextField label="Date" type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className="w-44" />
          {day && (
            <dl className="flex flex-wrap gap-x-6 gap-y-1 text-[13px]">
              <div><dt className="text-xs text-ink-muted">Check-in</dt><dd className={cn("tabular-nums", day.late && "text-warning")}>{day.checkIn ?? "—"}{day.late && " (Late)"}{day.outOfArea && <span className="text-danger"> · Out of area</span>}</dd></div>
              <div><dt className="text-xs text-ink-muted">Check-out</dt><dd className="tabular-nums">{day.checkOut ?? "—"}</dd></div>
              <div><dt className="text-xs text-ink-muted">Visits</dt><dd className="tabular-nums">{day.visits}</dd></div>
              <div><dt className="text-xs text-ink-muted">Outlets</dt><dd className="tabular-nums">{day.outletsVisited}</dd></div>
            </dl>
          )}
        </div>
        {data.error ? (
          <ErrorState message={data.error.message} onRetry={data.reload} />
        ) : !data.data ? (
          <LoadingState />
        ) : (
          <SimpleTable
            rows={data.data.visits}
            empty="No activity recorded on this day."
            columns={[
              { header: "Time", cell: (v) => <span className="tabular-nums">{v.time}</span> },
              { header: "Type", cell: (v) => <Badge variant={v.kind === "CHECK_IN" ? "primary" : v.kind === "CHECK_OUT" ? "neutral" : "success"}>{KIND_LABELS[v.kind] ?? v.kind}</Badge> },
              { header: "Outlet", cell: (v) => v.outlet ?? "—" },
              {
                header: "Location",
                cell: (v) =>
                  v.latitude !== null && v.longitude !== null ? (
                    <a href={mapUrl({ latitude: v.latitude, longitude: v.longitude })} target="_blank" rel="noreferrer" className="text-xs tabular-nums hover:underline">
                      {v.latitude.toFixed(5)}, {v.longitude.toFixed(5)}
                    </a>
                  ) : (
                    "—"
                  ),
              },
              {
                // SR Attendance Config proof of a check-in / check-out.
                header: "Proof",
                cell: (v) =>
                  v.accuracyM === null && v.distanceM === null && !v.hasPhoto && !v.outOfArea ? (
                    "—"
                  ) : (
                    <span className="flex flex-col gap-0.5 text-[12px] tabular-nums">
                      {v.distanceM !== null && <span className={v.outOfArea ? "text-danger" : undefined}>{v.distanceM.toLocaleString("en-US")} m away{v.outOfArea ? " · Out of area" : ""}</span>}
                      {v.distanceM === null && v.outOfArea && <span className="text-danger">Out of area (place not checked)</span>}
                      {v.accuracyM !== null && <span className="text-ink-muted">GPS ± {v.accuracyM.toLocaleString("en-US")} m</span>}
                      {v.hasPhoto && (
                        <a href={`/api/rtm/employee-tracking/visits/${v.id}/photo`} target="_blank" rel="noreferrer" className="inline-flex min-h-6 items-center text-accent-strong underline underline-offset-2 hover:text-accent">
                          View selfie
                        </a>
                      )}
                    </span>
                  ),
              },
              { header: "Remarks", cell: (v) => v.remarks ?? "—" },
            ]}
          />
        )}
      </div>
    </Dialog>
  );
}

// ── Outlet Tracking ──────────────────────────────────────────────────────────

interface OutletTrackingData {
  sr: { id: string; name: string };
  date: string;
  start: { at: string; latitude: number; longitude: number; label: string } | null;
  totalKm: number | null;
  counts: { visited: number; order: number; noOrder: number; pending: number; total: number };
  activity: { id: string; kind: string; at: string; outlet: string | null; status: OutletDayStatus | null; latitude: number | null; longitude: number | null; remarks: string | null }[];
  path: RoutePoint[];
  outlets: (MapOutlet & { orderValue: number; noOrderReason: string | null })[];
}

/** A small coloured dot for the legend and lists. */
function Dot({ color }: { color: string }) {
  return <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />;
}

function CountChip({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[12px] font-semibold tracking-wide tabular-nums" style={{ borderColor: color, color }}>
      {label}: {value}
    </span>
  );
}

export function OutletTrackingView() {
  const territory = useTerritory();
  const [date, setDate] = useState(today());
  const [layers, setLayers] = useState<Record<string, string>>({});
  const [srId, setSrId] = useState("");
  const [applied, setApplied] = useState<{ date: string; srId: string; nodeId: string } | null>(null);
  const [srError, setSrError] = useState<string | undefined>();
  const key = applied ? `rtm-outlet-tracking-${applied.date}-${applied.srId}-${applied.nodeId}` : null;
  // Today's route is live: it refreshes every minute while the page is open.
  const data = useResource(key, () => rtmApi.get<OutletTrackingData>("outlet-tracking", applied ?? {}), { refreshInterval: applied?.date === today() ? 60_000 : undefined });

  const track = () => {
    if (!srId) {
      setSrError("Select a sales representative.");
      return;
    }
    setSrError(undefined);
    const next = { date, srId, nodeId: deepestNode(territory.data, layers) };
    if (applied && next.date === applied.date && next.srId === applied.srId && next.nodeId === applied.nodeId) data.reload();
    else setApplied(next);
  };

  const day = data.data;
  const counts = day?.counts ?? { visited: 0, order: 0, noOrder: 0, pending: 0, total: 0 };
  const pending = (day?.outlets ?? []).filter((o) => o.status === "PENDING");
  const isToday = applied?.date === today();

  return (
    <RtmPage page={outletTracking}>
      <FilterBar>
        <TextField label="Select Schedule Date" type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className="w-44" />
        <LayerFields
          value={layers}
          srId={srId}
          territory={territory.data}
          withSr={false}
          onChange={(l, sr) => {
            setLayers(l);
            setSrId(sr);
          }}
        />
        <SelectField
          label="Sales Representative"
          required
          className="w-64"
          value={srId}
          error={srError}
          onChange={(e) => {
            setSrId(e.target.value);
            if (e.target.value) setSrError(undefined);
          }}
          options={options(
            (territory.data?.salesForce ?? []).filter((s) => {
              const node = deepestNode(territory.data, layers);
              return !node || s.nodeIds.includes(node);
            }),
            (s) => `${s.name} (${s.code})`,
            (s) => s.id,
            "Select…",
          )}
        />
        <Button variant="primary" loading={data.loading} onClick={track} className="mb-px">
          {!data.loading && <Search />} Track
        </Button>
      </FilterBar>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {isToday && <Badge variant="danger">Live tracking</Badge>}
        <h2 className="text-sm font-semibold tracking-wide text-ink uppercase">Actual travel route (GPS tracked path)</h2>
        <div className="flex flex-wrap gap-1.5">
          <CountChip label="Visited" value={counts.visited} color="#475569" />
          <CountChip label="Order" value={counts.order} color={STATUS_COLORS.ORDER} />
          <CountChip label="No Order" value={counts.noOrder} color={STATUS_COLORS.NO_ORDER} />
          <CountChip label="Pending" value={counts.pending} color={STATUS_COLORS.PENDING} />
          <CountChip label="Total Outlet" value={counts.total} color="#475569" />
        </div>
        <ul className="ml-auto flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium text-ink-muted" aria-label="Map legend">
          <li className="flex items-center gap-1.5"><Dot color={STATUS_COLORS.START} /> Start Point</li>
          <li className="flex items-center gap-1.5"><Dot color={STATUS_COLORS.ORDER} /> Order</li>
          <li className="flex items-center gap-1.5"><Dot color={STATUS_COLORS.NO_ORDER} /> No Order</li>
          <li className="flex items-center gap-1.5"><Dot color={STATUS_COLORS.PENDING} /> Pending Visit</li>
        </ul>
      </div>

      {data.error && <ErrorState message={data.error.message} onRetry={data.reload} />}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="relative">
          <RouteMap path={day?.path ?? EMPTY_PATH} outlets={day?.outlets ?? EMPTY_OUTLETS} />
          {!applied && (
            <p className="pointer-events-none absolute inset-x-0 top-4 mx-auto w-fit rounded border border-line bg-surface/95 px-3 py-1.5 text-xs font-medium text-ink-muted shadow-xs">
              Pick a sales representative and press Track.
            </p>
          )}
        </div>

        <aside className="flex flex-col gap-4">
          <Card className="grid grid-cols-[1fr_auto] divide-x divide-line bg-blue-500/5">
            <div className="px-4 py-3">
              <p className="text-[12px] font-semibold tracking-wide text-ink-muted uppercase">Starting point</p>
              <p className="mt-1 text-sm font-semibold text-ink">{day?.start?.label ?? "N/A"}</p>
              <p className="mt-1 text-xs text-blue-700 tabular-nums">Time: {day?.start ? formatClock(new Date(day.start.at).getTime()) : "N/A"}</p>
            </div>
            <div className="px-4 py-3 text-right">
              <p className="text-[12px] font-semibold tracking-wide text-ink-muted uppercase">Total kilometer</p>
              <p className="mt-1 text-sm font-semibold text-ink tabular-nums">{day?.totalKm != null ? `${day.totalKm.toLocaleString("en-US", { maximumFractionDigits: 2 })} km` : "-"}</p>
            </div>
          </Card>

          <section aria-labelledby="ot-activity">
            <h3 id="ot-activity" className="mb-2 text-xs font-semibold tracking-wide text-ink-muted uppercase">Activity</h3>
            {data.loading && !day ? (
              <LoadingState />
            ) : !day?.activity.length ? (
              <p className="text-[13px] text-ink-muted">No activity recorded yet.</p>
            ) : (
              <ol className="flex max-h-72 flex-col gap-1.5 overflow-y-auto pr-1">
                {day.activity.map((a) => (
                  <li key={a.id} className="flex items-start gap-2 rounded border border-line bg-surface px-3 py-2 text-[13px]">
                    <Dot color={a.status ? STATUS_COLORS[a.status] : STATUS_COLORS.START} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-semibold text-ink">{a.outlet ?? KIND_LABELS[a.kind] ?? a.kind}</span>
                      <span className="text-[12px] text-ink-faint">
                        {KIND_LABELS[a.kind] ?? a.kind}
                        {a.status ? ` · ${STATUS_LABELS[a.status]}` : ""}
                        {a.latitude === null ? " · no location" : ""}
                      </span>
                      {a.remarks && <span className="text-[12px] text-ink-muted">{a.remarks}</span>}
                    </span>
                    <span className="shrink-0 text-xs text-ink-muted tabular-nums">{formatClock(new Date(a.at).getTime())}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section aria-labelledby="ot-pending">
            <h3 id="ot-pending" className="mb-2 text-xs font-semibold tracking-wide text-ink-muted uppercase">
              Pending outlets {pending.length > 0 && <span className="tabular-nums">({pending.length})</span>}
            </h3>
            {!pending.length ? (
              <p className="text-[13px] text-ink-muted">No pending outlets for this day.</p>
            ) : (
              <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto pr-1">
                {pending.map((o) => (
                  <li key={o.id} className="flex items-start gap-2 rounded border border-line bg-surface px-3 py-2 text-[13px]">
                    <Dot color={STATUS_COLORS.PENDING} />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-semibold text-ink">{o.code} · {o.name}</span>
                      {o.address && <span className="truncate text-[12px] text-ink-faint">{o.address}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </RtmPage>
  );
}

const EMPTY_PATH: RoutePoint[] = [];
const EMPTY_OUTLETS: MapOutlet[] = [];
