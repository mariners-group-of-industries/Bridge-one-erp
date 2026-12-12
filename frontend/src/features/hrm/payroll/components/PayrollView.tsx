"use client";

import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronUp, Columns3, Eye, FileCheck2, Plus, RotateCw, Search, SlidersHorizontal, Wallet } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button, buttonClasses } from "@/components/ui/button";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { apiRequest, errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { resolveBreadcrumbs } from "@/lib/navigation/registry";
import { Pagination } from "@/features/configuration/sales-config/components/Pagination";
import { EmptyBlock, Input, Select, TABLE } from "@/features/configuration/entity-master-data/employee/components/kit";
import { hrmPaths } from "../../paths";
import { FilterField, MONTHS, OfficeSelect, YEARS, currentPeriod, useHrOptions } from "../../shared/hr-ui";
import { EDITABLE_STATUSES, type PayrollBatchList, type PayrollBatchRow, type PayrollBatchStatus } from "../batch-types";
import { ActionDialog, bdt } from "./payroll-ui";

type ColumnId = "businessUnit" | "officeName" | "month" | "period" | "net" | "status";

const COLUMNS: { id: ColumnId; label: string; align?: "right" | "center"; sortValue: (row: PayrollBatchRow) => string | number }[] = [
  { id: "businessUnit", label: "Business Unit", sortValue: (r) => r.businessUnit },
  { id: "officeName", label: "Office Name", sortValue: (r) => r.officeName },
  { id: "month", label: "Payroll Month", sortValue: (r) => r.month },
  { id: "period", label: "From Date & To Date", sortValue: (r) => r.fromDate },
  { id: "net", label: "Net Amount", align: "right", sortValue: (r) => r.totalNet },
  { id: "status", label: "Processing Status", align: "center", sortValue: (r) => r.status },
];

/** "Under Processing" reads as "Processing" in the list, as in the approval flow. */
const STATUS_TEXT: Record<PayrollBatchStatus, { label: string; className: string }> = {
  Draft: { label: "Draft", className: "text-ink-muted" },
  "Under Processing": { label: "Processing", className: "text-blue-700 dark:text-blue-400" },
  Approved: { label: "Approved", className: "text-green-700 dark:text-green-400" },
  Rejected: { label: "Rejected", className: "text-danger" },
  Cancelled: { label: "Cancelled", className: "text-ink-faint" },
};

const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("-");
const monthText = (month: string) => `${MONTHS[Number(month.slice(5)) - 1]} , ${month.slice(0, 4)}`;

const EMPTY_FILTER = { officeId: "", month: "", year: "" };

export function PayrollView() {
  const toast = useToast();
  const options = useHrOptions();
  const [filter, setFilter] = useState(EMPTY_FILTER);
  const [applied, setApplied] = useState(EMPTY_FILTER);
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sort, setSort] = useState<{ by: ColumnId; desc: boolean } | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<ColumnId>>(new Set());
  const [recalc, setRecalc] = useState<PayrollBatchRow | null>(null);
  const [busy, setBusy] = useState(false);

  // Search applies shortly after typing stops, from the first page.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchText.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (applied.year) query.set("year", applied.year);
  if (applied.year && applied.month) query.set("month", applied.month);
  if (applied.officeId) query.set("officeId", applied.officeId);
  if (search) query.set("search", search);
  const list = useResource(`hrm-payroll-batches?${query}`, () => apiRequest<PayrollBatchList>(`/api/hrm/payroll/batches?${query}`), { refreshOnFocus: true });
  const data = list.data;

  // Sorting a column orders the rows of the page shown.
  const rows = useMemo(() => {
    const out = [...(data?.rows ?? [])];
    const column = sort && COLUMNS.find((c) => c.id === sort.by);
    if (sort && column) {
      out.sort((a, b) => {
        const left = column.sortValue(a);
        const right = column.sortValue(b);
        const order = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right), undefined, { numeric: true });
        return sort.desc ? -order : order;
      });
    }
    return out;
  }, [data, sort]);

  const columns = COLUMNS.filter((c) => !hidden.has(c.id));
  const officeName = options.data?.offices.find((o) => o.id === applied.officeId)?.name;
  const chips = [
    officeName && `Office: ${officeName}`,
    applied.year && applied.month && `Month: ${MONTHS[Number(applied.month) - 1]}`,
    applied.year && `Year: ${applied.year}`,
  ].filter(Boolean) as string[];

  const generateHref = `${hrmPaths.payrollGenerate}?${new URLSearchParams({
    officeId: applied.officeId,
    month: applied.month || currentPeriod().month,
    year: applied.year || currentPeriod().year,
  })}`;

  function view(event: FormEvent) {
    event.preventDefault();
    setApplied(filter);
    setPage(1);
  }

  function toggleSort(by: ColumnId) {
    setSort((s) => (s?.by === by ? { by, desc: !s.desc } : { by, desc: false }));
  }

  async function recalculate() {
    if (!recalc) return;
    setBusy(true);
    try {
      await apiRequest(`/api/hrm/payroll/batches/${recalc.id}/recalculate`, { method: "POST", body: JSON.stringify({ version: recalc.version }) });
      toast.success(`Payroll ${recalc.reference} recalculated.`);
      setRecalc(null);
      list.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const iconLink = "inline-flex size-7 items-center justify-center rounded text-ink-muted transition-colors hover:bg-accent-soft hover:text-accent-strong focus-visible:ring-2 focus-visible:ring-blue-500/20 focus-visible:outline-none";
  const iconOff = "pointer-events-none opacity-35";

  return (
    <PageContainer full>
      <PageHead
        title="Payroll"
        breadcrumbs={resolveBreadcrumbs(hrmPaths.payroll).slice(1)}
        actions={
          <>
            <div className="relative w-72 max-w-full">
              <label htmlFor="payroll-search" className="sr-only">
                Search business unit, office, employee or payroll reference
              </label>
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-ink-faint" />
              <Input id="payroll-search" type="search" value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="Search business unit, office…" className="pl-8" autoComplete="off" />
            </div>
            <Link href={generateHref} className={buttonClasses("primary", "md")}>
              <Plus aria-hidden="true" />
              Salary Generate
            </Link>
          </>
        }
      />

      <div className="flex flex-col gap-3">
        {/* Filters */}
        <section className="rounded border border-line bg-surface shadow-xs">
          <div className="flex items-center gap-2 px-4 py-1.5">
            <SlidersHorizontal aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
            <span className="min-w-0 flex-1 truncate text-xs text-ink-muted">{chips.length ? chips.join(" · ") : "No filter applied"}</span>
            <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-expanded={filtersOpen} aria-label={filtersOpen ? "Hide filters" : "Show filters"} title={filtersOpen ? "Hide filters" : "Show filters"} onClick={() => setFiltersOpen((o) => !o)}>
              {filtersOpen ? <ChevronUp /> : <ChevronDown />}
            </Button>
          </div>
          {filtersOpen && (
            <form role="search" aria-label="Payroll filters" className="flex flex-wrap items-end gap-3 border-t border-line px-4 py-3" onSubmit={view}>
              <FilterField label="Office" width="w-72">
                {(id) => <OfficeSelect id={id} options={options.data} value={filter.officeId} allLabel="Select Office" onChange={(officeId) => setFilter((f) => ({ ...f, officeId }))} />}
              </FilterField>
              <FilterField label="Month" width="w-72">
                {(id) => (
                  <Select id={id} value={filter.month} onChange={(e) => setFilter((f) => ({ ...f, month: e.target.value }))} placeholder="Select Month" options={MONTHS.map((label, i) => ({ value: String(i + 1).padStart(2, "0"), label }))} />
                )}
              </FilterField>
              <FilterField label="Year" width="w-72">
                {(id) => <Select id={id} value={filter.year} onChange={(e) => setFilter((f) => ({ ...f, year: e.target.value }))} placeholder="Select Year" options={YEARS} />}
              </FilterField>
              <Button type="submit" variant="primary" loading={list.loading && !!data}>
                View
              </Button>
              {filter.month && !filter.year && <p className="w-full text-xs text-ink-faint">Choose a year too: a month filters only within a year.</p>}
            </form>
          )}
        </section>

        {/* List */}
        <section className="overflow-hidden rounded border border-line bg-surface shadow-xs">
          {list.error && !data ? (
            <div className="p-4">
              <ErrorState message={list.error.message} onRetry={list.reload} />
            </div>
          ) : !data ? (
            <div className="p-4">
              <LoadingState label="Loading payrolls…" />
            </div>
          ) : data.total === 0 ? (
            <div className="p-4">
              <EmptyBlock icon={<Wallet />} title={search || chips.length ? "No payroll matches these filters" : "No payroll generated yet"}>
                <Link href={generateHref} className={buttonClasses("accent-soft", "md")}>
                  <Plus aria-hidden="true" />
                  Salary Generate
                </Link>
              </EmptyBlock>
            </div>
          ) : (
            <>
              {list.error && (
                <div className="p-4 pb-0">
                  <ErrorState message={list.error.message} onRetry={list.reload} />
                </div>
              )}
              <div className={cn("overflow-x-auto transition-opacity", list.loading && "opacity-60")}>
                <table className={cn(TABLE.table, "min-w-max")}>
                  <thead className={TABLE.head}>
                    <tr>
                      <th scope="col" className={cn(TABLE.th, "w-14 text-center")}>
                        SL
                      </th>
                      {columns.map((c) => (
                        <SortHeader key={c.id} label={c.label} align={c.align} sort={sort?.by === c.id ? (sort.desc ? "desc" : "asc") : null} onSort={() => toggleSort(c.id)} />
                      ))}
                      <th scope="col" className={cn(TABLE.th, "relative w-36 text-center")}>
                        Action
                        <DropdownMenu
                          align="end"
                          strategy="fixed"
                          triggerLabel="Show or hide columns"
                          triggerClassName="absolute top-1/2 right-1 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded text-accent-strong hover:bg-accent-soft dark:text-accent"
                          trigger={<Columns3 className="size-4" aria-hidden="true" />}
                          items={COLUMNS.map((c) => ({
                            label: `${hidden.has(c.id) ? "Show" : "Hide"} ${c.label}`,
                            onSelect: () =>
                              setHidden((h) => {
                                const next = new Set(h);
                                if (next.has(c.id)) next.delete(c.id);
                                else next.add(c.id);
                                return next;
                              }),
                          }))}
                        />
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, index) => {
                      const status = STATUS_TEXT[row.status];
                      const canRecalc = EDITABLE_STATUSES.includes(row.status);
                      const awaitingApproval = row.status === "Under Processing";
                      const cells: Record<ColumnId, ReactNode> = {
                        businessUnit: row.businessUnit,
                        officeName: row.officeName,
                        month: monthText(row.month),
                        period: `${dmy(row.fromDate)} - ${dmy(row.toDate)}`,
                        net: bdt(row.totalNet),
                        status: <span className={cn("font-semibold", status.className)}>{status.label}</span>,
                      };
                      return (
                        <tr key={row.id} className={cn(TABLE.row, index % 2 === 1 && "bg-canvas/50")}>
                          <td className={cn(TABLE.td, "text-center tabular-nums")}>{(page - 1) * pageSize + index + 1}</td>
                          {columns.map((c) => (
                            <td key={c.id} className={cn(TABLE.td, "whitespace-nowrap", c.align === "right" && "text-right tabular-nums", c.align === "center" && "text-center", (c.id === "period" || c.id === "month") && "tabular-nums")}>
                              {cells[c.id]}
                            </td>
                          ))}
                          <td className={cn(TABLE.td, "px-1 py-1")}>
                            <div className="flex items-center justify-center gap-2">
                              <button
                                type="button"
                                className={cn(iconLink, !canRecalc && iconOff)}
                                disabled={!canRecalc}
                                title={canRecalc ? "Recalculate" : `A payroll that is ${row.status} cannot be recalculated`}
                                aria-label={`Recalculate payroll ${row.reference}`}
                                onClick={() => setRecalc(row)}
                              >
                                <RotateCw className="size-4" />
                              </button>
                              <Link href={hrmPaths.payrollBatch(row.id)} className={iconLink} title="View payroll" aria-label={`View payroll ${row.reference}`}>
                                <Eye className="size-4" />
                              </Link>
                              <Link
                                href={hrmPaths.payrollBatch(row.id)}
                                className={cn(iconLink, !awaitingApproval && iconOff)}
                                aria-disabled={!awaitingApproval}
                                tabIndex={awaitingApproval ? undefined : -1}
                                title={awaitingApproval ? (row.approval.current ? `Approve or reject — stage ${row.approval.current.stageNo} of ${row.approval.stages}: ${row.approval.current.name}` : "Approve or reject") : "Not waiting for approval"}
                                aria-label={`Approve or reject payroll ${row.reference}`}
                              >
                                <FileCheck2 className="size-4" />
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={page}
                pageSize={pageSize}
                total={data.total}
                loading={list.loading}
                noun="payrolls"
                onPage={setPage}
                onPageSize={(size) => {
                  setPageSize(size);
                  setPage(1);
                }}
              />
            </>
          )}
        </section>
      </div>

      <ActionDialog open={!!recalc} title="Recalculate payroll" confirmLabel="Recalculate" busy={busy} onConfirm={() => void recalculate()} onClose={() => setRecalc(null)}>
        {recalc && (
          <p className="text-sm text-ink">
            Calculate {recalc.officeName}&rsquo;s payroll for {monthText(recalc.month)} again from the current salary, calendar, attendance and policy data? The saved figures are replaced.
          </p>
        )}
      </ActionDialog>
    </PageContainer>
  );
}

function SortHeader({ label, align, sort, onSort }: { label: string; align?: "right" | "center"; sort: "asc" | "desc" | null; onSort: () => void }) {
  const Icon = sort === "asc" ? ArrowUp : sort === "desc" ? ArrowDown : ArrowUpDown;
  return (
    <th scope="col" className={TABLE.th} aria-sort={sort === "asc" ? "ascending" : sort === "desc" ? "descending" : "none"}>
      <button type="button" onClick={onSort} className={cn("flex w-full min-h-6 items-center gap-2 font-semibold", align === "right" && "justify-end", align === "center" && "justify-center")}>
        {label}
        <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", sort ? "text-accent-strong" : "text-ink-faint")} />
      </button>
    </th>
  );
}
