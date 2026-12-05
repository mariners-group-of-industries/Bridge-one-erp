"use client";

import { ArrowLeft, ChevronLeft, ChevronRight, Eye, Pencil, Plus, Trash2, UserPlus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useId, useMemo, useState, type FormEvent } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button, buttonClasses } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { CONTROL, Checkbox, SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { formatAmount, formatQty } from "@/features/sales/dashboard/lib/format";
import { addDays, formatDay, useToday } from "@/features/sales/lib/use-today";
import {
  MONTH_NAMES,
  RTM_PLAN_BASES,
  planBasisLabel,
  planListQuerySchema,
  type PlanListQuery,
  type PlanRow,
  type TargetPlanRoutes,
} from "@/features/sales/targets/schemas/target.schema";
import { deletePlan, fetchPlans } from "@/features/sales/targets/services/target.api";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { OfficeFilter } from "../components/office-filter";
import { salesTarget } from "../navigation";
import { rtmPaths } from "../paths";
import { rtmOfficeId } from "../services/rtm-office";
import { rtmApi } from "../services/rtm.api";

export const RTM_TARGET_ROUTES: TargetPlanRoutes = {
  list: rtmPaths.salesTargetTab("sales-target"),
  newPlan: rtmPaths.salesTargetNewPlan,
  plan: rtmPaths.salesTargetPlan,
  editPlan: rtmPaths.salesTargetEditPlan,
  assignPlan: rtmPaths.salesTargetAssign,
};

type RtmTargetTab = "sales-target" | "cash-memo";
const TABS: { id: RtmTargetTab; label: string }[] = [
  { id: "sales-target", label: "SALES TARGET" },
  { id: "cash-memo", label: "EMPLOYEE CASH MEMO" },
];
const isTab = (value: string | null): value is RtmTargetTab => value === "sales-target" || value === "cash-memo";

interface CashMemoSheetRow {
  salesPersonId: string;
  salesPersonCode: string;
  salesPersonName: string;
  layerName: string | null;
  designation: string | null;
  memoQty: number;
  existingId: string | null;
  updatedAt: string | null;
}

interface CashMemoSheetResponse {
  year: number;
  month: number;
  targetType: "QTY" | "AMOUNT";
  rows: CashMemoSheetRow[];
}

const sl = <T,>(): Column<T> => ({
  id: "sl",
  header: "SL",
  cell: (_row, index) => <span className="text-ink-faint tabular-nums">{index + 1}</span>,
  className: "w-10",
});

// ─── Main Workspace: RTM Sales Target (SALES TARGET | EMPLOYEE CASH MEMO) ─────

export function RtmSalesTargetView() {
  const today = useToday();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab: RtmTargetTab = isTab(params.get("tab")) ? (params.get("tab") as RtmTargetTab) : "sales-target";

  const actions = (
    <>
      <OfficeFilter />
      {tab === "sales-target" ? (
        <>
          <Link href={RTM_TARGET_ROUTES.assignPlan()} className={buttonClasses("secondary")}>
            <UserPlus aria-hidden="true" />
            Assign
          </Link>
          <Link href={RTM_TARGET_ROUTES.newPlan} className={buttonClasses("primary")}>
            <Plus aria-hidden="true" />
            RTM Sales Target
          </Link>
        </>
      ) : (
        <Link href={rtmPaths.salesTargetNewCashMemo} className={buttonClasses("primary")}>
          <Plus aria-hidden="true" />
          Create
        </Link>
      )}
    </>
  );

  return (
    <PageContainer className="max-w-none">
      <PageHead title={salesTarget.label} actions={actions} />
      <Card>
        <Tabs<RtmTargetTab>
          label="RTM Sales Target sections"
          tabs={TABS}
          value={tab}
          onChange={(next) => router.replace(`${pathname}?tab=${next}`)}
        >
          {!today ? <LoadingState /> : tab === "sales-target" ? <RtmPlansTab today={today} /> : <EmployeeCashMemoTab today={today} />}
        </Tabs>
      </Card>
    </PageContainer>
  );
}

// ─── Tab 1: SALES TARGET ──────────────────────────────────────────────────────

function RtmPlansTab({ today }: { today: string }) {
  const toast = useToast();
  const selectedOffice = rtmOfficeId();
  const initial = { from: addDays(today, -30), to: today, basis: "", name: "" };
  const [filters, setFilters] = useState(initial);
  const toQuery = (values: typeof initial): PlanListQuery => ({
    domain: "RTM",
    ...(selectedOffice ? { officeId: selectedOffice } : {}),
    ...(values.from ? { from: values.from } : {}),
    ...(values.to ? { to: values.to } : {}),
    ...(values.basis ? { basis: values.basis as "AMOUNT" | "QUANTITY" } : {}),
    ...(values.name.trim() ? { name: values.name.trim() } : {}),
  });
  const [query, setQuery] = useState<PlanListQuery>(() => toQuery(initial));
  const [filterError, setFilterError] = useState<string>();
  const list = useResource(`rtm-target-plans:${JSON.stringify(query)}`, () => fetchPlans(query), { refreshOnFocus: true });
  const [pendingDelete, setPendingDelete] = useState<{ id: string; label: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  function view(event: FormEvent) {
    event.preventDefault();
    const next = toQuery(filters);
    const parsed = planListQuerySchema.safeParse(next);
    if (!parsed.success) return setFilterError(parsed.error.issues[0]?.message);
    setFilterError(undefined);
    if (JSON.stringify(next) === JSON.stringify(query)) list.reload();
    else setQuery(next);
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deletePlan(pendingDelete.id);
      toast.success(`${pendingDelete.label} deleted.`);
      setPendingDelete(null);
      list.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  const columns: Column<PlanRow>[] = [
    sl(),
    {
      id: "name",
      header: "Target Name",
      cell: (row) => (
        <Link href={RTM_TARGET_ROUTES.plan(row.id)} className="font-medium text-ink hover:underline">
          {row.name}
        </Link>
      ),
      sortValue: (row) => row.name,
    },
    { id: "number", header: "Target No", cell: (row) => <span className="whitespace-nowrap">{row.number}</span>, hideBelow: "lg" },
    { id: "office", header: "Office", cell: (row) => row.officeName, hideBelow: "md" },
    { id: "type", header: "Target Type", cell: (row) => planBasisLabel(row.basis, "RTM"), hideBelow: "md" },
    { id: "start", header: "Start Date", cell: (row) => formatDay(row.startDate), sortValue: (row) => row.startDate, className: "whitespace-nowrap" },
    { id: "end", header: "End Date", cell: (row) => formatDay(row.endDate), className: "whitespace-nowrap" },
    {
      id: "amount",
      header: "Target Amount",
      cell: (row) => (row.basis === "QUANTITY" ? formatQty(row.targetAmount) : formatAmount(row.targetAmount)),
      className: "text-right tabular-nums",
    },
    { id: "customers", header: "Customers", cell: (row) => row.customers, className: "text-right tabular-nums", hideBelow: "lg" },
    { id: "assigned", header: "Assigned", cell: (row) => row.assigned, className: "text-right tabular-nums", hideBelow: "md" },
    { id: "by", header: "Created By", cell: (row) => row.createdBy ?? "N/A", hideBelow: "lg" },
    {
      id: "actions",
      header: "Action",
      cell: (row) => (
        <span className="flex items-center gap-0.5">
          <Link href={RTM_TARGET_ROUTES.plan(row.id)} aria-label={`View ${row.name}`} title="View" className={buttonClasses("ghost", "icon")}>
            <Eye />
          </Link>
          <Link href={RTM_TARGET_ROUTES.editPlan(row.id)} aria-label={`Edit ${row.name}`} title="Edit" className={buttonClasses("ghost", "icon")}>
            <Pencil />
          </Link>
          <Link href={RTM_TARGET_ROUTES.assignPlan(row.id)} aria-label={`Assign ${row.name}`} title="Assign sales force" className={buttonClasses("ghost", "icon")}>
            <UserPlus />
          </Link>
          <Button variant="ghost" size="icon" aria-label={`Delete ${row.name}`} title="Delete" onClick={() => setPendingDelete({ id: row.id, label: row.name })}>
            <Trash2 />
          </Button>
        </span>
      ),
    },
  ];

  return (
    <>
      <form onSubmit={view} className="grid items-end gap-3 border-b border-line p-4 sm:grid-cols-2 lg:grid-cols-5">
        <TextField label="From Date" type="date" required value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        <TextField label="To Date" type="date" required value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        <SelectField
          label="Target Type"
          options={[{ value: "", label: "Target Type" }, ...RTM_PLAN_BASES.map((basis) => ({ value: basis, label: planBasisLabel(basis, "RTM") }))]}
          value={filters.basis}
          onChange={(e) => setFilters({ ...filters, basis: e.target.value })}
        />
        <TextField label="Target Name" placeholder="Target Name" value={filters.name} onChange={(e) => setFilters({ ...filters, name: e.target.value })} />
        <div className="flex items-end">
          <Button type="submit" variant="primary" loading={list.loading}>
            View
          </Button>
        </div>
        {filterError && (
          <p role="alert" className="text-xs text-danger sm:col-span-2 lg:col-span-5">
            {filterError}
          </p>
        )}
      </form>
      {list.error ? (
        <ErrorState message={errorMessage(list.error)} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <DataTable
          rows={list.data}
          columns={columns}
          getRowId={(row) => row.id}
          getRowLabel={(row) => row.name}
          rowHref={(row) => RTM_TARGET_ROUTES.plan(row.id)}
          sheet
          emptyState={<EmptyState title="No Data Found" subtitle="Create an RTM Sales Target to start tracking targets and employee assignments." />}
        />
      )}
      <ConfirmDialog
        open={pendingDelete !== null}
        title={`Delete ${pendingDelete?.label ?? ""}?`}
        message="This removes the target and its sales force assignments."
        confirmLabel="Delete"
        busy={deleting}
        onClose={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />
    </>
  );
}

// ─── Tab 2: EMPLOYEE CASH MEMO ────────────────────────────────────────────────

/** One row of the list: a sales person and their Memo Qty for the month (0 until saved). */
type CashMemoListRow = CashMemoSheetRow & { year: number; month: number; targetType: "QTY" | "AMOUNT" };

/**
 * Employee Cash Memo list (Managerium): every sales person with their Memo Qty for
 * the month and target type picked (0 when none is saved yet). Edit saves one;
 * + Create opens the sheet to enter many at once.
 */
function EmployeeCashMemoTab({ today }: { today: string }) {
  const toast = useToast();
  const baseYear = Number(today.slice(0, 4));
  const years = [baseYear - 1, baseYear, baseYear + 1, baseYear + 2];
  const current = { year: String(baseYear), month: String(Number(today.slice(5, 7))), targetType: "QTY" as "QTY" | "AMOUNT" };
  const [filters, setFilters] = useState(current);
  const [applied, setApplied] = useState(current);
  const list = useResource(
    `rtm-cash-memo-list:${applied.year}:${applied.month}:${applied.targetType}`,
    () => rtmApi.get<CashMemoSheetResponse>("cash-memos", { sheet: "1", year: applied.year, month: applied.month, targetType: applied.targetType }),
    { refreshOnFocus: true },
  );
  const rows = useMemo<CashMemoListRow[]>(() => (list.data ? list.data.rows.map((row) => ({ ...row, year: list.data!.year, month: list.data!.month, targetType: list.data!.targetType })) : []), [list.data]);
  const saved = rows.filter((row) => row.existingId).length;

  const [viewing, setViewing] = useState<CashMemoListRow | null>(null);
  const [editing, setEditing] = useState<CashMemoListRow | null>(null);
  const [editQty, setEditQty] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  function view(event: FormEvent) {
    event.preventDefault();
    if (filters.year === applied.year && filters.month === applied.month && filters.targetType === applied.targetType) list.reload();
    else setApplied({ ...filters });
  }

  function openEdit(row: CashMemoListRow) {
    setEditing(row);
    setEditQty(String(row.memoQty));
  }

  async function submitEdit(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const parsed = Number(editQty);
    if (!Number.isFinite(parsed) || parsed < 0) return toast.error("Enter a valid non-negative Memo Qty.");
    setSavingEdit(true);
    try {
      await rtmApi.post("cash-memos", { year: editing.year, month: editing.month, targetType: editing.targetType, rows: [{ salesPersonId: editing.salesPersonId, memoQty: parsed }] });
      toast.success(`Memo Qty of ${editing.salesPersonName} saved.`);
      setEditing(null);
      list.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSavingEdit(false);
    }
  }

  const typeLabel = (t: "QTY" | "AMOUNT") => (t === "AMOUNT" ? "Amount" : "Qty");
  const columns: Column<CashMemoListRow>[] = [
    sl(),
    { id: "month", header: "Month", cell: (row) => MONTH_NAMES[row.month - 1] ?? String(row.month) },
    { id: "year", header: "Year", cell: (row) => row.year, className: "tabular-nums" },
    { id: "layer", header: "Employee Layer Name", cell: (row) => row.layerName ?? <span className="text-ink-faint">Not set</span>, sortValue: (row) => row.layerName ?? "" },
    { id: "employee", header: "Employee Name", cell: (row) => row.salesPersonName, sortValue: (row) => row.salesPersonName },
    { id: "designation", header: "Designation", cell: (row) => row.designation ?? "—", sortValue: (row) => row.designation ?? "" },
    {
      id: "qty",
      header: applied.targetType === "AMOUNT" ? "Memo Amount" : "Memo Qty",
      cell: (row) => <span className={row.existingId ? "font-medium text-ink" : "text-ink-faint"}>{formatQty(row.memoQty)}</span>,
      sortValue: (row) => row.memoQty,
      className: "text-right tabular-nums",
    },
    {
      id: "action",
      header: "Action",
      cell: (row) => (
        <span className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon" aria-label={`View ${row.salesPersonName}`} title="View" onClick={() => setViewing(row)}>
            <Eye />
          </Button>
          <Button variant="ghost" size="icon" aria-label={`Edit ${row.salesPersonName}`} title="Edit" onClick={() => openEdit(row)}>
            <Pencil />
          </Button>
        </span>
      ),
    },
  ];

  return (
    <>
      <form onSubmit={view} className="grid items-end gap-3 border-b border-line p-4 sm:grid-cols-2 lg:grid-cols-[12rem_12rem_10rem_auto_1fr]">
        <SelectField label="Year" required options={years.map((y) => ({ value: String(y), label: String(y) }))} value={filters.year} onChange={(e) => setFilters({ ...filters, year: e.target.value })} />
        <SelectField label="Month" required options={MONTH_NAMES.map((name, i) => ({ value: String(i + 1), label: name }))} value={filters.month} onChange={(e) => setFilters({ ...filters, month: e.target.value })} />
        <SelectField
          label="Target Type"
          options={[
            { value: "QTY", label: "Qty" },
            { value: "AMOUNT", label: "Amount" },
          ]}
          value={filters.targetType}
          onChange={(e) => setFilters({ ...filters, targetType: e.target.value as "QTY" | "AMOUNT" })}
        />
        <div className="flex items-end">
          <Button type="submit" variant="primary" loading={list.loading}>
            View
          </Button>
        </div>
        {list.data && (
          <p className="self-center text-xs text-ink-muted lg:justify-self-end">
            {MONTH_NAMES[list.data.month - 1]} {list.data.year} · {typeLabel(list.data.targetType)}: {saved} of {rows.length} saved
          </p>
        )}
      </form>
      {list.error ? (
        <ErrorState message={errorMessage(list.error)} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <DataTable
          rows={rows}
          columns={columns}
          getRowId={(row) => row.salesPersonId}
          getRowLabel={(row) => row.salesPersonName}
          sheet
          pages={[50, 100, 200]}
          search={{ placeholder: "Search employee, layer or designation…", match: (row, q) => `${row.salesPersonName} ${row.salesPersonCode} ${row.layerName ?? ""} ${row.designation ?? ""}`.toLowerCase().includes(q) }}
          emptyState={<EmptyState title="No Data Found" subtitle="No active sales force in your business units." />}
        />
      )}

      <Dialog
        open={viewing !== null}
        title="Employee Cash Memo Details"
        onClose={() => setViewing(null)}
        footer={
          <Button variant="ghost" onClick={() => setViewing(null)}>
            Close
          </Button>
        }
      >
        {viewing && (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <div>
              <dt className="text-ink-muted">Employee Name</dt>
              <dd className="font-medium text-ink">{viewing.salesPersonName}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">Employee Layer Name</dt>
              <dd className="text-ink">{viewing.layerName ?? "Not set"}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">Designation</dt>
              <dd className="text-ink">{viewing.designation ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">Period</dt>
              <dd className="text-ink">
                {MONTH_NAMES[viewing.month - 1]} {viewing.year}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted">Target Type</dt>
              <dd className="text-ink">{typeLabel(viewing.targetType)}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">Memo Qty</dt>
              <dd className="font-semibold text-ink tabular-nums">{viewing.existingId ? formatQty(viewing.memoQty) : "Not saved yet"}</dd>
            </div>
          </dl>
        )}
      </Dialog>

      <Dialog
        open={editing !== null}
        title={`Edit Cash Memo — ${editing?.salesPersonName ?? ""}`}
        onClose={() => setEditing(null)}
        onSubmit={submitEdit}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)} disabled={savingEdit}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={savingEdit}>
              Save
            </Button>
          </>
        }
      >
        {editing && (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-ink-muted">
              {MONTH_NAMES[editing.month - 1]} {editing.year} · {typeLabel(editing.targetType)} · {editing.layerName ?? "No layer"} ({editing.designation ?? "—"})
            </p>
            <TextField label={editing.targetType === "AMOUNT" ? "Memo Amount" : "Memo Qty"} type="number" min={0} step="any" required autoFocus value={editQty} onChange={(e) => setEditQty(e.target.value)} />
          </div>
        )}
      </Dialog>
    </>
  );
}

// ─── Screen 5: Employee Cash Memo Create / Sheet Entry ────────────────────────

export function EmployeeCashMemoFormView() {
  const today = useToday();
  if (!today) {
    return (
      <PageContainer className="max-w-none">
        <PageHead title="Employee Cash Memo" />
        <LoadingState />
      </PageContainer>
    );
  }
  return <CashMemoSheetEditor today={today} />;
}

function CashMemoSheetEditor({ today }: { today: string }) {
  const router = useRouter();
  const toast = useToast();
  const listId = useId();
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));
  const years = [currentYear - 1, currentYear, currentYear + 1, currentYear + 2];

  const [employeeSearch, setEmployeeSearch] = useState("");
  const [year, setYear] = useState(String(currentYear));
  const [month, setMonth] = useState(String(currentMonth));
  const [targetType, setTargetType] = useState<"QTY" | "AMOUNT">("QTY");
  const [applied, setApplied] = useState({ year: String(currentYear), month: String(currentMonth), targetType: "QTY" as "QTY" | "AMOUNT", search: "" });

  const sheet = useResource(
    `rtm-cash-memo-sheet:${applied.year}:${applied.month}:${applied.targetType}:${applied.search}`,
    () =>
      rtmApi.get<CashMemoSheetResponse>("cash-memos", {
        sheet: "1",
        year: applied.year,
        month: applied.month,
        targetType: applied.targetType,
        search: applied.search || undefined,
      }),
  );

  const [draftQty, setDraftQty] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pageSize, setPageSize] = useState(50);
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState(false);

  // A fresh sheet resets the typed quantities, the ticks and the page (adjusted while rendering).
  const [loaded, setLoaded] = useState<CashMemoSheetResponse | undefined>(undefined);
  if (sheet.data && sheet.data !== loaded) {
    setLoaded(sheet.data);
    setDraftQty(Object.fromEntries(sheet.data.rows.map((row) => [row.salesPersonId, String(row.memoQty)])));
    setSelected(new Set());
    setPage(1);
  }

  const rows = useMemo(() => sheet.data?.rows ?? [], [sheet.data]);
  // Live filter once the user enters at least 3 letters (or show all when blank).
  const liveNeedle = employeeSearch.trim().length >= 3 ? employeeSearch.trim().toLowerCase() : "";
  const visibleRows = useMemo(
    () =>
      liveNeedle
        ? rows.filter(
            (row) =>
              row.salesPersonName.toLowerCase().includes(liveNeedle) ||
              row.salesPersonCode.toLowerCase().includes(liveNeedle) ||
              (row.layerName?.toLowerCase().includes(liveNeedle) ?? false),
          )
        : rows,
    [rows, liveNeedle],
  );

  const totalPages = Math.max(1, Math.ceil(visibleRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = visibleRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const allOnPageSelected = pagedRows.length > 0 && pagedRows.every((row) => selected.has(row.salesPersonId));
  function toggleAllOnPage() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        for (const row of pagedRows) next.delete(row.salesPersonId);
      } else {
        for (const row of pagedRows) next.add(row.salesPersonId);
      }
      return next;
    });
  }

  function toggleRow(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function updateQty(id: string, value: string) {
    setDraftQty((prev) => ({ ...prev, [id]: value }));
    setSelected((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }

  function view(event: FormEvent) {
    event.preventDefault();
    const search = employeeSearch.trim().length >= 3 ? employeeSearch.trim() : "";
    const next = { year, month, targetType, search };
    if (JSON.stringify(next) === JSON.stringify(applied)) sheet.reload();
    else setApplied(next);
  }

  async function save() {
    const ids = [...selected];
    if (ids.length === 0) {
      toast.error("Select at least one employee or update Memo Qty before saving.");
      return;
    }
    const payloadRows = ids.map((salesPersonId) => ({
      salesPersonId,
      memoQty: Number(draftQty[salesPersonId] ?? "0"),
    }));
    if (payloadRows.some((row) => !Number.isFinite(row.memoQty) || row.memoQty < 0)) {
      toast.error("Memo Qty must be a valid non-negative number.");
      return;
    }
    setSaving(true);
    try {
      await rtmApi.post("cash-memos", {
        year: Number(applied.year),
        month: Number(applied.month),
        targetType: applied.targetType,
        rows: payloadRows,
      });
      toast.success(`Saved Cash Memo for ${payloadRows.length} employee(s).`);
      router.push(rtmPaths.salesTargetTab("cash-memo"));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  const startIndex = visibleRows.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIndex = Math.min(safePage * pageSize, visibleRows.length);

  return (
    <PageContainer className="max-w-none">
      <PageHead
        title={
          <span className="flex items-center gap-2">
            <Link href={rtmPaths.salesTargetTab("cash-memo")} aria-label="Back to RTM Sales Target" className={buttonClasses("ghost", "icon")}>
              <ArrowLeft />
            </Link>
            Employee Cash Memo
          </span>
        }
        actions={
          <Button variant="primary" onClick={save} loading={saving} disabled={selected.size === 0}>
            Save
          </Button>
        }
      />

      <Card>
        <form onSubmit={view} className="grid items-end gap-3 border-b border-line p-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${listId}-emp`} className="text-xs font-medium text-ink-muted">
              Employee <span className="text-danger">*</span>
            </label>
            <input
              id={`${listId}-emp`}
              list={listId}
              placeholder="Select/Search Employee (min 3 letters)"
              value={employeeSearch}
              onChange={(e) => {
                setEmployeeSearch(e.target.value);
                setPage(1);
              }}
              className={cn(CONTROL, "h-8")}
            />
            {employeeSearch.trim().length >= 3 && (
              <datalist id={listId}>
                {rows.map((row) => (
                  <option key={row.salesPersonId} value={row.salesPersonName} />
                ))}
              </datalist>
            )}
          </div>
          <SelectField
            label="Year"
            required
            options={years.map((y) => ({ value: String(y), label: String(y) }))}
            value={year}
            onChange={(e) => setYear(e.target.value)}
          />
          <SelectField
            label="Month"
            required
            options={MONTH_NAMES.map((name, i) => ({ value: String(i + 1), label: name }))}
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
          <SelectField
            label="Target Type"
            required
            options={[
              { value: "QTY", label: "Qty" },
              { value: "AMOUNT", label: "Amount" },
            ]}
            value={targetType}
            onChange={(e) => setTargetType(e.target.value as "QTY" | "AMOUNT")}
          />
          <div className="flex items-end">
            <Button type="submit" variant="primary" loading={sheet.loading}>
              View
            </Button>
          </div>
        </form>

        {sheet.error ? (
          <ErrorState message={errorMessage(sheet.error)} onRetry={sheet.reload} />
        ) : !sheet.data ? (
          <LoadingState />
        ) : visibleRows.length === 0 ? (
          <EmptyState title="No Data Found" subtitle="No matching employees found for the selected filter." />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="bg-accent-soft text-xs font-semibold text-ink">
                  <tr className="border-b border-line">
                    <th className="w-10 px-3 py-2 text-center">
                      <Checkbox checked={allOnPageSelected} onChange={toggleAllOnPage} aria-label="Select all rows on this page" />
                    </th>
                    <th className="w-14 px-2 py-2 text-left">SL</th>
                    <th className="px-3 py-2 text-left">Employee Layer Name</th>
                    <th className="px-3 py-2 text-left">Employee Name</th>
                    <th className="px-3 py-2 text-left">Designation</th>
                    <th className="w-44 px-3 py-2 text-right">Memo Qty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {pagedRows.map((row, idx) => {
                    const rowNumber = (safePage - 1) * pageSize + idx + 1;
                    const checked = selected.has(row.salesPersonId);
                    return (
                      <tr key={row.salesPersonId} className={cn(checked && "bg-accent-soft/40")}>
                        <td className="px-3 py-1.5 text-center">
                          <Checkbox
                            checked={checked}
                            onChange={() => toggleRow(row.salesPersonId)}
                            aria-label={`Select ${row.salesPersonName}`}
                          />
                        </td>
                        <td className="px-2 py-1.5 text-ink-faint tabular-nums">{rowNumber}</td>
                        <td className="px-3 py-1.5 text-ink">{row.layerName ?? "—"}</td>
                        <td className="px-3 py-1.5 font-medium text-ink">{row.salesPersonName}</td>
                        <td className="px-3 py-1.5 text-ink">{row.designation ?? "—"}</td>
                        <td className="px-3 py-1">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            aria-label={`Memo Qty for ${row.salesPersonName}`}
                            value={draftQty[row.salesPersonId] ?? "0"}
                            onChange={(e) => updateQty(row.salesPersonId, e.target.value)}
                            className={cn(CONTROL, "h-7 w-full text-right tabular-nums")}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-4 border-t border-line px-4 py-2 text-xs text-ink-muted">
              <label className="flex items-center gap-2">
                <span>Rows per page:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className={cn(CONTROL, "h-7 w-16")}
                >
                  {[25, 50, 100, 200].map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </label>
              <span className="tabular-nums">
                {startIndex}-{endIndex} of {visibleRows.length}
              </span>
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="icon" aria-label="Previous page" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  <ChevronLeft className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Next page"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  <ChevronRight className="size-4" />
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </PageContainer>
  );
}
