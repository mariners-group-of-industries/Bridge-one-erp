"use client";

import { BookOpen, ChevronDown, ChevronUp, Download, Info, Printer, RefreshCw, Search } from "lucide-react";
import Link from "next/link";
import { Fragment, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { CONTROL, CheckboxField, SelectField, TextField } from "@/components/ui/form-field";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { EmptyState } from "@/features/sales/components/EmptyState";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { ComboPick } from "../../components/ComboPick";
import { formatAmount, formatQty } from "../../dashboard/lib/format";
import { useFilterLookups } from "../../deliveries/components/DeliveryWorkspaceView";
import { exportTable, type ExportTable } from "../../lib/export-table";
import { formatDay } from "../../lib/use-today";
import { fetchCustomers } from "../../masters/services/masters.api";
import {
  customerSalesQuerySchema,
  type CustomerSalesGroup,
  type CustomerSalesQuery,
  type CustomerSalesRow,
} from "../schemas/customer-sales.schema";
import { fetchCustomerLedger, fetchCustomerSales, fetchSalesAreaTree, fetchSalesJournal } from "../services/customer-sales.api";
import { useReportExport } from "./ReportTable";
import { SalesUnitField } from "@/features/sales/components/SalesUnitField";

export const CUSTOMER_SALES_KEY = "customer-sales-details";
export const CUSTOMER_SALES_LABEL = "Customer Sales (Details)";

type Sum = Omit<CustomerSalesRow, "customerId" | "code" | "name" | "customerGroup" | "salesForce">;
type NumberKey = keyof Sum;
interface Column {
  key: NumberKey;
  label: string;
  qty?: boolean;
}

/** Number columns in Managerium's order (qty columns hidden by "Amount Only"). */
const NUMBER_COLUMNS: Column[] = [
  { key: "opening", label: "Opening Balance" },
  { key: "salesQty", label: "Sales Qty", qty: true },
  { key: "sales", label: "Sales" },
  { key: "returnQty", label: "Return Qty", qty: true },
  { key: "returns", label: "Sales Return" },
  { key: "netQty", label: "Net Sales Qty", qty: true },
  { key: "netSales", label: "Net Sales" },
  { key: "netWeight", label: "Net Weight", qty: true },
  { key: "collection", label: "Bank / Cash Collection" },
  { key: "adjustment", label: "Adjustments / discount" },
  { key: "vatAit", label: "VAT / AIT" },
  { key: "closing", label: "Closing Balance" },
  { key: "overdue", label: "OD" },
];

const sumRows = (rows: CustomerSalesRow[]): Sum => {
  const total = Object.fromEntries(NUMBER_COLUMNS.map((column) => [column.key, 0])) as Record<NumberKey, number>;
  for (const row of rows) for (const column of NUMBER_COLUMNS) total[column.key] += row[column.key] ?? 0;
  for (const column of NUMBER_COLUMNS) total[column.key] = Math.round(total[column.key] * 1000) / 1000;
  return total as Sum;
};

type Line = { kind: "group"; path: string[] } | { kind: "row"; sl: number; row: CustomerSalesRow } | { kind: "total"; label: string; sum: Sum; grand?: boolean };

/** Group heading, customer rows, then "Total of …" for every level that ends (deepest first), as in Managerium. */
function layout(groups: CustomerSalesGroup[]): Line[] {
  const lines: Line[] = [];
  const startsWith = (path: string[], prefix: string[]) => prefix.every((part, index) => path[index] === part);
  groups.forEach((group, index) => {
    lines.push({ kind: "group", path: group.path });
    group.rows.forEach((row, sl) => lines.push({ kind: "row", sl: sl + 1, row }));
    const next = groups[index + 1]?.path ?? [];
    let common = 0;
    while (common < group.path.length && next[common] === group.path[common]) common++;
    for (let level = group.path.length - 1; level >= common; level--) {
      const prefix = group.path.slice(0, level + 1);
      const rows = groups.filter((candidate) => startsWith(candidate.path, prefix)).flatMap((candidate) => candidate.rows);
      lines.push({ kind: "total", label: `Total of ${group.path[level]} :`, sum: sumRows(rows) });
    }
  });
  if (groups.length) lines.push({ kind: "total", label: "Grand Total :", sum: sumRows(groups.flatMap((group) => group.rows)), grand: true });
  return lines;
}

interface Filters {
  officeId: string;
  from: string;
  to: string;
  /** Selected node per Sales Setup layer (layer id -> node id). */
  areas: Record<string, string>;
  customerGroupId: string;
  customerId: string;
  groupWise: boolean;
  amountOnly: boolean;
  netWeight: boolean;
  salesForce: boolean;
}

/** Sales Analytics › Customer Sales (Details). `reportSelect` is the shared Report Type field. */
export function CustomerSalesPanel({ today, reportSelect, onExport }: { today: string; reportSelect: ReactNode; onExport: (table: ExportTable | null) => void }) {
  const { offices, groups, lookups, setup } = useFilterLookups();
  const tree = useResource("sales-area-tree", fetchSalesAreaTree);
  // Show the filters only once units/offices, customer groups and the Sales Setup areas are in,
  // so the form appears whole instead of fields popping in (and the Business Unit changing) later.
  const loaded = (resource: { data?: unknown; error?: unknown }) => Boolean(resource.data || resource.error);
  const filtersReady = loaded(lookups) && loaded(setup) && loaded(tree);
  const unitId = lookups.data?.businessUnits[0]?.id;
  const customers = useResource(unitId ? `customers:${unitId}` : null, () => fetchCustomers(unitId!));
  const [filters, setFilters] = useState<Filters>({
    officeId: "",
    from: `${today.slice(0, 8)}01`,
    to: today,
    areas: {},
    customerGroupId: "",
    customerId: "",
    groupWise: false,
    amountOnly: false,
    netWeight: false,
    salesForce: false,
  });
  const [query, setQuery] = useState<CustomerSalesQuery | null>(null);
  const [view, setView] = useState({ amountOnly: false, salesForce: false });
  const [open, setOpen] = useState(true);
  const [filterError, setFilterError] = useState<string>();
  const [ledgerFor, setLedgerFor] = useState<CustomerSalesRow | null>(null);
  const result = useResource(query ? `customer-sales:${JSON.stringify(query)}` : null, () => fetchCustomerSales(query!), { refreshOnFocus: true });
  const field = (key: "officeId" | "from" | "to" | "customerGroupId") => ({
    value: filters[key],
    onChange: (event: { target: { value: string } }) => setFilters({ ...filters, [key]: event.target.value }),
  });
  const check = (key: "groupWise" | "amountOnly" | "netWeight" | "salesForce") => ({
    checked: filters[key],
    onChange: (event: { target: { checked: boolean } }) => setFilters({ ...filters, [key]: event.target.checked }),
  });

  // Sales Setup layers (National › Division › Base …): each list shows the nodes under the ones chosen above it.
  const layers = tree.data?.layers ?? [];
  const nodes = tree.data?.nodes ?? [];
  const parentOf = new Map(nodes.map((node) => [node.id, node.parentId]));
  const isUnder = (nodeId: string, ancestorId: string) => {
    for (let at: string | null | undefined = nodeId; at; at = parentOf.get(at)) if (at === ancestorId) return true;
    return false;
  };
  const chosenAbove = (index: number) => layers.slice(0, index).reverse().map((layer) => filters.areas[layer.id]).find(Boolean);
  const areaId = layers
    .map((layer) => filters.areas[layer.id])
    .filter(Boolean)
    .at(-1);
  function pickArea(index: number, nodeId: string) {
    const areas: Record<string, string> = {};
    layers.forEach((layer, at) => {
      if (at < index && filters.areas[layer.id]) areas[layer.id] = filters.areas[layer.id];
    });
    if (nodeId) areas[layers[index].id] = nodeId;
    setFilters({ ...filters, areas });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const next: CustomerSalesQuery = {
      ...(Object.fromEntries(
        (["officeId", "from", "to", "customerGroupId", "customerId"] as const).filter((key) => filters[key]).map((key) => [key, filters[key]]),
      ) as CustomerSalesQuery),
      ...(areaId ? { areaId } : {}),
      ...(filters.groupWise ? { groupWise: "true" } : {}),
      ...(filters.netWeight ? { netWeight: "true" } : {}),
    };
    const parsed = customerSalesQuerySchema.safeParse(next);
    if (!parsed.success) return setFilterError(parsed.error.issues[0]?.message);
    setFilterError(undefined);
    setView({ amountOnly: filters.amountOnly, salesForce: filters.salesForce });
    if (JSON.stringify(next) === JSON.stringify(query)) result.reload();
    else setQuery(next);
  }

  const columns = NUMBER_COLUMNS.filter((column) => (column.key === "netWeight" ? Boolean(query?.netWeight) : !(view.amountOnly && column.qty)));
  const lines = useMemo(() => (result.data ? layout(result.data.groups) : []), [result.data]);
  const shownOffice = query?.officeId ? (lookups.data?.offices.find((office) => office.id === query.officeId)?.name ?? "-") : "All";

  // Excel / PDF: the table as printed, group headings and totals included.
  const exportable: ExportTable | null =
    query && result.data && result.data.groups.length
      ? {
          title: `${CUSTOMER_SALES_LABEL} - Office: ${shownOffice} - From Date: ${formatDay(query.from)} To Date: ${formatDay(query.to)}`,
          headers: ["SL", "Customer Code", "Customer Name", "Customer Group", ...(view.salesForce ? ["Sales Force"] : []), ...columns.map((column) => column.label)],
          rows: lines.map((line) => {
            const lead = view.salesForce ? 5 : 4;
            if (line.kind === "group") return [line.path.join(" > "), ...Array<string>(lead - 1 + columns.length).fill("")];
            if (line.kind === "total") return [...Array<string>(lead - 1).fill(""), line.label, ...columns.map((column) => line.sum[column.key] ?? 0)];
            return [
              line.sl,
              line.row.code,
              line.row.name,
              line.row.customerGroup ?? "",
              ...(view.salesForce ? [line.row.salesForce ?? ""] : []),
              ...columns.map((column) => line.row[column.key] ?? 0),
            ];
          }),
        }
      : null;
  useReportExport(exportable, onExport);

  const lead = view.salesForce ? 5 : 4;
  const cell = "border border-grid-line px-2 py-1.5";
  const numberCell = (value: number | null, column: Column) => (
    <td key={column.key} className={cn(cell, "text-right whitespace-nowrap tabular-nums", (value ?? 0) < 0 && "text-danger")}>
      {column.qty ? formatQty(value ?? 0) : formatAmount(value ?? 0)}
    </td>
  );

  return (
    <>
      <div>
        {open && !filtersReady && <LoadingState label="Loading filters…" />}
        {open && filtersReady && (
          <form onSubmit={submit} className="flex flex-col gap-3 p-4">
            <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {reportSelect}
              <SalesUnitField officeId={filters.officeId} />
              <SelectField label="Office" options={offices} {...field("officeId")} />
              <TextField label="From Date" type="date" required {...field("from")} />
              <TextField label="To Date" type="date" required {...field("to")} />
            </div>
            <CheckboxField label="Customer Group Wise" {...check("groupWise")} />
            <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {tree.error ? (
                <p role="alert" className="text-xs text-danger sm:col-span-2">
                  Sales Setup areas: {errorMessage(tree.error)}
                </p>
              ) : (
                layers.map((layer, index) => {
                  const above = chosenAbove(index);
                  return (
                    <SelectField
                      key={layer.id}
                      label={layer.name}
                      disabled={!tree.data}
                      value={filters.areas[layer.id] ?? ""}
                      onChange={(event) => pickArea(index, event.target.value)}
                      options={[
                        { value: "", label: "All" },
                        ...nodes.filter((node) => node.layerId === layer.id && (!above || isUnder(node.id, above))).map((node) => ({ value: node.id, label: node.name })),
                      ]}
                    />
                  );
                })
              )}
              <SelectField label="Customer Group" options={groups} {...field("customerGroupId")} />
              <ComboPick
                label="Customer Name"
                placeholder="All"
                loading={customers.loading && !customers.data}
                options={[{ id: "", label: "All" }, ...(customers.data ?? []).map((customer) => ({ id: customer.id, label: `${customer.code} - ${customer.name}` }))]}
                selectedId={filters.customerId}
                onPick={(id) => setFilters({ ...filters, customerId: id ?? "" })}
              />
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 sm:col-span-2">
                <CheckboxField label="Amount Only" {...check("amountOnly")} />
                <CheckboxField label="Net Weight" {...check("netWeight")} />
                <CheckboxField label="Sales Force" {...check("salesForce")} />
                <Button type="submit" variant="primary" loading={result.loading} className="ml-auto">
                  <RefreshCw aria-hidden="true" />
                  View
                </Button>
              </div>
            </div>
            {filterError && (
              <p role="alert" className="text-xs text-danger">
                {filterError}
              </p>
            )}
          </form>
        )}
        <div className="flex justify-end border-t border-line px-4 py-1.5">
          <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
            View Details
            {open ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
          </Button>
        </div>
      </div>

      <div className="border-t border-line">
        {!query ? (
          <EmptyState title="Choose the filters and press View" />
        ) : (
          <>
            <div className="flex flex-col items-center gap-0.5 px-4 py-3 text-center text-sm">
              <p>
                <span className="font-semibold text-ink">Office:</span> <span className="text-ink-muted">{shownOffice}</span>
              </p>
              <p className="font-semibold text-ink">{CUSTOMER_SALES_LABEL}</p>
              <p className="text-ink-muted">
                <span className="font-semibold text-ink">From Date:</span> {formatDay(query.from)} <span className="font-semibold text-ink">To Date:</span> {formatDay(query.to)}
              </p>
            </div>
            {result.error ? (
              <ErrorState message={errorMessage(result.error)} onRetry={result.reload} />
            ) : !result.data ? (
              <LoadingState />
            ) : result.data.groups.length === 0 ? (
              <EmptyState title="No customer has a balance or sales for these filters" />
            ) : (
              <div aria-busy={result.loading} className={cn("max-h-[70vh] overflow-auto px-4 pb-4", result.loading && "opacity-60 transition-opacity")}>
                <table className="w-full border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-grid-head text-grid-head-ink">
                    <tr>
                      <th className={cn(cell, "w-10 text-left")}>SL</th>
                      <th className={cn(cell, "text-left whitespace-nowrap")}>Customer Code</th>
                      <th className={cn(cell, "min-w-40 text-left")}>Customer Name</th>
                      <th className={cn(cell, "text-left whitespace-nowrap")}>Customer Group</th>
                      {view.salesForce && <th className={cn(cell, "text-left whitespace-nowrap")}>Sales Force</th>}
                      {columns.map((column) => (
                        <th key={column.key} className={cn(cell, "min-w-24 text-right")}>
                          {column.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="bg-surface text-ink">
                    {lines.map((line, index) => (
                      <Fragment key={index}>
                        {line.kind === "group" ? (
                          <tr className="bg-canvas">
                            <td colSpan={lead + columns.length} className={cn(cell, "font-semibold")}>
                              {line.path.join(" > ")}
                            </td>
                          </tr>
                        ) : line.kind === "total" ? (
                          <tr className={cn("font-semibold", line.grand && "bg-grid-head text-grid-head-ink")}>
                            <td colSpan={lead} className={cn(cell, "text-right")}>
                              {line.label}
                            </td>
                            {columns.map((column) => numberCell(line.sum[column.key], column))}
                          </tr>
                        ) : (
                          <tr className="hover:bg-grid-hover">
                            <td className={cn(cell, "tabular-nums")}>{line.sl}</td>
                            <td className={cn(cell, "whitespace-nowrap")}>{line.row.code}</td>
                            <td className={cell}>
                              <button
                                type="button"
                                onClick={() => setLedgerFor(line.row)}
                                className="inline-flex min-h-6 items-center gap-1 text-left text-ink underline decoration-ink-faint underline-offset-2 hover:text-accent-strong focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:outline-none"
                                title="Open the customer's General Ledger"
                              >
                                <Info aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
                                {line.row.name}
                              </button>
                            </td>
                            <td className={cell}>{line.row.customerGroup ?? ""}</td>
                            {view.salesForce && <td className={cell}>{line.row.salesForce ?? ""}</td>}
                            {columns.map((column) => numberCell(line.row[column.key], column))}
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>

      {ledgerFor && query && (
        <CustomerLedgerDialog
          key={ledgerFor.customerId}
          customer={ledgerFor}
          initial={{ officeId: query.officeId ?? "", from: query.from, to: query.to }}
          offices={offices}
          onClose={() => setLedgerFor(null)}
        />
      )}
    </>
  );
}

/** General Ledger Report of one customer (sales, returns and collections with their vouchers). */
function CustomerLedgerDialog({
  customer,
  initial,
  offices,
  onClose,
}: {
  customer: CustomerSalesRow;
  initial: { officeId: string; from: string; to: string };
  offices: { value: string; label: string }[];
  onClose: () => void;
}) {
  const toast = useToast();
  const [filters, setFilters] = useState(initial);
  const [query, setQuery] = useState(initial);
  const [search, setSearch] = useState("");
  const [voucherId, setVoucherId] = useState<string | null>(null);
  const [exporting, setExporting] = useState<"xlsx" | "pdf" | null>(null);
  const [error, setError] = useState<string>();
  const ledger = useResource(`customer-ledger:${customer.customerId}:${JSON.stringify(query)}`, () =>
    fetchCustomerLedger({ customerId: customer.customerId, from: query.from, to: query.to, ...(query.officeId ? { officeId: query.officeId } : {}) }),
  );
  const needle = search.trim().toLowerCase();
  const entries = (ledger.data?.entries ?? []).filter(
    (entry) => !needle || [entry.office, entry.transactionNo, entry.contraAccounts, entry.narration].some((text) => (text ?? "").toLowerCase().includes(needle)),
  );
  const officeLabel = offices.find((office) => office.value === query.officeId)?.label ?? "All";

  function view(event: FormEvent) {
    event.preventDefault();
    if (!filters.from || !filters.to) return setError("Select From and To dates.");
    if (filters.from > filters.to) return setError("From Date must be on or before To Date.");
    setError(undefined);
    if (JSON.stringify(filters) === JSON.stringify(query)) ledger.reload();
    else setQuery(filters);
  }

  async function download(format: "xlsx" | "pdf") {
    if (!ledger.data) return;
    setExporting(format);
    try {
      await exportTable(
        format,
        `General Ledger Of: (Customer) ${customer.name} - Office: ${officeLabel} - ${formatDay(query.from)} to ${formatDay(query.to)}`,
        ["Date", "Office", "Transaction No", "Contra Account Name", "Remarks/Narration", "Debit", "Credit", "Closing Balance"],
        [
          ["", "", "", "", "Opening Balance", "", "", ledger.data.opening],
          ...entries.map((entry) => [
            formatDay(entry.date),
            entry.office ?? "",
            entry.transactionNo,
            entry.contraAccounts,
            // Products of a sale / return after its narration.
            [entry.narration, ...entry.items.map((item) => `${item.code} ${item.name}: ${formatQty(item.qty)} ${item.uom ?? ""} @ ${formatAmount(item.rate)} = ${formatAmount(item.amount)} (VAT ${formatAmount(item.vatAmount)})`)].join("\n"),
            entry.debit,
            entry.credit,
            entry.balance,
          ]),
          ["", "", "", "", "Total", ledger.data.totalDebit, ledger.data.totalCredit, ""],
          ["", "", "", "", "Balance (During the Period)", ledger.data.balance, "", ""],
          ["", "", "", "", "Closing Balance", "", "", ledger.data.closing],
        ],
      );
    } catch (failure) {
      toast.error(errorMessage(failure));
    } finally {
      setExporting(null);
    }
  }

  const cell = "border border-grid-line px-2 py-1.5";
  return (
    <>
      <Dialog
        open
        size="2xl"
        title="General Ledger Report"
        titleClassName="text-base"
        onClose={onClose}
        footer={
          <Button variant="ghost" className="text-accent-strong" onClick={onClose}>
            CLOSE
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="text-center text-sm">
            <p>
              <span className="font-semibold">Office :</span> {officeLabel}
            </p>
            <p className="font-semibold">
              General Ledger Of: (Customer) {customer.name} <span className="font-normal text-ink-muted">({customer.code})</span>
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <form onSubmit={view} className="flex flex-wrap items-end gap-3">
              <SalesUnitField officeId={filters.officeId} className="w-48" />
              <SelectField label="Office" className="w-48" options={offices} value={filters.officeId} onChange={(event) => setFilters({ ...filters, officeId: event.target.value })} />
              <TextField label="From" type="date" className="w-40" value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} />
              <TextField label="To" type="date" className="w-40" value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} />
              <Button type="submit" variant="secondary" loading={ledger.loading}>
                View
              </Button>
            </form>
            <label className="relative ml-auto w-56">
              <span className="sr-only">Search the ledger</span>
              <Search aria-hidden="true" className="pointer-events-none absolute top-1.5 left-2 size-4 text-ink-faint" />
              <input type="search" value={search} placeholder="Search…" onChange={(event) => setSearch(event.target.value)} className={cn(CONTROL, "h-7 pl-7")} />
            </label>
            <Button variant="secondary" onClick={() => download("xlsx")} loading={exporting === "xlsx"} disabled={!ledger.data || exporting !== null}>
              <Download aria-hidden="true" />
              Excel
            </Button>
            <Button variant="secondary" onClick={() => download("pdf")} loading={exporting === "pdf"} disabled={!ledger.data || exporting !== null} aria-label="Print (PDF)">
              <Printer aria-hidden="true" />
              PDF
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}
          {ledger.error ? (
            <ErrorState message={errorMessage(ledger.error)} onRetry={ledger.reload} />
          ) : !ledger.data ? (
            <LoadingState />
          ) : (
            <div className={cn("overflow-x-auto", ledger.loading && "opacity-60 transition-opacity")}>
              <table className="w-full min-w-[56rem] border-collapse text-xs">
                <thead className="bg-grid-head text-grid-head-ink">
                  <tr>
                    <th className={cn(cell, "text-left")}>Date</th>
                    <th className={cn(cell, "text-left")}>Office</th>
                    <th className={cn(cell, "text-left")}>Transaction No</th>
                    <th className={cn(cell, "text-left")}>Contra Account Name</th>
                    <th className={cn(cell, "text-left")}>Remarks/Narration</th>
                    <th className={cn(cell, "text-right")}>Debit</th>
                    <th className={cn(cell, "text-right")}>Credit</th>
                    <th className={cn(cell, "text-right")}>Closing Balance</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="font-semibold">
                    <td colSpan={4} className={cell} />
                    <td className={cell}>Opening Balance</td>
                    <td colSpan={2} className={cell} />
                    <td className={cn(cell, "text-right tabular-nums", ledger.data.opening < 0 && "text-danger")}>{formatAmount(ledger.data.opening)}</td>
                  </tr>
                  {entries.length === 0 && (
                    <tr>
                      <td colSpan={8} className={cn(cell, "py-6 text-center text-ink-muted")}>
                        No sales, returns or collections in this period.
                      </td>
                    </tr>
                  )}
                  {entries.map((entry, index) => (
                    <Fragment key={index}>
                    <tr className="hover:bg-grid-hover">
                      <td className={cn(cell, "whitespace-nowrap")}>{formatDay(entry.date).replaceAll("/", "-")}</td>
                      <td className={cell}>{entry.office ?? ""}</td>
                      <td className={cn(cell, "whitespace-nowrap")}>
                        <span className="inline-flex items-center gap-1">
                          {entry.link ? (
                            // The sales document behind the entry (a sale opens its Sales Order), in a new tab so the report stays open.
                            <Link
                              href={entry.link}
                              target="_blank"
                              rel="noopener"
                              title="Open the document"
                              className="inline-flex min-h-6 items-center text-accent-strong underline underline-offset-2 hover:text-accent focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:outline-none"
                            >
                              {entry.transactionNo}
                            </Link>
                          ) : entry.voucherId ? (
                            <button
                              type="button"
                              onClick={() => setVoucherId(entry.voucherId)}
                              className="min-h-6 text-accent-strong underline underline-offset-2 hover:text-accent focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:outline-none"
                            >
                              {entry.transactionNo}
                            </button>
                          ) : (
                            <span title="Not posted to accounts yet">{entry.transactionNo}</span>
                          )}
                          {entry.link && entry.voucherId && (
                            <button
                              type="button"
                              onClick={() => setVoucherId(entry.voucherId)}
                              aria-label={`Account journal of ${entry.transactionNo}`}
                              title="Account journal"
                              className="inline-flex size-6 items-center justify-center rounded text-ink-muted hover:bg-grid-hover hover:text-accent focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:outline-none"
                            >
                              <BookOpen aria-hidden="true" className="size-3.5" />
                            </button>
                          )}
                        </span>
                      </td>
                      <td className={cell}>
                        {entry.contraAccounts}
                        {!entry.voucherId && <span className="block text-[11px] text-warning">Not posted to accounts yet</span>}
                      </td>
                      <td className={cell}>{entry.narration}</td>
                      <td className={cn(cell, "text-right tabular-nums")}>{formatAmount(entry.debit)}</td>
                      <td className={cn(cell, "text-right tabular-nums")}>{formatAmount(entry.credit)}</td>
                      <td className={cn(cell, "text-right tabular-nums", entry.balance < 0 && "text-danger")}>{formatAmount(entry.balance)}</td>
                    </tr>
                    {entry.items.length > 0 && (
                      // Products of the sale / return, under its ledger line.
                      <tr>
                        <td className={cell} />
                        <td colSpan={7} className={cn(cell, "bg-control p-1.5")}>
                          <table className="w-full border-collapse text-[11px]">
                            <thead className="text-ink-muted">
                              <tr>
                                <th className="px-1.5 py-0.5 text-left font-medium">Code</th>
                                <th className="px-1.5 py-0.5 text-left font-medium">Product</th>
                                <th className="px-1.5 py-0.5 text-right font-medium">Qty</th>
                                <th className="px-1.5 py-0.5 text-right font-medium">Rate</th>
                                <th className="px-1.5 py-0.5 text-right font-medium">VAT %</th>
                                <th className="px-1.5 py-0.5 text-right font-medium">VAT</th>
                                <th className="px-1.5 py-0.5 text-right font-medium">Amount</th>
                              </tr>
                            </thead>
                            <tbody>
                              {entry.items.map((item, line) => (
                                <tr key={line} className="border-t border-grid-line">
                                  <td className="px-1.5 py-0.5 whitespace-nowrap">{item.code}</td>
                                  <td className="px-1.5 py-0.5">{item.name}</td>
                                  <td className="px-1.5 py-0.5 text-right whitespace-nowrap tabular-nums">
                                    {formatQty(item.qty)} {item.uom ?? ""}
                                  </td>
                                  <td className="px-1.5 py-0.5 text-right tabular-nums">{formatAmount(item.rate)}</td>
                                  <td className="px-1.5 py-0.5 text-right tabular-nums">{formatAmount(item.vatPercent)}</td>
                                  <td className="px-1.5 py-0.5 text-right tabular-nums">{formatAmount(item.vatAmount)}</td>
                                  <td className="px-1.5 py-0.5 text-right tabular-nums">{formatAmount(item.amount)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  ))}
                  <tr className="font-semibold">
                    <td colSpan={4} className={cell} />
                    <td className={cell}>Total</td>
                    <td className={cn(cell, "text-right tabular-nums")}>{formatAmount(ledger.data.totalDebit)}</td>
                    <td className={cn(cell, "text-right tabular-nums")}>{formatAmount(ledger.data.totalCredit)}</td>
                    <td className={cell} />
                  </tr>
                  <tr className="font-semibold">
                    <td colSpan={4} className={cell} />
                    <td className={cell}>Balance (During the Period)</td>
                    <td className={cn(cell, "text-right tabular-nums", ledger.data.balance < 0 && "text-danger")}>{formatAmount(ledger.data.balance)}</td>
                    <td colSpan={2} className={cell} />
                  </tr>
                  <tr className="bg-grid-head font-semibold">
                    <td colSpan={4} className={cell} />
                    <td className={cell}>Closing Balance</td>
                    <td colSpan={2} className={cell} />
                    <td className={cn(cell, "text-right tabular-nums", ledger.data.closing < 0 && "text-danger")}>{formatAmount(ledger.data.closing)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Dialog>
      {voucherId && <JournalDetailDialog id={voucherId} onClose={() => setVoucherId(null)} />}
    </>
  );
}

/** Account Journal Details of one voucher. */
function JournalDetailDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const voucher = useResource(`sales-journal:${id}`, () => fetchSalesJournal(id));
  const cell = "border border-grid-line px-2 py-1.5";
  const data = voucher.data;
  const meta = (label: string, value: string | null) => (
    <span className="mr-4 inline-block">
      <span className="font-semibold">{label}</span> : {value || "-"}
    </span>
  );
  return (
    <Dialog
      open
      size="xl"
      title="Account Journal Details"
      titleClassName="text-base"
      onClose={onClose}
      footer={
        <Button variant="ghost" className="text-danger" onClick={onClose}>
          CLOSE
        </Button>
      }
    >
      {voucher.error ? (
        <ErrorState message={errorMessage(voucher.error)} onRetry={voucher.reload} />
      ) : !data ? (
        <LoadingState />
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          <p className="leading-relaxed">
            {meta("Voucher No", data.voucherNumber)}
            {meta("Voucher Date", formatDay(data.date).replaceAll("/", "-"))}
            {meta("Voucher Type", data.voucherType)}
            {meta("Office Name", data.officeName)}
            {meta("Narration", data.narration)}
            {meta("Created By", data.createdBy)}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] border-collapse text-xs">
              <thead className="bg-grid-head text-grid-head-ink">
                <tr>
                  <th className={cn(cell, "text-left")}>Chart Of Account No</th>
                  <th className={cn(cell, "text-left")}>Chart Of Account Name</th>
                  <th className={cn(cell, "text-left")}>Remarks</th>
                  <th className={cn(cell, "text-right")}>Debit</th>
                  <th className={cn(cell, "text-right")}>Credit</th>
                </tr>
              </thead>
              <tbody>
                {data.lines.map((line, index) => (
                  <tr key={index}>
                    <td className={cell}>{line.accountCode}</td>
                    <td className={cell}>{line.accountName}</td>
                    <td className={cell}>{line.remarks ?? ""}</td>
                    <td className={cn(cell, "text-right tabular-nums")}>{line.debit ? formatAmount(line.debit) : ""}</td>
                    <td className={cn(cell, "text-right tabular-nums")}>{line.credit ? formatAmount(line.credit) : ""}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td colSpan={3} className={cell}>
                    Total:
                  </td>
                  <td className={cn(cell, "text-right tabular-nums")}>{formatAmount(data.totalDebit)}</td>
                  <td className={cn(cell, "text-right tabular-nums")}>{formatAmount(data.totalCredit)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Dialog>
  );
}
