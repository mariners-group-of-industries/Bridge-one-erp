"use client";

import { Check, Eye, Plus, Printer, Truck, Undo2, Wallet, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { CONTROL, Checkbox, SelectField, TextField } from "@/components/ui/form-field";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { collection, delivery, directDelivery, outletLedger, retailOrder, salesReturn } from "../navigation";
import { money, monthStart, qty, rtmApi, today, type Lookups } from "../services/rtm.api";
import { DateRange, FilterBar, FormDialog, Kpi, RtmPage, SimpleTable, StatusBadge, options, useAction, useLookups, type FieldDef } from "../components/kit";
import { EMPTY_TERRITORY, ListCard, OutletPicker, RowAction, TerritoryFields, ViewButton, areaReady, searchOutlets, useTerritory, useViewFilters, type TerritoryValue } from "../components/sales-filters";
import { rtmPaths } from "../paths";

interface DocLine {
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  qty: number;
  rate: number;
  amount: number;
}

const srOptions = (l: Lookups | undefined) => options(l?.srs, (s) => `${s.code} · ${s.name}`, (s) => s.id, "None");

// ── Retail orders ────────────────────────────────────────────────────────────

interface OutletRef {
  outletCode: string;
  outletName: string;
  outletPhone: string | null;
}

interface Order extends OutletRef {
  id: string;
  number: string;
  orderDate: string;
  outlet: string;
  distributor: string;
  srId: string | null;
  sr: string | null;
  srCode: string | null;
  status: string;
  subtotal: number;
  discount: number;
  total: number;
  offer: string | null;
  orderedQty: number;
  deliveredQty: number;
  deliveries: string[];
  remarks: string | null;
  lines: (DocLine & { lineId: string; deliveredQty: number; openQty: number })[];
  updatedAt: string;
}

const ORDER_LABELS = { PENDING: "Not delivered", APPROVED: "Partly delivered", COMPLETED: "Delivered" };

const slColumn = <T,>(): Column<T> => ({ id: "sl", header: "SL", cell: (_r, i) => i + 1, className: "w-12 text-right tabular-nums" });
const actionColumn = <T,>(cell: (row: T) => ReactNode, header = "Action"): Column<T> => ({ id: "action", header, cell: (r) => <div className="flex items-center gap-0.5">{cell(r)}</div>, className: "w-24" });
const outletColumn = <T extends OutletRef>(header: string): Column<T> => ({
  id: "outlet",
  header,
  cell: (r) => (
    <span className="flex flex-col">
      <span className="font-semibold text-ink">{r.outletName}</span>
      <span className="font-mono text-[12px] text-ink-faint">{r.outletCode}</span>
    </span>
  ),
  sortValue: (r) => r.outletName,
});
const mobileColumn = <T extends OutletRef>(): Column<T> => ({
  id: "mobile",
  header: "Mobile",
  cell: (r) => (r.outletPhone ? <a href={`tel:${r.outletPhone}`} className="tabular-nums hover:underline">{r.outletPhone}</a> : "—"),
});
const srText = (r: { sr: string | null; srCode: string | null }) => (r.sr ? `${r.srCode ? `${r.srCode} · ` : ""}${r.sr}` : "");

/** One outlet on the Retail Order list: that day's order, "No Order", or Pending. */
interface SheetRow extends OutletRef {
  outletId: string;
  srId: string | null;
  sr: string | null;
  srCode: string | null;
  date: string;
  status: "PENDING" | "ORDERED" | "NO_ORDER";
  orderId: string | null;
  orderNumber: string | null;
  orderStatus: string | null;
  itemQty: number;
  total: number;
  noOrderId: string | null;
  noOrderReason: string | null;
}

const SHEET_STATUS: Record<SheetRow["status"], { label: string; variant: "warning" | "success" | "neutral" }> = {
  PENDING: { label: "Pending", variant: "warning" },
  ORDERED: { label: "Ordered", variant: "success" },
  NO_ORDER: { label: "No Order", variant: "neutral" },
};

/** Filters kept in the address, so coming back from Create Retail Order shows the same list. */
const SHEET_KEYS = ["aboveId", "basePointId", "routeId", "marketId", "srId", "date"] as const;
const sheetQuery = (v: Record<(typeof SHEET_KEYS)[number], string>) => new URLSearchParams(SHEET_KEYS.filter((k) => v[k]).map((k) => [k, v[k]])).toString();

/**
 * Retail Order: Base Point › Route › Market (from Sales Setup) and a date list the
 * market's outlets with that day's order. "+" opens Create Retail Order.
 */
export function RetailOrderView() {
  const params = useSearchParams();
  const router = useRouter();
  const territory = useTerritory();
  const can = useFeaturePermissions(rtmPaths.retailOrder);
  const canDeliver = useFeaturePermissions(rtmPaths.delivery).create;
  const initial = { ...EMPTY_TERRITORY, date: today(), ...Object.fromEntries(SHEET_KEYS.map((k) => [k, params.get(k) ?? ""]).filter(([, v]) => v)) };
  const f = useViewFilters(initial);
  const a = f.applied;
  const ready = areaReady(territory.data, a);
  const list = useResource(`rtm-order-sheet-${f.key}`, () => (ready ? rtmApi.get<SheetRow[]>("retail-order/sheet", a) : Promise.resolve([] as SheetRow[])));
  const [query, setQuery] = useState("");
  const [viewing, setViewing] = useState<Order | null>(null);
  const [delivering, setDelivering] = useState<Order | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const { busy, run } = useAction(list.reload);
  const toast = useToast();
  const rows = searchOutlets(list.data, query);

  const view = () => {
    if (!areaReady(territory.data, f.draft)) return toast.error("Pick the national, division and territory.");
    router.replace(`${rtmPaths.retailOrder}?${sheetQuery(f.draft)}`, { scroll: false });
    f.view(list.reload);
  };
  /** Loads the full order behind a row (lines, deliveries) for View / Deliver. */
  const openOrder = async (r: SheetRow, then: (o: Order) => void) => {
    setOpening(r.outletId);
    try {
      const orders = await rtmApi.get<Order[]>("retail-order", { outletId: r.outletId, from: r.date, to: r.date });
      const o = orders.find((x) => x.id === r.orderId);
      if (o) then(o);
      else toast.error("The order was not found. Reload the list.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setOpening(null);
    }
  };
  const createHref = (r: SheetRow) =>
    `${rtmPaths.retailOrder}/new?${new URLSearchParams({ outletId: r.outletId, date: r.date, ...(a.srId || r.srId ? { srId: a.srId || r.srId! } : {}), back: sheetQuery(a) })}`;

  const columns: Column<SheetRow>[] = [
    slColumn(),
    outletColumn("Outlet Name"),
    { id: "sr", header: "Sales Force", cell: (r) => srText(r) || "—", sortValue: (r) => r.sr ?? "" },
    mobileColumn(),
    { id: "date", header: "Date", cell: (r) => r.date, className: "whitespace-nowrap" },
    { id: "order", header: "Order", cell: (r) => (r.orderNumber ? <span className="font-mono text-xs font-semibold">{r.orderNumber}</span> : "—") },
    { id: "qty", header: "Item Qty", cell: (r) => qty(r.itemQty), sortValue: (r) => r.itemQty, className: "text-right tabular-nums" },
    { id: "total", header: "Total", cell: (r) => money(r.total), sortValue: (r) => r.total, className: "text-right tabular-nums" },
    {
      id: "status",
      header: "Status",
      cell: (r) => (
        <span className="flex flex-col items-start gap-0.5">
          <Badge variant={SHEET_STATUS[r.status].variant}>{SHEET_STATUS[r.status].label}</Badge>
          {r.orderStatus && <span className="text-[11px] text-ink-faint">{ORDER_LABELS[r.orderStatus as keyof typeof ORDER_LABELS] ?? r.orderStatus}</span>}
          {r.noOrderReason && <span className="text-[11px] text-ink-faint">{r.noOrderReason}</span>}
        </span>
      ),
      sortValue: (r) => r.status,
    },
    actionColumn((r) => (
      <>
        {r.status === "PENDING" && can.create && (
          <Link href={createHref(r)} aria-label={`Create order for ${r.outletName}`} title="Create Retail Order" className={buttonClasses("ghost", "icon")}>
            <Plus />
          </Link>
        )}
        {r.status === "ORDERED" && (
          <>
            <RowAction label={`View ${r.orderNumber}`} icon={<Eye />} loading={opening === r.outletId} onClick={() => openOrder(r, setViewing)} />
            {canDeliver && (r.orderStatus === "PENDING" || r.orderStatus === "APPROVED") && <RowAction label={`Deliver ${r.orderNumber}`} icon={<Truck />} onClick={() => openOrder(r, setDelivering)} />}
            {can.edit && r.orderStatus === "PENDING" && (
              <RowAction label={`Cancel ${r.orderNumber}`} tone="danger" icon={<X />} loading={busy === r.orderId} onClick={() => run(r.orderId!, () => rtmApi.post(`retail-order/${r.orderId}/cancel`), `${r.orderNumber} cancelled.`)} />
            )}
          </>
        )}
        {r.status === "NO_ORDER" && can.create && (
          <RowAction label={`Undo No Order for ${r.outletName}`} icon={<Undo2 />} loading={busy === r.noOrderId} onClick={() => run(r.noOrderId!, () => rtmApi.del(`retail-order/no-order/${r.noOrderId}`), `${r.outletName} is pending again.`)} />
        )}
      </>
    )),
  ];
  const counts = (list.data ?? []).reduce((c, r) => ({ ...c, [r.status]: (c[r.status] ?? 0) + 1 }), {} as Partial<Record<SheetRow["status"], number>>);

  return (
    <RtmPage page={retailOrder}>
      <FilterBar loading={!territory.data}>
        <TerritoryFields required value={f.draft} onChange={f.set} territory={territory.data} />
        <TextField label="Date" required type="date" className="w-40" value={f.draft.date} onChange={(e) => f.set({ date: e.target.value })} />
        <ViewButton loading={list.loading} onClick={view} />
      </FilterBar>
      {!ready ? (
        <EmptyState title="Pick the area">Choose National, Division and Territory (Base Point, Route and Market narrow it), then View to list the outlets and take their orders.</EmptyState>
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <ListCard
          title={`Outlets · ${counts.ORDERED ?? 0} ordered · ${counts.NO_ORDER ?? 0} no order · ${counts.PENDING ?? 0} pending`}
          rows={rows}
          query={query}
          onQuery={setQuery}
          placeholder="Search by outlet name…"
          exportPage="retail-order"
          canExport={can.export}
          exportFile={{
            title: `Retail Orders ${a.date}`,
            headers: ["SL", "Outlet Code", "Outlet Name", "Sales Force", "Mobile", "Date", "Order", "Item Qty", "Total", "Status"],
            row: (r, i) => [i + 1, r.outletCode, r.outletName, srText(r) || null, r.outletPhone, r.date, r.orderNumber, r.itemQty, r.total, SHEET_STATUS[r.status].label],
          }}
        >
          <DataTable
            sheet
            rows={rows}
            columns={columns}
            getRowId={(r) => r.outletId}
            getRowLabel={(r) => r.outletName}
            emptyState={<EmptyState title="No outlets">No approved outlet has this market as its area in Outlet Setup.</EmptyState>}
            footer={(r) => ({ qty: qty(r.reduce((t, x) => t + x.itemQty, 0)), total: money(r.reduce((t, x) => t + x.total, 0)) })}
          />
        </ListCard>
      )}
      {viewing && <OrderDetail order={viewing} onClose={() => setViewing(null)} />}
      {delivering && <DeliverDialog order={delivering} onClose={() => setDelivering(null)} onDone={list.reload} />}
    </RtmPage>
  );
}

function DetailHead({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] sm:grid-cols-3">
      {items.map(([label, value]) => (
        <div key={label} className="flex flex-col">
          <dt className="text-xs font-medium text-ink-muted">{label}</dt>
          <dd className="text-ink">{value || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

function LinesTable({ lines, delivered }: { lines: (DocLine & { deliveredQty?: number })[]; delivered?: boolean }) {
  return (
    <div className="overflow-x-auto rounded border border-line">
      <table className="w-full text-[13px]">
        <thead className="bg-canvas text-xs text-ink-muted">
          <tr>
            <th className="px-2.5 py-2 text-left font-semibold">Item</th>
            <th className="px-2.5 py-2 text-right font-semibold">Qty</th>
            {delivered && <th className="px-2.5 py-2 text-right font-semibold">Delivered</th>}
            <th className="px-2.5 py-2 text-right font-semibold">Rate</th>
            <th className="px-2.5 py-2 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i} className="border-t border-line">
              <td className="px-2.5 py-1.5">
                {l.itemName} <span className="font-mono text-[12px] text-ink-faint">{l.itemCode}</span>
              </td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{qty(l.qty)} {l.uom}</td>
              {delivered && <td className="px-2.5 py-1.5 text-right tabular-nums">{qty(l.deliveredQty)}</td>}
              <td className="px-2.5 py-1.5 text-right tabular-nums">{money(l.rate)}</td>
              <td className="px-2.5 py-1.5 text-right tabular-nums">{money(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Totals({ subtotal, discount, total }: { subtotal: number; discount: number; total: number }) {
  return (
    <dl className="ml-auto grid w-full max-w-64 grid-cols-2 gap-y-1 text-[13px]">
      <dt className="text-ink-muted">Subtotal</dt>
      <dd className="text-right tabular-nums">{money(subtotal)}</dd>
      <dt className="text-ink-muted">Discount</dt>
      <dd className="text-right tabular-nums">{money(discount)}</dd>
      <dt className="font-semibold text-ink">Total</dt>
      <dd className="text-right font-semibold tabular-nums">{money(total)}</dd>
    </dl>
  );
}

function OrderDetail({ order: o, onClose }: { order: Order; onClose: () => void }) {
  return (
    <Dialog open size="xl" title={`Retail Order ${o.number}`} description={`${o.outletCode} · ${o.outletName}`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div className="flex flex-col gap-4">
        <DetailHead
          items={[
            ["Date", o.orderDate],
            ["Status", <StatusBadge key="s" status={o.status} labels={ORDER_LABELS} />],
            ["Sales force", srText(o)],
            ["Mobile", o.outletPhone],
            ["Distributor", o.distributor],
            ["Deliveries", o.deliveries.join(", ")],
            ["Offer", o.offer],
            ["Remarks", o.remarks],
          ]}
        />
        <LinesTable lines={o.lines} delivered />
        <Totals subtotal={o.subtotal} discount={o.discount} total={o.total} />
      </div>
    </Dialog>
  );
}

// ── Delivery ─────────────────────────────────────────────────────────────────

interface Delivery extends OutletRef {
  id: string;
  number: string;
  deliveryDate: string;
  order: string | null;
  outlet: string;
  distributor: string;
  srId: string | null;
  sr: string | null;
  srCode: string | null;
  isDirect: boolean;
  status: string;
  subtotal: number;
  discount: number;
  total: number;
  remarks: string | null;
  lines: DocLine[];
  updatedAt: string;
}

const DELIVERY_LABELS = { COMPLETED: "Delivered" };
const DELIVERY_TYPES = [
  { value: "", label: "All types" },
  { value: "ORDER", label: "Against order" },
  { value: "DIRECT", label: "Direct delivery" },
];

const DELIVERY_STATUS = [
  { value: "ALL", label: "All" },
  { value: "PENDING", label: "Pending" },
  { value: "APPROVED", label: "Partly delivered" },
  { value: "COMPLETED", label: "Delivered" },
];
const DELIVERY_ORDER_LABELS = { PENDING: "Pending", APPROVED: "Partly delivered", COMPLETED: "Delivered" };
const deliverable = (o: Order) => o.status === "PENDING" || o.status === "APPROVED";

interface DeliverySheet {
  deliveryType: "ORDER" | "DIRECT";
  orders: Order[];
  deliveries: Delivery[];
}

/**
 * Delivery as on Managerium: Delivery Type, Base Point › Route › Market (Sales
 * Setup), Sales Force, Delivered By (distributor), Status and dates. Order Wise
 * lists the market's retail orders; tick them and "Clear Order" delivers what is
 * open on each, or Deliver one order item by item.
 */
export function DeliveryView() {
  const territory = useTerritory();
  const toast = useToast();
  const can = useFeaturePermissions(rtmPaths.delivery);
  const f = useViewFilters({ deliveryType: "ORDER", ...EMPTY_TERRITORY, distributorId: "", status: "ALL", from: today(), to: today() });
  const a = f.applied;
  const ready = Boolean(areaReady(territory.data, a) && a.distributorId);
  const list = useResource(`rtm-delivery-sheet-${f.key}`, () => (ready ? rtmApi.get<DeliverySheet>("delivery/sheet", a) : Promise.resolve(null)));
  const area = { basePointId: f.draft.basePointId, routeId: f.draft.routeId, marketId: f.draft.marketId, aboveId: f.draft.aboveId ?? "" };
  const areaPicked = areaReady(territory.data, f.draft);
  const distributors = useResource(`rtm-delivery-distributors-${JSON.stringify(area)}`, () =>
    areaPicked ? rtmApi.get<{ id: string; code: string; name: string }[]>("delivery/distributors", area) : Promise.resolve([]),
  );
  const distributorList = distributors.data ?? [];
  // Delivered By follows the area: keep the pick only while it serves that area.
  const distributorId = distributorList.some((d) => d.id === f.draft.distributorId) ? f.draft.distributorId : distributorList.length === 1 ? distributorList[0].id : "";
  if (distributorId !== f.draft.distributorId && !distributors.loading) f.set({ distributorId });

  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [clearing, setClearing] = useState(false);
  const [viewingOrder, setViewingOrder] = useState<Order | null>(null);
  const [delivering, setDelivering] = useState<Order | null>(null);
  const [viewing, setViewing] = useState<Delivery | null>(null);
  const isOrder = list.data?.deliveryType !== "DIRECT";
  const orders = searchOutlets(list.data?.orders, query);
  const deliveries = searchOutlets(list.data?.deliveries, query);
  const open = orders.filter(deliverable);
  const pickedOrders = open.filter((o) => picked.has(o.id));

  const view = () => {
    if (!areaReady(territory.data, f.draft)) return toast.error("Pick the national, division and territory.");
    if (!f.draft.distributorId) return toast.error(distributorList.length ? "Pick Delivered By." : "No distributor serves outlets in this market.");
    if (f.draft.from > f.draft.to) return toast.error("From date is after To date.");
    setPicked(new Set());
    f.view(list.reload);
  };
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allPicked = open.length > 0 && open.every((o) => picked.has(o.id));

  const orderColumns: Column<Order>[] = [
    {
      id: "pick",
      header: "",
      cell: (o) => (
        <label className="-m-1 inline-flex size-7 cursor-pointer items-center justify-center">
          <span className="sr-only">Tick {o.number}</span>
          <Checkbox checked={picked.has(o.id)} disabled={!deliverable(o) || !can.create} onChange={() => toggle(o.id)} />
        </label>
      ),
      className: "w-10",
    },
    slColumn(),
    outletColumn("Outlet"),
    { id: "sr", header: "Sales Force", cell: (o) => srText(o) || "—", sortValue: (o) => o.sr ?? "" },
    mobileColumn(),
    { id: "date", header: "Date", cell: (o) => o.orderDate, sortValue: (o) => o.orderDate, className: "whitespace-nowrap" },
    { id: "order", header: "Order", cell: (o) => <span className="font-mono text-xs font-semibold">{o.number}</span>, sortValue: (o) => o.number },
    { id: "ordered", header: "Ordered", cell: (o) => qty(o.orderedQty), sortValue: (o) => o.orderedQty, className: "text-right tabular-nums" },
    { id: "delivered", header: "Delivered", cell: (o) => qty(o.deliveredQty), sortValue: (o) => o.deliveredQty, className: "text-right tabular-nums" },
    { id: "total", header: "Amount", cell: (o) => money(o.total), sortValue: (o) => o.total, className: "text-right tabular-nums" },
    { id: "status", header: "Status", cell: (o) => <StatusBadge status={o.status} labels={DELIVERY_ORDER_LABELS} />, sortValue: (o) => o.status },
    actionColumn((o) => (
      <>
        <RowAction label={`View ${o.number}`} icon={<Eye />} onClick={() => setViewingOrder(o)} />
        {can.create && deliverable(o) && <RowAction label={`Deliver ${o.number}`} icon={<Truck />} onClick={() => setDelivering(o)} />}
      </>
    )),
  ];
  const directColumns: Column<Delivery>[] = [
    slColumn(),
    outletColumn("Outlet"),
    { id: "sr", header: "Sales Force", cell: (d) => srText(d) || "—", sortValue: (d) => d.sr ?? "" },
    mobileColumn(),
    { id: "date", header: "Date", cell: (d) => d.deliveryDate, sortValue: (d) => d.deliveryDate, className: "whitespace-nowrap" },
    { id: "number", header: "Delivery", cell: (d) => <span className="font-mono text-xs font-semibold">{d.number}</span>, sortValue: (d) => d.number },
    { id: "total", header: "Amount", cell: (d) => money(d.total), sortValue: (d) => d.total, className: "text-right tabular-nums" },
    { id: "status", header: "Status", cell: (d) => <StatusBadge status={d.status} labels={DELIVERY_LABELS} /> },
    actionColumn((d) => <RowAction label={`View ${d.number}`} icon={<Eye />} onClick={() => setViewing(d)} />),
  ];

  return (
    <RtmPage page={delivery}>
      <FilterBar loading={!territory.data}>
        <SelectField label="Delivery Type" required className="w-40" value={f.draft.deliveryType} onChange={(e) => f.set({ deliveryType: e.target.value })} options={DELIVERY_TYPES.filter((t) => t.value)} />
        <TerritoryFields required value={f.draft} onChange={f.set} territory={territory.data} />
        <SelectField
          label="Delivered By"
          required
          className="w-56"
          value={f.draft.distributorId}
          disabled={!areaPicked || distributors.loading}
          onChange={(e) => f.set({ distributorId: e.target.value })}
          options={options(distributorList, (d) => `${d.code} · ${d.name}`, (d) => d.id, !areaPicked ? "Pick the territory first" : distributors.loading ? "Loading…" : distributorList.length ? "Select distributor" : "No distributor here")}
        />
        {f.draft.deliveryType === "ORDER" && <SelectField label="Status" required className="w-40" value={f.draft.status} onChange={(e) => f.set({ status: e.target.value })} options={DELIVERY_STATUS} />}
        <DateRange from={f.draft.from} to={f.draft.to} onChange={(from, to) => f.set({ from, to })} />
        <ViewButton loading={list.loading} onClick={view} />
        {isOrder && can.create && list.data && (
          <Button className="mb-px ml-auto" disabled={open.length === 0} onClick={() => setPicked(allPicked ? new Set() : new Set(open.map((o) => o.id)))}>
            {allPicked ? "Untick all" : `Tick all (${open.length})`}
          </Button>
        )}
        {isOrder && can.create && (
          <Button className={cn("mb-px", !list.data && "ml-auto")} variant="primary" disabled={pickedOrders.length === 0} onClick={() => setClearing(true)} title={pickedOrders.length ? undefined : "Tick the orders to deliver"}>
            <Truck /> Clear Order{pickedOrders.length ? ` (${pickedOrders.length})` : ""}
          </Button>
        )}
      </FilterBar>
      {!ready ? (
        <EmptyState title="Pick the area">Choose Delivery Type, National, Division, Territory and Delivered By, then View.</EmptyState>
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : isOrder ? (
        <ListCard
          title={`Orders · ${open.length} to deliver`}
          rows={orders}
          query={query}
          onQuery={setQuery}
          exportPage="delivery"
          canExport={can.export}
          exportFile={{
            title: `Delivery ${a.from} to ${a.to}`,
            headers: ["SL", "Order", "Outlet Code", "Outlet", "Sales Force", "Mobile", "Date", "Ordered", "Delivered", "Amount", "Status", "Deliveries"],
            row: (o, i) => [i + 1, o.number, o.outletCode, o.outletName, srText(o) || null, o.outletPhone, o.orderDate, o.orderedQty, o.deliveredQty, o.total, DELIVERY_ORDER_LABELS[o.status as keyof typeof DELIVERY_ORDER_LABELS] ?? o.status, o.deliveries.join(", ")],
          }}
        >
          <DataTable
            sheet
            rows={orders}
            columns={orderColumns}
            getRowId={(o) => o.id}
            getRowLabel={(o) => o.number}
            emptyState={<EmptyState title="No orders">No retail order of this market and distributor in these dates.</EmptyState>}
            footer={(r) => ({ ordered: qty(r.reduce((t, o) => t + o.orderedQty, 0)), delivered: qty(r.reduce((t, o) => t + o.deliveredQty, 0)), total: money(r.reduce((t, o) => t + o.total, 0)) })}
          />
        </ListCard>
      ) : (
        <ListCard
          title="Direct deliveries"
          rows={deliveries}
          query={query}
          onQuery={setQuery}
          exportPage="delivery"
          canExport={can.export}
          exportFile={{
            title: `Direct Delivery ${a.from} to ${a.to}`,
            headers: ["SL", "Delivery", "Outlet Code", "Outlet", "Sales Force", "Mobile", "Date", "Delivered By", "Amount", "Status"],
            row: (d, i) => [i + 1, d.number, d.outletCode, d.outletName, srText(d) || null, d.outletPhone, d.deliveryDate, d.distributor, d.total, "Delivered"],
          }}
        >
          <DataTable
            sheet
            rows={deliveries}
            columns={directColumns}
            getRowId={(d) => d.id}
            getRowLabel={(d) => d.number}
            emptyState={<EmptyState title="No direct deliveries">Nothing was delivered without an order here in these dates.</EmptyState>}
            footer={(r) => ({ total: money(r.reduce((t, d) => t + d.total, 0)) })}
          />
        </ListCard>
      )}
      {clearing && (
        <ClearOrdersDialog
          orders={pickedOrders}
          onClose={() => setClearing(false)}
          onDone={(deliveredIds) => {
            setPicked((p) => new Set([...p].filter((id) => !deliveredIds.includes(id))));
            list.reload();
          }}
        />
      )}
      {viewingOrder && <OrderDetail order={viewingOrder} onClose={() => setViewingOrder(null)} />}
      {delivering && <DeliverDialog order={delivering} onClose={() => setDelivering(null)} onDone={list.reload} />}
      {viewing && <DeliveryDetail delivery={viewing} onClose={() => setViewing(null)} />}
    </RtmPage>
  );
}

/** "Clear Order": delivers what is open on each ticked order; reports any that could not be delivered. */
function ClearOrdersDialog({ orders, onClose, onDone }: { orders: Order[]; onClose: () => void; onDone: (deliveredIds: string[]) => void }) {
  const toast = useToast();
  const latest = orders.reduce((d, o) => (o.orderDate > d ? o.orderDate : d), "");
  const [date, setDate] = useState(today() < latest ? latest : today());
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<{ number: string; message: string }[]>([]);
  const amount = orders.reduce((t, o) => t + (o.orderedQty ? (o.total * (o.orderedQty - o.deliveredQty)) / o.orderedQty : 0), 0);
  const submit = async () => {
    setSaving(true);
    try {
      const r = await rtmApi.post<{ delivered: { orderId: string; number: string }[]; failed: { orderId: string; number: string; message: string }[] }>("delivery/clear", { orderIds: orders.map((o) => o.id), deliveryDate: date });
      if (r.delivered.length) toast.success(`${r.delivered.length} order${r.delivered.length === 1 ? "" : "s"} delivered. Stock left the distributor.`);
      onDone(r.delivered.map((d) => d.orderId));
      if (r.failed.length) setFailed(r.failed);
      else onClose();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      open
      size="lg"
      title="Clear Order"
      description={`Deliver everything still open on ${orders.length} order${orders.length === 1 ? "" : "s"}.`}
      onClose={onClose}
      onSubmit={failed.length ? undefined : submit}
      footer={
        failed.length ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={saving}>Cancel</Button>
            <Button type="submit" variant="primary" loading={saving}>
              {!saving && <Truck />} Deliver {orders.length}
            </Button>
          </>
        )
      }
    >
      {failed.length ? (
        <div className="flex flex-col gap-2 text-[13px]">
          <p className="font-semibold text-danger">{failed.length} order{failed.length === 1 ? " was" : "s were"} not delivered:</p>
          <ul className="flex flex-col gap-1.5">
            {failed.map((x) => (
              <li key={x.number} className="rounded border border-line px-3 py-2">
                <span className="font-mono text-xs font-semibold">{x.number}</span> <span className="text-ink-muted">{x.message}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <TextField label="Delivery date" type="date" required value={date} min={latest} onChange={(e) => setDate(e.target.value)} className="max-w-48" />
          <div className="max-h-64 overflow-y-auto rounded border border-line">
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 bg-canvas text-xs text-ink-muted">
                <tr>
                  <th className="px-2.5 py-2 text-left font-semibold">Order</th>
                  <th className="px-2.5 py-2 text-left font-semibold">Outlet</th>
                  <th className="px-2.5 py-2 text-right font-semibold">Open qty</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} className="border-t border-line">
                    <td className="px-2.5 py-1.5 font-mono text-xs font-semibold">{o.number}</td>
                    <td className="px-2.5 py-1.5">{o.outletName}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{qty(o.orderedQty - o.deliveredQty)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-ink-muted">About {money(amount)} goes on the outlets&apos; dues. Stock leaves the distributor; an order short of stock is skipped and shown here.</p>
        </div>
      )}
    </Dialog>
  );
}

function DeliveryDetail({ delivery: d, onClose }: { delivery: Delivery; onClose: () => void }) {
  return (
    <Dialog open size="xl" title={`Delivery ${d.number}`} description={`${d.outletCode} · ${d.outletName}`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div className="flex flex-col gap-4">
        <DetailHead
          items={[
            ["Date", d.deliveryDate],
            ["Status", <StatusBadge key="s" status={d.status} labels={DELIVERY_LABELS} />],
            ["Type", d.isDirect ? "Direct delivery" : `Against order ${d.order ?? ""}`],
            ["Sales force", srText(d)],
            ["Mobile", d.outletPhone],
            ["Delivery by", d.distributor],
            ["Remarks", d.remarks],
          ]}
        />
        <LinesTable lines={d.lines} />
        <Totals subtotal={d.subtotal} discount={d.discount} total={d.total} />
      </div>
    </Dialog>
  );
}

function DeliverDialog({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState(today());
  const [qtys, setQtys] = useState<Record<string, string>>(Object.fromEntries(order.lines.map((l) => [l.lineId, String(l.openQty)])));
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    setSaving(true);
    try {
      await rtmApi.post("delivery", { orderId: order.id, deliveryDate: date, lines: order.lines.map((l) => ({ lineId: l.lineId, qty: Number(qtys[l.lineId]) || 0 })) });
      toast.success(`${order.number} delivered. Stock left the distributor.`);
      onDone();
      onClose();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      open
      size="lg"
      title={`Deliver ${order.number}`}
      description={`${order.outlet} · ${order.distributor}`}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving}>Deliver</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <TextField label="Delivery date" type="date" value={date} min={order.orderDate} onChange={(e) => setDate(e.target.value)} className="max-w-48" />
        <table className="w-full text-sm">
          <thead className="text-xs text-ink-muted">
            <tr>
              <th className="py-1 text-left font-semibold">Item</th>
              <th className="py-1 text-right font-semibold">Ordered</th>
              <th className="py-1 text-right font-semibold">Open</th>
              <th className="w-32 py-1 text-right font-semibold">Deliver</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((l) => (
              <tr key={l.lineId} className="border-t border-line">
                <td className="py-1.5">{l.itemName}</td>
                <td className="py-1.5 text-right tabular-nums">{qty(l.qty)}</td>
                <td className="py-1.5 text-right tabular-nums">{qty(l.openQty)}</td>
                <td className="py-1.5">
                  <input aria-label={`Deliver ${l.itemName}`} type="number" min={0} max={l.openQty} step="any" value={qtys[l.lineId]} onChange={(e) => setQtys({ ...qtys, [l.lineId]: e.target.value })} className={cn(CONTROL, "h-8 text-right")} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Dialog>
  );
}

// ── Direct delivery ──────────────────────────────────────────────────────────

export function DirectDeliveryView() {
  const params = useSearchParams();
  const router = useRouter();
  const territory = useTerritory();
  const toast = useToast();
  const can = useFeaturePermissions(rtmPaths.directDelivery);
  const KEYS = ["aboveId", "basePointId", "routeId", "marketId", "srId", "distributorId", "date"] as const;
  const f = useViewFilters({ ...EMPTY_TERRITORY, distributorId: "", date: today(), ...Object.fromEntries(KEYS.map((k) => [k, params.get(k) ?? ""]).filter(([, v]) => v)) });
  const a = f.applied;
  const ready = Boolean(areaReady(territory.data, a) && a.distributorId);
  const list = useResource(`rtm-direct-sheet-${f.key}`, () => (ready ? rtmApi.get<DirectRow[]>("direct-delivery/sheet", a) : Promise.resolve([] as DirectRow[])));
  const area = { basePointId: f.draft.basePointId, routeId: f.draft.routeId, marketId: f.draft.marketId, aboveId: f.draft.aboveId ?? "" };
  const areaPicked = areaReady(territory.data, f.draft);
  const distributors = useResource(`rtm-direct-distributors-${JSON.stringify(area)}`, () =>
    areaPicked ? rtmApi.get<{ id: string; code: string; name: string }[]>("direct-delivery/distributors", area) : Promise.resolve([]),
  );
  const distributorList = distributors.data ?? [];
  const distributorId = distributorList.some((d) => d.id === f.draft.distributorId) ? f.draft.distributorId : distributorList.length === 1 ? distributorList[0].id : "";
  if (distributorId !== f.draft.distributorId && !distributors.loading && distributors.data) f.set({ distributorId });

  const [query, setQuery] = useState("");
  const [viewing, setViewing] = useState<DirectRow | null>(null);
  const rows = searchOutlets(list.data, query);
  const query$ = (v: Record<(typeof KEYS)[number], string>) => new URLSearchParams(KEYS.filter((k) => v[k]).map((k) => [k, v[k]])).toString();
  const view = () => {
    if (!areaReady(territory.data, f.draft)) return toast.error("Pick the national, division and territory.");
    if (!f.draft.distributorId) return toast.error(distributorList.length ? "Pick Delivered By." : "No distributor serves outlets in this market.");
    router.replace(`${rtmPaths.directDelivery}?${query$(f.draft)}`, { scroll: false });
    f.view(list.reload);
  };
  const createHref = (r: DirectRow) =>
    `${rtmPaths.directDelivery}/new?${new URLSearchParams({ outletId: r.outletId, date: r.date, ...(a.srId || r.srId ? { srId: a.srId || r.srId! } : {}), back: query$(a) })}`;
  const columns: Column<DirectRow>[] = [
    slColumn(),
    outletColumn("Outlet"),
    { id: "sr", header: "Sales Force", cell: (r) => srText(r) || "—", sortValue: (r) => r.sr ?? "" },
    mobileColumn(),
    { id: "date", header: "Date", cell: (r) => r.date, className: "whitespace-nowrap" },
    { id: "delivery", header: "Delivery", cell: (r) => (r.deliveries.length ? <span className="font-mono text-xs font-semibold">{r.deliveries.map((d) => d.number).join(", ")}</span> : "—") },
    { id: "qty", header: "Item Qty", cell: (r) => qty(r.qty), sortValue: (r) => r.qty, className: "text-right tabular-nums" },
    { id: "total", header: "Amount", cell: (r) => money(r.total), sortValue: (r) => r.total, className: "text-right tabular-nums" },
    { id: "status", header: "Status", cell: (r) => <Badge variant={r.status === "DELIVERED" ? "success" : "warning"}>{r.status === "DELIVERED" ? "Delivered" : "Pending"}</Badge>, sortValue: (r) => r.status },
    actionColumn(
      (r) => (
        <>
          {can.create && (
            <Link href={createHref(r)} aria-label={`Deliver to ${r.outletName}`} title="Create Direct Delivery" className={buttonClasses("ghost", "icon")}>
              <Plus />
            </Link>
          )}
          {r.deliveries.length > 0 && <RowAction label={`Deliveries to ${r.outletName}`} icon={<Eye />} onClick={() => setViewing(r)} />}
        </>
      ),
      "Actions",
    ),
  ];
  return (
    <RtmPage page={directDelivery}>
      <FilterBar loading={!territory.data}>
        <TerritoryFields required value={f.draft} onChange={f.set} territory={territory.data} />
        <SelectField
          label="Delivered By"
          required
          className="w-56"
          value={f.draft.distributorId}
          disabled={!areaPicked || distributors.loading}
          onChange={(e) => f.set({ distributorId: e.target.value })}
          options={options(distributorList, (d) => `${d.code} · ${d.name}`, (d) => d.id, !areaPicked ? "Pick the territory first" : distributors.loading ? "Loading…" : distributorList.length ? "Select distributor" : "No distributor here")}
        />
        <TextField label="Date" required type="date" className="w-40" value={f.draft.date} onChange={(e) => f.set({ date: e.target.value })} />
        <ViewButton loading={list.loading} onClick={view} />
      </FilterBar>
      {!ready ? (
        <EmptyState title="Pick the area">Choose National, Division, Territory and Delivered By, then View the outlets to deliver to without an order.</EmptyState>
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <ListCard
          title={`Outlets · ${(list.data ?? []).filter((r) => r.status === "DELIVERED").length} delivered`}
          rows={rows}
          query={query}
          onQuery={setQuery}
          exportPage="direct-delivery"
          canExport={can.export}
          exportFile={{
            title: `Direct Delivery ${a.date}`,
            headers: ["SL", "Outlet Code", "Outlet", "Sales Force", "Mobile", "Date", "Delivery", "Item Qty", "Amount", "Status"],
            row: (r, i) => [i + 1, r.outletCode, r.outletName, srText(r) || null, r.outletPhone, r.date, r.deliveries.map((d) => d.number).join(", ") || null, r.qty, r.total, r.status === "DELIVERED" ? "Delivered" : "Pending"],
          }}
        >
          <DataTable
            sheet
            rows={rows}
            columns={columns}
            getRowId={(r) => r.outletId}
            getRowLabel={(r) => r.outletName}
            emptyState={<EmptyState title="No outlets">No approved outlet of this distributor has this market as its area in Outlet Setup.</EmptyState>}
            footer={(r) => ({ qty: qty(r.reduce((t, x) => t + x.qty, 0)), total: money(r.reduce((t, x) => t + x.total, 0)) })}
          />
        </ListCard>
      )}
      {viewing && (
        <Dialog open size="xl" title={`Direct deliveries · ${viewing.outletName}`} description={`${viewing.outletCode} · ${viewing.date}`} onClose={() => setViewing(null)} footer={<Button onClick={() => setViewing(null)}>Close</Button>}>
          <div className="flex flex-col gap-4">
            {viewing.deliveries.map((d) => (
              <div key={d.id} className="flex flex-col gap-2 rounded border border-line p-3">
                <div className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="font-mono text-xs font-semibold">{d.number}</span>
                  <span className="text-ink-muted">{srText(d) || "No sales force"}</span>
                  {d.remarks && <span className="text-ink-muted">· {d.remarks}</span>}
                </div>
                <LinesTable lines={d.lines} />
                <Totals subtotal={d.subtotal} discount={d.discount} total={d.total} />
              </div>
            ))}
          </div>
        </Dialog>
      )}
    </RtmPage>
  );
}

/** An outlet on the Direct Delivery list with that day's direct deliveries. */
interface DirectRow extends OutletRef {
  outletId: string;
  date: string;
  srId: string | null;
  sr: string | null;
  srCode: string | null;
  status: "PENDING" | "DELIVERED";
  deliveries: Delivery[];
  qty: number;
  total: number;
}

// ── Collection ───────────────────────────────────────────────────────────────

/** One outlet on one day (GET /api/rtm/collection/summary). */
interface CollectionDay extends OutletRef {
  outletId: string;
  distributor: string;
  date: string;
  srId: string | null;
  sr: string | null;
  srCode: string | null;
  delivered: number;
  collected: number;
  rest: number;
  /** Everything the outlet owes now (the most that can be collected). */
  due: number;
  /** Collections taken that day. */
  collections: number;
}

interface CollectionRow {
  id: string;
  number: string;
  collectionDate: string;
  sr: string | null;
  amount: number;
  method: string;
  reference: string | null;
  remarks: string | null;
  status: string;
}

const METHODS = [
  { value: "CASH", label: "Cash" },
  { value: "BANK", label: "Bank" },
  { value: "MFS", label: "Mobile money (bKash / Nagad)" },
  { value: "CHEQUE", label: "Cheque" },
];
const methodLabel = (m: string) => METHODS.find((x) => x.value === m)?.label ?? m;

/**
 * Retail Collection as on Managerium: Base Point › Route › Market, Sales Force,
 * Outlet and a date list the market's outlets that had a delivery or collection
 * that day or still owe money; Collect takes money against what they owe.
 */
export function CollectionView() {
  const lookups = useLookups();
  const territory = useTerritory();
  const toast = useToast();
  const can = useFeaturePermissions(rtmPaths.collection);
  const f = useViewFilters({ ...EMPTY_TERRITORY, outletId: "", date: today() });
  const a = f.applied;
  const ready = areaReady(territory.data, a);
  const list = useResource(`rtm-collection-day-${f.key}`, () => (ready ? rtmApi.get<CollectionDay[]>("collection/summary", a) : Promise.resolve([] as CollectionDay[])));
  const area = { basePointId: f.draft.basePointId, routeId: f.draft.routeId, marketId: f.draft.marketId, aboveId: f.draft.aboveId ?? "" };
  const areaPicked = areaReady(territory.data, f.draft);
  const outlets = useResource(`rtm-collection-outlets-${JSON.stringify(area)}`, () =>
    areaPicked ? rtmApi.get<{ id: string; code: string; name: string }[]>("collection/outlets", area) : Promise.resolve([]),
  );
  const [query, setQuery] = useState("");
  const [collecting, setCollecting] = useState<CollectionDay | null>(null);
  const [viewing, setViewing] = useState<CollectionDay | null>(null);
  const rows = searchOutlets(list.data, query);

  const view = () => {
    if (!areaReady(territory.data, f.draft)) return toast.error("Pick the national, division and territory.");
    f.view(list.reload);
  };
  const setArea = (v: TerritoryValue) => {
    // The outlet belongs to the area: a new area clears it.
    const sameArea = v.basePointId === f.draft.basePointId && v.routeId === f.draft.routeId && v.marketId === f.draft.marketId && (v.aboveId ?? "") === (f.draft.aboveId ?? "");
    f.set({ ...v, outletId: sameArea ? f.draft.outletId : "" });
  };
  const collectFields: FieldDef[] = [
    { name: "amount", label: "Amount", type: "number", required: true, hint: collecting ? `Rest today ${money(collecting.rest)} · owes ${money(collecting.due)} in all` : undefined },
    { name: "method", label: "Method", type: "select", options: METHODS },
    { name: "reference", label: "Reference (money receipt, transaction or cheque no.)", hint: "Needed for bank, mobile money and cheque." },
    { name: "srId", label: "Collected by (sales force)", type: "select", options: srOptions(lookups.data) },
    { name: "remarks", label: "Remarks", type: "textarea", wide: true },
  ];
  const columns: Column<CollectionDay>[] = [
    slColumn(),
    outletColumn("Outlet Name"),
    { id: "sr", header: "Sales Force", cell: (c) => srText(c) || "—", sortValue: (c) => c.sr ?? "" },
    mobileColumn(),
    { id: "date", header: "Date", cell: (c) => c.date, className: "whitespace-nowrap" },
    { id: "delivered", header: "Delivered Amount", cell: (c) => money(c.delivered), sortValue: (c) => c.delivered, className: "text-right tabular-nums" },
    { id: "collected", header: "Collection Amount", cell: (c) => money(c.collected), sortValue: (c) => c.collected, className: "text-right tabular-nums" },
    { id: "rest", header: "Rest Amount", cell: (c) => <span className={cn(c.rest > 0 && "font-semibold text-warning")}>{money(c.rest)}</span>, sortValue: (c) => c.rest, className: "text-right tabular-nums" },
    { id: "due", header: "Total Due", cell: (c) => <span className={cn(c.due > 0 && "font-semibold text-ink")}>{money(c.due)}</span>, sortValue: (c) => c.due, className: "text-right tabular-nums" },
    actionColumn(
      (c) => (
        <>
          {can.create && (
            <Button size="sm" variant={c.due > 0 ? "accent-soft" : "ghost"} disabled={c.due <= 0} title={c.due <= 0 ? "Nothing is due" : `Collect from ${c.outletName}`} onClick={() => setCollecting(c)}>
              <Wallet /> Collect
            </Button>
          )}
          {c.collections > 0 && <RowAction label={`Collections of ${c.outletName} on ${c.date}`} icon={<Eye />} onClick={() => setViewing(c)} />}
        </>
      ),
      "Action",
    ),
  ];
  const sum = (r: readonly CollectionDay[], k: "delivered" | "collected" | "rest" | "due") => money(r.reduce((t, c) => t + c[k], 0));
  return (
    <RtmPage page={collection}>
      <FilterBar loading={!territory.data}>
        <TerritoryFields required value={f.draft} onChange={setArea} territory={territory.data} />
        <SelectField
          label="Outlet"
          className="w-64"
          value={f.draft.outletId}
          disabled={!areaPicked}
          onChange={(e) => f.set({ outletId: e.target.value })}
          options={options(outlets.data, (o) => `${o.code} · ${o.name}`, (o) => o.id, areaPicked ? "All outlets" : "Pick the territory first")}
        />
        <TextField label="Date" required type="date" className="w-40" value={f.draft.date} onChange={(e) => f.set({ date: e.target.value })} />
        <ViewButton loading={list.loading} onClick={view} />
      </FilterBar>
      {!ready ? (
        <EmptyState title="Pick the area">Choose National, Division and Territory, then View to see what each outlet got delivered, paid and still owes.</EmptyState>
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <ListCard
          title="Retail Collection"
          rows={rows}
          query={query}
          onQuery={setQuery}
          placeholder="Search by outlet name…"
          exportPage="collection"
          canExport={can.export}
          exportFile={{
            title: `Retail Collection ${a.date}`,
            headers: ["SL", "Outlet Code", "Outlet Name", "Sales Force", "Mobile", "Date", "Delivered Amount", "Collection Amount", "Rest Amount", "Total Due"],
            row: (c, i) => [i + 1, c.outletCode, c.outletName, srText(c) || null, c.outletPhone, c.date, c.delivered, c.collected, c.rest, c.due],
          }}
        >
          <DataTable
            sheet
            rows={rows}
            columns={columns}
            getRowId={(c) => c.outletId}
            getRowLabel={(c) => c.outletName}
            emptyState={<EmptyState title="Nothing to collect">No outlet here had a delivery or collection on {a.date}, and none owes money.</EmptyState>}
            footer={(r) => ({ delivered: sum(r, "delivered"), collected: sum(r, "collected"), rest: sum(r, "rest"), due: sum(r, "due") })}
          />
        </ListCard>
      )}
      <FormDialog
        open={collecting !== null}
        title={collecting ? `Collect from ${collecting.outletName} · ${collecting.date}` : ""}
        fields={collectFields}
        initial={collecting ? { amount: String(collecting.rest > 0 ? collecting.rest : collecting.due), method: "CASH", srId: collecting.srId ?? "" } : undefined}
        submitLabel="Collect"
        onClose={() => setCollecting(null)}
        onSubmit={async (body) => {
          const r = await rtmApi.post<{ number: string }>("collection", { ...body, outletId: collecting!.outletId, collectionDate: collecting!.date });
          toast.success(`${r.number} saved.`);
          list.reload();
        }}
      />
      {viewing && <DayCollections day={viewing} canCancel={can.edit} onClose={() => setViewing(null)} onChange={list.reload} />}
    </RtmPage>
  );
}

/** The collections an outlet paid on one day, with Cancel for one taken by mistake. */
function DayCollections({ day, canCancel, onClose, onChange }: { day: CollectionDay; canCancel: boolean; onClose: () => void; onChange: () => void }) {
  const rows = useResource(`rtm-collections-${day.outletId}-${day.date}`, () => rtmApi.get<CollectionRow[]>("collection", { outletId: day.outletId, from: day.date, to: day.date }));
  const { busy, run } = useAction(() => {
    rows.reload();
    onChange();
  });
  return (
    <Dialog open size="lg" title={`Collections · ${day.outletName}`} description={`${day.outletCode} · ${day.date}`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      {rows.error ? (
        <ErrorState message={rows.error.message} onRetry={rows.reload} />
      ) : !rows.data ? (
        <LoadingState />
      ) : (
        <div className="overflow-x-auto rounded border border-line">
          <table className="w-full text-[13px]">
            <thead className="bg-canvas text-xs text-ink-muted">
              <tr>
                <th className="px-2.5 py-2 text-left font-semibold">Receipt</th>
                <th className="px-2.5 py-2 text-left font-semibold">Method</th>
                <th className="px-2.5 py-2 text-left font-semibold">Reference</th>
                <th className="px-2.5 py-2 text-left font-semibold">Sales force</th>
                <th className="px-2.5 py-2 text-right font-semibold">Amount</th>
                <th className="px-2.5 py-2 text-left font-semibold">Status</th>
                <th className="w-12 px-2.5 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.data.map((c) => (
                <tr key={c.id} className={cn("border-t border-line", c.status === "CANCELLED" && "text-ink-faint line-through")}>
                  <td className="px-2.5 py-1.5 font-mono text-xs font-semibold">{c.number}</td>
                  <td className="px-2.5 py-1.5">{methodLabel(c.method)}</td>
                  <td className="px-2.5 py-1.5">{c.reference ?? "—"}</td>
                  <td className="px-2.5 py-1.5">{c.sr ?? "—"}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{money(c.amount)}</td>
                  <td className="px-2.5 py-1.5 no-underline">
                    <StatusBadge status={c.status} labels={{ COMPLETED: "Collected" }} />
                  </td>
                  <td className="px-2.5 py-1">
                    {canCancel && c.status !== "CANCELLED" && (
                      <RowAction label={`Cancel ${c.number}`} tone="danger" icon={<X />} loading={busy === c.id} onClick={() => run(c.id, () => rtmApi.post(`collection/${c.id}/cancel`), `${c.number} cancelled; the outlet owes it again.`)} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}

// ── Sales return ─────────────────────────────────────────────────────────────

interface ReturnRow extends OutletRef {
  id: string;
  number: string;
  returnDate: string;
  outlet: string;
  distributor: string;
  delivery: string | null;
  deliveryType: "ORDER" | "DIRECT" | null;
  srId: string | null;
  sr: string | null;
  srCode: string | null;
  reason: string | null;
  total: number;
  status: string;
  decidedBy?: string | null;
  decisionNote?: string | null;
  lines: DocLine[];
  updatedAt: string;
}

/** A delivery on the Sales Return list, with what can still come back per item. */
interface ReturnableDelivery extends Delivery {
  returnLines: { itemId: string; itemCode: string; itemName: string; uom: string; delivered: number; returned: number; open: number; rate: number }[];
  returnedValue: number;
  returnStatus: "NONE" | "PARTLY" | "FULL";
}

const RETURN_LABELS = { COMPLETED: "Returned", PENDING: "Waiting for approval" };
const RETURN_STATUS: Record<ReturnableDelivery["returnStatus"], { label: string; variant: "neutral" | "warning" | "success" }> = {
  NONE: { label: "Delivered", variant: "neutral" },
  PARTLY: { label: "Partly returned", variant: "warning" },
  FULL: { label: "Fully returned", variant: "success" },
};

/**
 * Sales Return as on Managerium: Delivery Type, Base Point › Route › Market,
 * Sales Force, Delivered By and the delivery date list that day's deliveries;
 * Return takes goods back against one of them.
 */
export function SalesReturnView() {
  const territory = useTerritory();
  const toast = useToast();
  const can = useFeaturePermissions(rtmPaths.salesReturn);
  const f = useViewFilters({ deliveryType: "ORDER", ...EMPTY_TERRITORY, distributorId: "", date: today() });
  const a = f.applied;
  const ready = Boolean(areaReady(territory.data, a) && a.distributorId);
  const list = useResource(`rtm-return-sheet-${f.key}`, () => (ready ? rtmApi.get<ReturnableDelivery[]>("sales-return/sheet", a) : Promise.resolve([] as ReturnableDelivery[])));
  const area = { basePointId: f.draft.basePointId, routeId: f.draft.routeId, marketId: f.draft.marketId, aboveId: f.draft.aboveId ?? "" };
  const areaPicked = areaReady(territory.data, f.draft);
  const distributors = useResource(`rtm-return-distributors-${JSON.stringify(area)}`, () =>
    areaPicked ? rtmApi.get<{ id: string; code: string; name: string }[]>("sales-return/distributors", area) : Promise.resolve([]),
  );
  const distributorList = distributors.data ?? [];
  const distributorId = distributorList.some((d) => d.id === f.draft.distributorId) ? f.draft.distributorId : distributorList.length === 1 ? distributorList[0].id : "";
  if (distributorId !== f.draft.distributorId && !distributors.loading) f.set({ distributorId });

  const [query, setQuery] = useState("");
  const [returning, setReturning] = useState<ReturnableDelivery | null>(null);
  const [viewing, setViewing] = useState<ReturnableDelivery | null>(null);
  const rows = searchOutlets(list.data, query);
  const view = () => {
    if (!areaReady(territory.data, f.draft)) return toast.error("Pick the national, division and territory.");
    if (!f.draft.distributorId) return toast.error(distributorList.length ? "Pick Delivered By." : "No distributor serves outlets in this market.");
    f.view(list.reload);
  };
  const columns: Column<ReturnableDelivery>[] = [
    slColumn(),
    outletColumn("Outlet"),
    { id: "sr", header: "Sales Force", cell: (d) => srText(d) || "—", sortValue: (d) => d.sr ?? "" },
    mobileColumn(),
    { id: "date", header: "Date", cell: (d) => d.deliveryDate, className: "whitespace-nowrap" },
    { id: "delivery", header: "Delivery", cell: (d) => <span className="font-mono text-xs font-semibold">{d.number}</span>, sortValue: (d) => d.number },
    { id: "total", header: "Delivered", cell: (d) => money(d.total), sortValue: (d) => d.total, className: "text-right tabular-nums" },
    { id: "returned", header: "Returned", cell: (d) => money(d.returnedValue), sortValue: (d) => d.returnedValue, className: "text-right tabular-nums" },
    { id: "status", header: "Status", cell: (d) => <Badge variant={RETURN_STATUS[d.returnStatus].variant}>{RETURN_STATUS[d.returnStatus].label}</Badge>, sortValue: (d) => d.returnStatus },
    actionColumn((d) => (
      <>
        {can.create && d.returnStatus !== "FULL" && <RowAction label={`Return goods of ${d.number}`} icon={<Undo2 />} onClick={() => setReturning(d)} />}
        {d.returnStatus !== "NONE" && <RowAction label={`Returns of ${d.number}`} icon={<Eye />} onClick={() => setViewing(d)} />}
      </>
    )),
  ];
  return (
    <RtmPage page={salesReturn}>
      <FilterBar loading={!territory.data}>
        <SelectField label="Delivery Type" required className="w-40" value={f.draft.deliveryType} onChange={(e) => f.set({ deliveryType: e.target.value })} options={DELIVERY_TYPES.filter((t) => t.value)} />
        <TerritoryFields required value={f.draft} onChange={f.set} territory={territory.data} />
        <SelectField
          label="Delivered By"
          required
          className="w-56"
          value={f.draft.distributorId}
          disabled={!areaPicked || distributors.loading}
          onChange={(e) => f.set({ distributorId: e.target.value })}
          options={options(distributorList, (d) => `${d.code} · ${d.name}`, (d) => d.id, !areaPicked ? "Pick the territory first" : distributors.loading ? "Loading…" : distributorList.length ? "Select distributor" : "No distributor here")}
        />
        <TextField label="Delivery date" required type="date" className="w-40" value={f.draft.date} onChange={(e) => f.set({ date: e.target.value })} />
        <ViewButton loading={list.loading} onClick={view} />
      </FilterBar>
      {!ready ? (
        <EmptyState title="Pick the area">Choose Delivery Type, National, Division, Territory and Delivered By, then View that day&apos;s deliveries to take goods back.</EmptyState>
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <ListCard
          title="Deliveries"
          rows={rows}
          query={query}
          onQuery={setQuery}
          exportPage="sales-return"
          canExport={can.export}
          exportFile={{
            title: `Sales Return ${a.date}`,
            headers: ["SL", "Delivery", "Outlet Code", "Outlet", "Sales Force", "Mobile", "Date", "Delivered", "Returned", "Status"],
            row: (d, i) => [i + 1, d.number, d.outletCode, d.outletName, srText(d) || null, d.outletPhone, d.deliveryDate, d.total, d.returnedValue, RETURN_STATUS[d.returnStatus].label],
          }}
        >
          <DataTable
            sheet
            rows={rows}
            columns={columns}
            getRowId={(d) => d.id}
            getRowLabel={(d) => d.number}
            emptyState={<EmptyState title="No deliveries">Nothing was delivered here by this distributor on {a.date}.</EmptyState>}
            footer={(r) => ({ total: money(r.reduce((t, d) => t + d.total, 0)), returned: money(r.reduce((t, d) => t + d.returnedValue, 0)) })}
          />
        </ListCard>
      )}
      {returning && <ReturnDialog delivery={returning} onClose={() => setReturning(null)} onDone={list.reload} />}
      {viewing && <DeliveryReturns delivery={viewing} canCancel={can.edit} onClose={() => setViewing(null)} onChange={list.reload} />}
    </RtmPage>
  );
}

/** Goods back against one delivery: at most what is still open per item, credited at the price paid. */
function ReturnDialog({ delivery: d, onClose, onDone }: { delivery: ReturnableDelivery; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState(today() < d.deliveryDate ? d.deliveryDate : today());
  /** Configuration › Return Reason Setup; none set up yet means the reason is typed. */
  const reasons = useResource(`rtm-return-reasons:${d.id}`, () => rtmApi.get<{ reasons: string[] }>("sales-return/reasons", { deliveryId: d.id }));
  const options = reasons.data?.reasons ?? [];
  const [reason, setReason] = useState("");
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const qtyOf = (id: string) => Math.max(0, Number(qtys[id]) || 0);
  const value = d.returnLines.reduce((t, l) => t + qtyOf(l.itemId) * l.rate, 0);
  const submit = async () => {
    const lines = d.returnLines.filter((l) => qtyOf(l.itemId) > 0).map((l) => ({ itemId: l.itemId, qty: qtyOf(l.itemId) }));
    if (options.length && !options.includes(reason)) return toast.error("Pick a return reason.");
    if (!lines.length) return toast.error("Enter a quantity to return.");
    setSaving(true);
    try {
      const r = await rtmApi.post<{ number: string; pending?: boolean }>("sales-return", { deliveryId: d.id, returnDate: date, reason, lines });
      toast.success(r.pending ? `${r.number} saved. It waits for approval before stock goes back to the distributor.` : `${r.number} saved. Stock is back with the distributor.`);
      onDone();
      onClose();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      open
      size="lg"
      title={`Return goods of ${d.number}`}
      description={`${d.outletCode} · ${d.outletName} · delivered ${d.deliveryDate}`}
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving}>
            {!saving && <Undo2 />} Return
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-3">
          <TextField label="Return date" required type="date" value={date} min={d.deliveryDate} onChange={(e) => setDate(e.target.value)} className="w-44" />
          {!reasons.data && !reasons.error ? (
            <TextField label="Reason" className="w-56" disabled placeholder="Loading reasons…" value="" onChange={() => undefined} />
          ) : options.length ? (
            <SelectField
              label="Reason"
              required
              className="w-56"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              options={[{ value: "", label: "Select reason" }, ...options.map((r) => ({ value: r, label: r }))]}
            />
          ) : (
            <TextField
              label="Reason"
              className="w-56"
              maxLength={300}
              placeholder="Why the goods came back"
              hint="Set up the list in Configuration › Return Reason Setup."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </div>
        <div className="overflow-x-auto rounded border border-line">
          <table className="w-full text-[13px]">
            <thead className="bg-canvas text-xs text-ink-muted">
              <tr>
                <th className="px-2.5 py-2 text-left font-semibold">Item</th>
                <th className="px-2.5 py-2 text-right font-semibold">Delivered</th>
                <th className="px-2.5 py-2 text-right font-semibold">Returned</th>
                <th className="px-2.5 py-2 text-right font-semibold">Rate</th>
                <th className="w-32 px-2.5 py-2 text-right font-semibold">Return qty</th>
              </tr>
            </thead>
            <tbody>
              {d.returnLines.map((l) => (
                <tr key={l.itemId} className="border-t border-line">
                  <td className="px-2.5 py-1.5">
                    {l.itemName} <span className="font-mono text-[12px] text-ink-faint">{l.itemCode}</span>
                  </td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{qty(l.delivered)} {l.uom}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{qty(l.returned)}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{money(l.rate)}</td>
                  <td className="px-2.5 py-1">
                    <input
                      aria-label={`Return quantity of ${l.itemName}`}
                      type="number"
                      min={0}
                      max={l.open}
                      step="any"
                      placeholder={l.open > 0 ? `max ${qty(l.open)}` : "0"}
                      disabled={l.open <= 0}
                      value={qtys[l.itemId] ?? ""}
                      onChange={(e) => setQtys({ ...qtys, [l.itemId]: e.target.value })}
                      className={cn(CONTROL, "h-8 text-right tabular-nums")}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-right text-[13px]">
          Credit to the outlet <span className="font-semibold tabular-nums">{money(value)}</span>
        </p>
        <p className="text-xs text-ink-muted">Rates are what the outlet paid on this delivery, after its offer discount.</p>
      </div>
    </Dialog>
  );
}

/** The returns made against one delivery, with Cancel for one made by mistake. */
function DeliveryReturns({ delivery: d, canCancel, onClose, onChange }: { delivery: ReturnableDelivery; canCancel: boolean; onClose: () => void; onChange: () => void }) {
  const rows = useResource(`rtm-returns-of-${d.id}`, () => rtmApi.get<ReturnRow[]>("sales-return", { deliveryId: d.id }));
  const can = useFeaturePermissions(rtmPaths.salesReturn);
  // The return being rejected and the reason typed for it.
  const [rejecting, setRejecting] = useState<{ id: string; note: string } | null>(null);
  const { busy, run } = useAction(() => {
    setRejecting(null);
    rows.reload();
    onChange();
  });
  return (
    <Dialog open size="xl" title={`Returns of ${d.number}`} description={`${d.outletCode} · ${d.outletName}`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      {rows.error ? (
        <ErrorState message={rows.error.message} onRetry={rows.reload} />
      ) : !rows.data ? (
        <LoadingState />
      ) : (
        <div className="flex flex-col gap-4">
          {rows.data.map((r) => (
            <div key={r.id} className={cn("flex flex-col gap-2 rounded border border-line p-3", (r.status === "CANCELLED" || r.status === "REJECTED") && "opacity-60")}>
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <span className="font-mono text-xs font-semibold">{r.number}</span>
                <span className="text-ink-muted">{r.returnDate}</span>
                {r.reason && <span className="text-ink-muted">· {r.reason}</span>}
                <StatusBadge status={r.status} labels={RETURN_LABELS} />
                <span className="ml-auto font-semibold tabular-nums">{money(r.total)}</span>
                {can.approve && r.status === "PENDING" && (
                  <>
                    <RowAction label={`Approve ${r.number}`} icon={<Check className="text-success" />} loading={busy === `approve-${r.id}`} disabled={busy !== null} onClick={() => run(`approve-${r.id}`, () => rtmApi.post(`sales-return/${r.id}/approve`), `${r.number} approved. Stock is back with the distributor.`)} />
                    <RowAction label={`Reject ${r.number}`} tone="danger" icon={<X />} disabled={busy !== null} onClick={() => setRejecting({ id: r.id, note: "" })} />
                  </>
                )}
                {canCancel && r.status === "COMPLETED" && (
                  <RowAction label={`Cancel ${r.number}`} tone="danger" icon={<X />} loading={busy === r.id} onClick={() => run(r.id, () => rtmApi.post(`sales-return/${r.id}/cancel`), `${r.number} cancelled; the goods left the distributor again.`)} />
                )}
              </div>
              {r.decidedBy && (
                <p className="text-xs text-ink-muted">
                  {r.status === "REJECTED" ? "Rejected" : "Approved"} by {r.decidedBy}
                  {r.decisionNote ? `: ${r.decisionNote}` : ""}
                </p>
              )}
              {rejecting?.id === r.id && (
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(`reject-${r.id}`, () => rtmApi.post(`sales-return/${r.id}/reject`, { note: rejecting.note }), `${r.number} rejected.`);
                  }}
                >
                  <TextField label="Reason for rejecting" required className="min-w-64 flex-1" value={rejecting.note} onChange={(e) => setRejecting({ id: r.id, note: e.target.value })} />
                  <Button type="button" onClick={() => setRejecting(null)} disabled={busy !== null}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="danger" loading={busy === `reject-${r.id}`}>
                    Reject
                  </Button>
                </form>
              )}
              <LinesTable lines={r.lines} />
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}

// ── Outlet ledger ────────────────────────────────────────────────────────────

interface Ledger {
  outlet: { id: string; code: string; name: string };
  opening: number;
  closing: number;
  rows: { date: string; number: string; particulars: string; debit: number; credit: number; balance: number }[];
}

interface LedgerRow extends OutletRef {
  outletId: string;
  ownerName: string | null;
  address: string | null;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
}

const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
type LedgerAmount = "opening" | "debit" | "credit" | "closing";

/**
 * Outlet Ledger Report (as on Managerium): pick an area on the Sales Setup tree to
 * list every outlet under it, or pick one outlet directly (searchable), then View.
 * Per outlet: opening balance, debit (deliveries), credit (collections and
 * returns) and closing for the period; the eye opens the outlet's ledger.
 */
export function OutletLedgerView() {
  const toast = useToast();
  const territory = useTerritory();
  const can = useFeaturePermissions(rtmPaths.outletLedger);
  const f = useViewFilters({ ...EMPTY_TERRITORY, outletId: "", from: monthStart(), to: today() });
  const a = f.applied;
  const [viewed, setViewed] = useState(false);
  const list = useResource(viewed ? `rtm-outlet-ledger-${f.key}` : null, () => rtmApi.get<LedgerRow[]>("outlet-ledger/summary", a));
  const area = { basePointId: f.draft.basePointId, routeId: f.draft.routeId, marketId: f.draft.marketId, aboveId: f.draft.aboveId ?? "" };
  const outlets = useResource(`rtm-outlet-ledger-outlets-${JSON.stringify(area)}`, () => rtmApi.get<{ id: string; code: string; name: string; phone: string | null }[]>("outlet-ledger/outlets", area));
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState<LedgerRow | null>(null);
  const rows = searchOutlets(list.data, query);
  const hasArea = !!(area.basePointId || area.routeId || area.marketId || area.aboveId);

  const setArea = (v: TerritoryValue) => {
    // The outlet belongs to the area: a new area clears it.
    const same = v.basePointId === f.draft.basePointId && v.routeId === f.draft.routeId && v.marketId === f.draft.marketId && (v.aboveId ?? "") === (f.draft.aboveId ?? "");
    f.set({ ...v, outletId: same ? f.draft.outletId : "" });
  };
  const view = () => {
    if (!hasArea && !f.draft.outletId) return toast.error("Pick an area from Sales Setup, or an outlet.");
    if (f.draft.from > f.draft.to) return toast.error("From Date is after To Date.");
    setViewed(true);
    f.view(list.reload);
  };

  const amount = (key: LedgerAmount, header: string, strong = false): Column<LedgerRow> => ({
    id: key,
    header,
    cell: (r) => <span className={cn(strong && "font-semibold text-ink")}>{money(r[key])}</span>,
    sortValue: (r) => r[key],
    className: "text-right tabular-nums whitespace-nowrap",
  });
  const columns: Column<LedgerRow>[] = [
    slColumn(),
    outletColumn("Outlet Name"),
    { id: "owner", header: "Owner Name", cell: (r) => r.ownerName || "—", sortValue: (r) => r.ownerName ?? "" },
    { id: "address", header: "Address", cell: (r) => <span className="line-clamp-2 max-w-72">{r.address || "—"}</span>, sortValue: (r) => r.address ?? "" },
    amount("opening", "Opening Balance"),
    amount("debit", "Debit"),
    amount("credit", "Credit"),
    amount("closing", "Closing", true),
    actionColumn((r) => <RowAction label={`Ledger of ${r.outletName}`} icon={<Eye />} onClick={() => setOpened(r)} />),
  ];
  const total = (k: LedgerAmount) => money(rows.reduce((t, r) => t + r[k], 0));
  const picked = outlets.data?.find((o) => o.id === a.outletId);

  return (
    <RtmPage page={outletLedger}>
      <FilterBar loading={!territory.data}>
        <TerritoryFields withSr={false} value={f.draft} onChange={setArea} territory={territory.data} />
        <OutletPicker className="w-72" value={f.draft.outletId} onChange={(outletId) => f.set({ outletId })} outlets={outlets.data} loading={outlets.loading && !outlets.data} allLabel={hasArea ? "All outlets in this area" : "Select outlet"} />
        <TextField label="From Date" type="date" className="w-40" value={f.draft.from} max={f.draft.to} onChange={(e) => f.set({ from: e.target.value })} />
        <TextField label="To Date" type="date" className="w-40" value={f.draft.to} min={f.draft.from} onChange={(e) => f.set({ to: e.target.value })} />
        <ViewButton loading={list.loading} onClick={view} />
        <Button className="mb-px" disabled={!rows.length} onClick={() => window.print()} title="Print, or save as PDF from the print dialog">
          <Printer /> Print/PDF
        </Button>
      </FilterBar>

      {!viewed ? (
        <EmptyState title="Pick an area or an outlet">Choose a place on the Sales Setup tree to see every outlet under it, or pick one outlet, then View.</EmptyState>
      ) : list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <ListCard
          title={`Outlet Ledger${picked ? ` · ${picked.name}` : ""} · ${dmy(a.from)} to ${dmy(a.to)}`}
          rows={rows}
          query={query}
          onQuery={setQuery}
          exportPage="outlet-ledger"
          canExport={can.export}
          exportFile={{
            title: `Outlet Ledger ${a.from} to ${a.to}`,
            headers: ["SL", "Outlet Code", "Outlet Name", "Owner Name", "Mobile", "Address", "Opening Balance", "Debit", "Credit", "Closing"],
            row: (r, i) => [i + 1, r.outletCode, r.outletName, r.ownerName, r.outletPhone, r.address, r.opening, r.debit, r.credit, r.closing],
          }}
        >
          <DataTable
            sheet
            rows={rows}
            columns={columns}
            getRowId={(r) => r.outletId}
            getRowLabel={(r) => r.outletName}
            emptyState={<EmptyState title="No outlets">No outlet matches these filters.</EmptyState>}
            footer={() => ({ address: <span className="block text-right font-semibold">Total</span>, opening: total("opening"), debit: total("debit"), credit: total("credit"), closing: total("closing") })}
          />
        </ListCard>
      )}
      {opened && <OutletLedgerDialog row={opened} from={a.from} to={a.to} onClose={() => setOpened(null)} />}
    </RtmPage>
  );
}

/** One outlet's deliveries (debit), collections and returns (credit) with a running balance. */
function OutletLedgerDialog({ row, from, to, onClose }: { row: LedgerRow; from: string; to: string; onClose: () => void }) {
  const ledger = useResource(`rtm-ledger-${row.outletId}-${from}-${to}`, () => rtmApi.get<Ledger>("outlet-ledger", { outletId: row.outletId, from, to }));
  const l = ledger.data;
  return (
    <Dialog open size="xl" title={`Ledger · ${row.outletName}`} description={`${row.outletCode} · ${dmy(from)} to ${dmy(to)}`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      {ledger.error ? (
        <ErrorState message={ledger.error.message} onRetry={ledger.reload} />
      ) : !l ? (
        <LoadingState />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label="Opening balance" value={money(l.opening)} />
            <Kpi label="Debit (delivered)" value={money(l.rows.reduce((t, r) => t + r.debit, 0))} />
            <Kpi label="Credit (collected & returned)" value={money(l.rows.reduce((t, r) => t + r.credit, 0))} />
            <Kpi label="Closing balance (due)" value={money(l.closing)} tone={l.closing > 0 ? "warning" : "success"} />
          </div>
          <SimpleTable
            rows={[{ date: from, number: "", particulars: "Opening balance", debit: 0, credit: 0, balance: l.opening }, ...l.rows]}
            empty="No transactions in this period."
            columns={[
              { header: "Date", cell: (r) => dmy(r.date) },
              { header: "Document", cell: (r) => (r.number ? <span className="font-mono text-xs">{r.number}</span> : "") },
              { header: "Particulars", cell: (r) => r.particulars },
              { header: "Debit", cell: (r) => (r.debit ? money(r.debit) : ""), align: "right" },
              { header: "Credit", cell: (r) => (r.credit ? money(r.credit) : ""), align: "right" },
              { header: "Balance", cell: (r) => money(r.balance), align: "right" },
            ]}
          />
        </div>
      )}
    </Dialog>
  );
}
