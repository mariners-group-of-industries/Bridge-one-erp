"use client";

import { Printer } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { SelectField, TextField } from "@/components/ui/form-field";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { FilterBar, RtmPage, options } from "../components/kit";
import { EMPTY_TERRITORY, ListCard, TerritoryFields, ViewButton, useTerritory, useViewFilters } from "../components/sales-filters";
import { distributorStock } from "../navigation";
import { rtmPaths } from "../paths";
import { money, qty, rtmApi, today } from "../services/rtm.api";

interface StockRow {
  distributorId: string;
  distributorCode: string;
  distributorName: string;
  distributorPhone: string | null;
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  opening: number;
  stock: number;
  adjustment: number;
  returned: number;
  secondarySales: number;
  secondaryReturn: number;
  transferIn: number;
  transferOut: number;
  balance: number;
  tpRate: number;
  stockValue: number;
}

interface StockOptions {
  distributors: { id: string; code: string; name: string; phone: string | null; groupIds: string[] }[];
  customerGroups: { id: string; name: string }[];
  items: { id: string; code: string; name: string }[];
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const thisYear = new Date().getFullYear();
const YEARS = Array.from({ length: 6 }, (_, i) => String(thisYear - i));
const pad = (n: number) => String(n).padStart(2, "0");
/** The month's first day and its last day (today for the current month). */
const monthRange = (year: string, month: string) => {
  const y = Number(year);
  const m = Number(month);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const t = today();
  return { from: `${year}-${pad(m)}-01`, to: last > t ? t : last };
};
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

const NUMBERS = ["opening", "stock", "adjustment", "returned", "secondarySales", "secondaryReturn", "transferIn", "transferOut", "balance"] as const;

/**
 * Distributor Stock (as Managerium's Distributor Stock Report): per distributor and
 * item, opening stock and every movement of the period, the balance and its value.
 */
export function DistributorStockView() {
  const toast = useToast();
  const territory = useTerritory();
  const can = useFeaturePermissions(rtmPaths.distributorStock);
  const opts = useResource("rtm-distributor-stock-options", () => rtmApi.get<StockOptions>("distributor-stock/options"));
  const now = new Date();
  const f = useViewFilters({
    ...EMPTY_TERRITORY,
    year: String(now.getFullYear()),
    month: String(now.getMonth() + 1),
    ...monthRange(String(now.getFullYear()), String(now.getMonth() + 1)),
    customerGroupId: "",
    distributorId: "",
    itemId: "",
  });
  const a = f.applied;
  const [viewed, setViewed] = useState(false);
  const list = useResource(viewed ? `rtm-distributor-stock-${f.key}` : null, () => rtmApi.get<StockRow[]>("distributor-stock", a));
  const [query, setQuery] = useState("");

  const distributors = (opts.data?.distributors ?? []).filter((d) => !f.draft.customerGroupId || d.groupIds.includes(f.draft.customerGroupId));
  const q = query.trim().toLowerCase();
  const rows = (list.data ?? []).filter((r) => !q || `${r.distributorName} ${r.distributorCode} ${r.itemName} ${r.itemCode}`.toLowerCase().includes(q));

  const view = () => {
    if (f.draft.from > f.draft.to) return toast.error("From date is after To date.");
    setViewed(true);
    f.view(list.reload);
  };
  const setPeriod = (year: string, month: string) => f.set({ year, month, ...(year && month ? monthRange(year, month) : {}) });

  const num = (key: (typeof NUMBERS)[number], header: string): Column<StockRow> => ({
    id: key,
    header,
    cell: (r) => qty(r[key]),
    sortValue: (r) => r[key],
    className: "text-right tabular-nums whitespace-nowrap",
  });
  const columns: Column<StockRow>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => i + 1, className: "w-10 text-right tabular-nums" },
    {
      id: "partner",
      header: "Partner Name",
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-medium text-ink">{r.distributorName}</span>
          <span className="font-mono text-[12px] text-ink-faint">{r.distributorCode}</span>
        </span>
      ),
      sortValue: (r) => r.distributorName,
    },
    { id: "item", header: "Item Name", cell: (r) => r.itemName, sortValue: (r) => r.itemName },
    { id: "code", header: "Item Code", cell: (r) => <span className="font-mono text-xs">{r.itemCode}</span>, sortValue: (r) => r.itemCode },
    num("opening", "Opening Qty."),
    num("stock", "Stock Qty."),
    num("adjustment", "Stock Adj. Qty."),
    num("returned", "Return Qty."),
    num("secondarySales", "Secondary Sales Qty."),
    num("secondaryReturn", "Secondary Sales Return Qty."),
    num("transferIn", "Transfer In Qty"),
    num("transferOut", "Transfer Out Qty"),
    { ...num("balance", "Balance Qty."), cell: (r) => <span className="font-semibold">{qty(r.balance)}</span> },
    { id: "tp", header: "TP Rate", cell: (r) => money(r.tpRate), sortValue: (r) => r.tpRate, className: "text-right tabular-nums" },
    { id: "value", header: "Stock Value", cell: (r) => money(r.stockValue), sortValue: (r) => r.stockValue, className: "text-right tabular-nums font-semibold" },
  ];
  const total = (k: (typeof NUMBERS)[number] | "stockValue") => rows.reduce((t, r) => t + r[k], 0);

  return (
    <RtmPage page={distributorStock}>
      <FilterBar loading={!territory.data || !opts.data}>
        <SelectField label="Year" className="w-28" value={f.draft.year} onChange={(e) => setPeriod(e.target.value, f.draft.month)} options={YEARS.map((y) => ({ value: y, label: y }))} />
        <SelectField label="Month" className="w-36" value={f.draft.month} onChange={(e) => setPeriod(f.draft.year, e.target.value)} options={MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))} />
        <TextField label="From Date" type="date" className="w-40" value={f.draft.from} max={f.draft.to} onChange={(e) => f.set({ from: e.target.value })} />
        <TextField label="To Date" type="date" className="w-40" value={f.draft.to} min={f.draft.from} onChange={(e) => f.set({ to: e.target.value })} />
        <SelectField
          label="Customer Group"
          className="w-52"
          value={f.draft.customerGroupId}
          onChange={(e) => {
            const group = e.target.value;
            const keep = (opts.data?.distributors ?? []).find((d) => d.id === f.draft.distributorId)?.groupIds.includes(group);
            f.set({ customerGroupId: group, distributorId: !group || keep ? f.draft.distributorId : "" });
          }}
          options={options(opts.data?.customerGroups, (g) => g.name, (g) => g.id, "All groups")}
        />
        <SelectField
          label="Customer Name"
          className="w-64"
          value={f.draft.distributorId}
          onChange={(e) => f.set({ distributorId: e.target.value })}
          options={options(distributors, (d) => `${d.name}${d.phone ? ` (${d.phone})` : ` (${d.code})`}`, (d) => d.id, distributors.length ? "All distributors" : "No distributor")}
        />
        <SelectField label="Item" className="w-64" value={f.draft.itemId} onChange={(e) => f.set({ itemId: e.target.value })} options={options(opts.data?.items, (i) => `${i.code} · ${i.name}`, (i) => i.id, "All items")} />
        <TerritoryFields withSr={false} value={f.draft} onChange={(v) => f.set(v)} territory={territory.data} />
        <ViewButton loading={list.loading} onClick={view} />
        <Button className="mb-px" disabled={!list.data?.length} onClick={() => window.print()} title="Print, or save as PDF from the print dialog">
          <Printer /> Print/PDF
        </Button>
      </FilterBar>

      {!viewed ? (
        <EmptyState title="Pick the period">Choose the dates (and a distributor, group, item or area to narrow it), then View.</EmptyState>
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <ListCard
          title={`Distributor Stock · ${dmy(a.from)} to ${dmy(a.to)}`}
          rows={rows}
          query={query}
          onQuery={setQuery}
          placeholder="Search distributor or item…"
          exportPage="distributor-stock"
          canExport={can.export}
          exportFile={{
            title: `Distributor Stock ${a.from} to ${a.to}`,
            headers: ["SL", "Partner Code", "Partner Name", "Item Code", "Item Name", "Opening Qty", "Stock Qty", "Stock Adj Qty", "Return Qty", "Secondary Sales Qty", "Secondary Sales Return Qty", "Transfer In Qty", "Transfer Out Qty", "Balance Qty", "TP Rate", "Stock Value"],
            row: (r, i) => [i + 1, r.distributorCode, r.distributorName, r.itemCode, r.itemName, ...NUMBERS.map((k) => r[k]), r.tpRate, r.stockValue],
          }}
        >
          <DataTable
            sheet
            rows={rows}
            columns={columns}
            getRowId={(r) => `${r.distributorId}:${r.itemId}`}
            getRowLabel={(r) => `${r.distributorName} ${r.itemName}`}
            emptyState={<EmptyState title="No stock">No distributor matches these filters.</EmptyState>}
            footer={() => ({ ...Object.fromEntries(NUMBERS.map((k) => [k, qty(total(k))])), value: money(total("stockValue")) })}
          />
        </ListCard>
      )}
    </RtmPage>
  );
}
