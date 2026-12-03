"use client";

import { ArrowLeft, RotateCcw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button, buttonClasses } from "@/components/ui/button";
import { CONTROL, CheckboxField } from "@/components/ui/form-field";
import { Indicator } from "@/components/ui/indicator";
import { Card, ErrorState, LoadingState, Section } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { useSaveShortcut } from "@/hooks/use-save-shortcut";
import { errorMessage } from "@/lib/api/client";
import { useSession } from "@/lib/auth/session";
import { cn } from "@/lib/cn";
import { formatAmount, formatQty } from "../../dashboard/lib/format";
import { issuesToErrors } from "../../lib/form";
import { formatDay } from "../../lib/use-today";
import type { SalesLookups } from "../../masters/schemas/masters.schema";
import { fetchItems, fetchSalesLookups, fetchSetupLookups } from "../../masters/services/masters.api";
import { ItemEntry, type LineValues } from "../../orders/components/OrderFormView";
import { altQty, orderLineAmounts, orderTotals } from "../../orders/lib/order-totals";
import { paths } from "../../paths";
import { round2 } from "../../quotations/lib/totals";
import { APPROVED_ORDER_STATUS_LABELS, orderDeliverySchema, type DeliveryDetail, type OrderForDelivery, type WarehouseOption } from "../schemas/delivery.schema";
import { createDelivery, fetchDelivery, fetchOrderForDelivery, fetchStock, fetchVehicles, fetchWarehouses, updateDelivery } from "../services/delivery.api";
import { VehicleSection } from "./DeliveryVehicle";
import { DeliverySummary, TransportSection, blankHeader, headerFromDelivery, headerInput, nowTime, type HeaderValues } from "./DeliveryFormParts";
import { BatchItemMark } from "@/components/ui/batch-mark";

/** /sales/deliveries/new?order=… or editing an order delivery. */
export function DeliveryOrderFormView({ orderId, deliveryId, today }: { orderId: string; deliveryId?: string; today: string }) {
  const lookups = useResource("sales-lookups", fetchSalesLookups);
  const warehouses = useResource("warehouses", fetchWarehouses);
  const delivery = useResource(deliveryId ?? null, () => fetchDelivery(deliveryId!));
  const order = useResource(`order-for-delivery:${orderId}:${deliveryId ?? ""}`, () => fetchOrderForDelivery(orderId, today, deliveryId));
  const error = lookups.error ?? warehouses.error ?? order.error ?? delivery.error;
  const title = deliveryId ? "Edit Delivery" : "Delivery From SO";

  if (error) {
    return (
      <PageContainer>
        <PageHead title={title} />
        <Card>
          <ErrorState message={errorMessage(error)} onRetry={order.reload} />
        </Card>
      </PageContainer>
    );
  }
  if (!lookups.data || !warehouses.data || !order.data || (deliveryId && !delivery.data)) {
    return (
      <PageContainer>
        <PageHead title={title} />
        <LoadingState />
      </PageContainer>
    );
  }
  return (
    <OrderDeliveryEditor
      key={delivery.data?.updatedAt ?? "new"}
      today={today}
      lookups={lookups.data}
      warehouses={warehouses.data}
      order={order.data}
      delivery={delivery.data ?? null}
    />
  );
}

const toNumber = (value: string) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

function OrderDeliveryEditor({
  today,
  lookups,
  warehouses,
  order,
  delivery,
}: {
  today: string;
  lookups: SalesLookups;
  warehouses: WarehouseOption[];
  order: OrderForDelivery;
  delivery: DeliveryDetail | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const setup = useResource(`setup:${order.businessUnitId}`, () => fetchSetupLookups(order.businessUnitId));
  const vehicles = useResource(`vehicles:${order.businessUnitId}`, () => fetchVehicles(order.businessUnitId));

  const [header, setHeader] = useState<HeaderValues>(() => {
    if (delivery) return headerFromDelivery(delivery);
    const firstWarehouse = warehouses.find((warehouse) => warehouse.officeId === order.officeId);
    return {
      ...blankHeader(today, nowTime()),
      officeId: order.officeId,
      warehouseId: firstWarehouse?.id ?? "",
      salesPersonId: order.salesPersonId ?? "",
      shipToAddressId: order.shipToAddressId ?? "",
      shippingAddress: order.shipToAddressId ? "" : (order.shippingAddress ?? ""),
      refCustomerPo: order.refCustomerPo ?? "",
      refCustomerPoDate: order.refCustomerPoDate ?? "",
      refInvoice: order.refInvoice ?? "",
      refProjectOutlet: order.refProjectOutlet ?? "",
      terms: order.terms ?? "",
      paymentMethod: order.paymentMethod,
      paymentTermDays: String(order.paymentTermDays),
      // Order charges go on the first delivery only.
      deliveryCharge: String(order.chargesBilled ? 0 : order.deliveryCharge),
      unloadingCharge: String(order.chargesBilled ? 0 : order.unloadingCharge),
    };
  });
  const original = useMemo(() => new Map((delivery?.lines ?? []).map((line) => [line.orderLineId, line.qty])), [delivery]);
  const [qtys, setQtys] = useState<Record<string, string>>(() =>
    Object.fromEntries(order.lines.map((line) => [line.orderLineId, original.has(line.orderLineId) ? String(original.get(line.orderLineId)) : ""])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  /** Order lines taken off this delivery (they stay on the order, still to deliver). */
  const [removed, setRemoved] = useState<Set<string>>(() => new Set());
  /** Products added on the delivery that are not on the order. */
  const [extras, setExtras] = useState<LineValues[]>(() =>
    (delivery?.lines ?? [])
      .filter((line) => !line.orderLineId)
      .map((line) => ({
        key: line.id,
        itemId: line.itemId,
        qty: String(line.qty),
        unitPrice: String(line.rate),
        discountPercent: String(line.discountPercent),
        vatPercent: String(line.vatPercent),
        aitPercent: String(line.aitPercent),
      })),
  );
  const items = useResource(`items:${order.businessUnitId}`, () => fetchItems(order.businessUnitId));
  const itemById = useMemo(() => new Map((items.data ?? []).map((item) => [item.id, item])), [items.data]);
  /** Code, name and units of an added product (the item list, else the saved delivery line). */
  const extraInfo = (itemId: string) => {
    const item = itemById.get(itemId);
    if (item) return { code: item.code, name: item.name, uom: item.uom, altUom: item.altUom, altUomFactor: item.altUomFactor };
    const saved = delivery?.lines.find((line) => line.itemId === itemId);
    return { code: saved?.itemCode ?? "", name: saved?.itemName ?? "", uom: saved?.uom ?? "", altUom: saved?.altUom ?? null, altUomFactor: saved?.altUomFactor ?? null };
  };
  const visibleLines = order.lines.filter((line) => !removed.has(line.orderLineId));
  const removedLines = order.lines.filter((line) => removed.has(line.orderLineId));

  const itemIds = [...new Set([...order.lines.map((line) => line.itemId), ...extras.map((line) => line.itemId)])];
  // ERP Login "Hide Stock In Sales": no stock column; the server still checks stock on save.
  const hideStock = useSession().user?.hideStockInSales ?? false;
  const stock = useResource(header.warehouseId && !hideStock ? `stock:${header.warehouseId}:${itemIds.join(",")}` : null, () => fetchStock(header.warehouseId, itemIds));
  // When editing, this delivery's own quantities are already out of the stock.
  const sameWarehouse = delivery?.warehouseId === header.warehouseId;
  const stockOf = (itemId: string) => {
    if (hideStock) return undefined;
    // No warehouse chosen (or the office has none): nothing can be delivered, so the stock is 0 and the row shows red.
    if (!header.warehouseId) return 0;
    const level = stock.data?.find((row) => row.itemId === itemId)?.qty;
    if (level === undefined) return undefined;
    const own = sameWarehouse ? (delivery?.lines.filter((line) => line.itemId === itemId).reduce((sum, line) => sum + line.qty, 0) ?? 0) : 0;
    return Math.round((level + own) * 1000) / 1000;
  };

  const set = <K extends keyof HeaderValues>(key: K, value: HeaderValues[K]) => setHeader((current) => ({ ...current, [key]: value }));

  const chosen = visibleLines.filter((line) => toNumber(qtys[line.orderLineId] ?? "") > 0);
  const priced = chosen.map((line) => orderLineAmounts({ ...line, qty: toNumber(qtys[line.orderLineId]) }, order.priceIncludesVat));
  const itemsTotal = round2(priced.reduce((sum, line) => sum + line.lineTotal, 0));
  // The order's discount is shared out over its own lines only, not over added products.
  const discountAmount = order.itemsTotal > 0 ? round2((order.discountAmount * itemsTotal) / order.itemsTotal) : 0;
  const extraNumbers = extras.map((line) => ({
    itemId: line.itemId,
    qty: toNumber(line.qty),
    unitPrice: toNumber(line.unitPrice),
    discountPercent: toNumber(line.discountPercent),
    vatPercent: toNumber(line.vatPercent),
    aitPercent: toNumber(line.aitPercent),
  }));
  const totals = orderTotals(
    [...chosen.map((line) => ({ ...line, qty: toNumber(qtys[line.orderLineId]) })), ...extraNumbers],
    { priceIncludesVat: order.priceIncludesVat, discountAmount, deliveryCharge: toNumber(header.deliveryCharge), unloadingCharge: toNumber(header.unloadingCharge) },
  );

  /** What "Deliver All" puts on a line: the rest of the order, but no more than the warehouse holds. */
  const deliverable = (line: (typeof order.lines)[number]) => Math.max(0, Math.min(line.remaining, stockOf(line.itemId) ?? line.remaining));
  const fillable = visibleLines.filter((line) => deliverable(line) > 0);
  // Ticked when every line that can be delivered has its full deliverable quantity.
  const deliverAll = fillable.length > 0 && fillable.every((line) => toNumber(qtys[line.orderLineId] ?? "") === deliverable(line));
  function toggleAll(checked: boolean) {
    if (checked && fillable.length === 0) {
      toast.error(!header.warehouseId ? "Select the warehouse first: Deliver All fills what it holds." : "Nothing can be delivered: the warehouse has no stock of these items.");
      return;
    }
    setQtys(
      Object.fromEntries(
        order.lines.map((line) => {
          const qty = checked && !removed.has(line.orderLineId) ? deliverable(line) : 0;
          return [line.orderLineId, qty > 0 ? String(qty) : ""];
        }),
      ),
    );
  }

  function removeOrderLine(orderLineId: string) {
    setRemoved((current) => new Set(current).add(orderLineId));
    setQtys((current) => ({ ...current, [orderLineId]: "" }));
  }
  function restoreOrderLine(orderLineId: string) {
    setRemoved((current) => {
      const next = new Set(current);
      next.delete(orderLineId);
      return next;
    });
  }

  /** Item bar "Add": an item on the order fills its row; any other item is added to this delivery. */
  function addProduct(line: Omit<LineValues, "key">) {
    const orderLine = order.lines.find((candidate) => candidate.itemId === line.itemId && candidate.maxQty > 0);
    if (orderLine) {
      restoreOrderLine(orderLine.orderLineId);
      const current = removed.has(orderLine.orderLineId) ? 0 : toNumber(qtys[orderLine.orderLineId] ?? "");
      setQtys((all) => ({ ...all, [orderLine.orderLineId]: String(Math.round((current + toNumber(line.qty)) * 1000) / 1000) }));
      toast.success(`${orderLine.itemName} is on the order; its delivery quantity was updated.`);
      return;
    }
    setExtras((current) => {
      const existing = current.find((candidate) => candidate.itemId === line.itemId);
      if (existing) {
        return current.map((candidate) =>
          candidate === existing ? { ...candidate, qty: String(Math.round((toNumber(candidate.qty) + toNumber(line.qty)) * 1000) / 1000) } : candidate,
        );
      }
      return [...current, { ...line, key: crypto.randomUUID() }];
    });
  }

  async function save() {
    if (busy) return;
    const input = {
      deliveryType: "SALES_ORDER" as const,
      salesOrderId: order.id,
      ...headerInput(header),
      lines: chosen.map((line) => ({ orderLineId: line.orderLineId, qty: toNumber(qtys[line.orderLineId]) })),
      extraLines: extraNumbers,
    };
    const parsed = orderDeliverySchema.safeParse(input);
    const lineErrors: Record<string, string> = {};
    if (chosen.length === 0 && extras.length === 0) lineErrors.lines = "Enter a delivery quantity for at least one item.";
    for (const line of chosen) {
      const qty = toNumber(qtys[line.orderLineId]);
      const available = stockOf(line.itemId);
      if (qty > line.maxQty + 1e-9) lineErrors[`qty.${line.orderLineId}`] = `At most ${formatQty(line.maxQty)}`;
      else if (available !== undefined && qty > available + 1e-9) lineErrors[`qty.${line.orderLineId}`] = `Only ${formatQty(available)} in stock`;
    }
    for (const line of extras) {
      const qty = toNumber(line.qty);
      const available = stockOf(line.itemId);
      if (!(qty > 0)) lineErrors[`extra.${line.key}`] = "Enter a quantity";
      else if (available !== undefined && qty > available + 1e-9) lineErrors[`extra.${line.key}`] = `Only ${formatQty(available)} in stock`;
    }
    if (!parsed.success || Object.keys(lineErrors).length) {
      const next = { ...(parsed.success ? {} : issuesToErrors(parsed.error)), ...lineErrors };
      setErrors(next);
      toast.error(Object.values(next)[0] ?? "Please correct the highlighted fields.");
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const saved = delivery ? await updateDelivery(delivery.id, delivery.updatedAt, input) : await createDelivery(input);
      toast.success(`${saved.number} saved (challan ${saved.challanNo}).`);
      router.replace(paths.delivery(saved.id));
    } catch (error) {
      toast.error(errorMessage(error));
      setBusy(false);
    }
  }

  useSaveShortcut(save, true);

  return (
    <PageContainer className="max-w-none">
      <PageHead
        title={
          <span className="flex items-center gap-2">
            <Link href={delivery ? paths.delivery(delivery.id) : paths.deliveryTab("approved")} aria-label="Back" className={buttonClasses("ghost", "icon")}>
              <ArrowLeft />
            </Link>
            {delivery ? `Edit Delivery ${delivery.number}` : "Delivery From SO"}
          </span>
        }
        subtitle={`Office: ${order.officeName}`}
        actions={
          <>
            <Link href={delivery ? paths.delivery(delivery.id) : paths.deliveryTab("approved")} className={buttonClasses("danger")}>
              Close &amp; Back
            </Link>
            <Button variant="primary" onClick={save} loading={busy}>
              Save
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-4">
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
            <span className="text-ink-muted">
              Ledger Balance: <span className="font-medium text-ink tabular-nums">{formatAmount(order.ledgerBalance)}</span>
            </span>
            <span className="text-ink-muted">
              Credit Limit: <span className="font-medium text-ink tabular-nums">{order.creditLimit === null ? "No limit" : formatAmount(order.creditLimit)}</span>
            </span>
            <span className="ml-auto text-ink-muted">
              Sales Order:{" "}
              <Link href={paths.order(order.id)} className="font-medium text-ink underline underline-offset-2">
                {order.number}
              </Link>
            </span>
          </div>
          <div className="grid gap-x-8 gap-y-1 md:grid-cols-2">
            <dl className="flex flex-col gap-1">
              <Detail label="Customer" value={[order.customerName, order.customerPhone].filter(Boolean).join(" · ")} />
              <Detail label="Customer Code" value={order.customerCode} />
              <Detail label="Billing Address" value={order.billingAddress} />
              <Detail label="Shipping Address" value={order.shippingAddress} />
              <Detail label="Sales Force" value={order.salesPersonName} />
              <Detail label="Price Type" value={order.priceListName ?? "Default sales rate"} />
              <Detail label="Remarks" value={order.remarks} />
            </dl>
            <dl className="flex flex-col gap-1">
              <Detail label="Ref/Project/Outlet" value={order.refProjectOutlet} />
              <Detail label="Status" value={<Indicator color="green">{APPROVED_ORDER_STATUS_LABELS[order.status]}</Indicator>} />
              <Detail label="Order Date" value={formatDay(order.orderDate)} />
              <Detail label="Exp. Delivery Date" value={formatDay(order.expectedDeliveryDate)} />
              <Detail label="Approved By" value={order.approvedBy} />
              <Detail label="Ref Customer PO Amount" value={order.refCustomerPoAmount === null ? null : formatAmount(order.refCustomerPoAmount)} />
            </dl>
          </div>
        </Card>

        <Card>
          <Section title="Vehicle">
            <VehicleSection
              values={header}
              errors={errors}
              set={set}
              businessUnitId={order.businessUnitId}
              vehicles={vehicles.data ?? []}
              onVehicleCreated={(vehicle) => vehicles.mutate((current) => [...(current ?? []), vehicle])}
            />
          </Section>
        </Card>

        <Card>
          <Section title="Transportation Details">
            <TransportSection
              values={header}
              errors={errors}
              set={set}
              offices={lookups.offices}
              businessUnitId={order.businessUnitId}
              warehouses={warehouses}
              salesPersons={setup.data?.salesPersons ?? []}
              addresses={order.addresses}
            />
          </Section>
        </Card>

        <Card>
          <Section
            title="Items"
            actions={<CheckboxField label="Deliver All" checked={deliverAll} onChange={(event) => toggleAll(event.target.checked)} />}
          >
            <ItemEntry
              items={items.data ?? []}
              setup={setup.data}
              priceListId={order.priceListId ?? setup.data?.priceLists.find((list) => list.isDefault)?.id ?? ""}
              disabled={!items.data}
              warehouseId={header.warehouseId || null}
              onAdd={addProduct}
            />
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-[1000px] text-sm">
                <thead className="bg-accent-soft text-xs font-semibold text-ink">
                  <tr className="border-b border-line">
                    {["SL", "Code", "Item Name", "Quantity", ...(hideStock ? [] : ["Stock"]), "Tolerance", "Remaining (Alt. Qty)", "Remaining", "Pack Qty", "Delivery Alt. Qty", "Delivery Qty", "Action"].map((label, index, all) => (
                      <th key={label} scope="col" className={cn("px-2 py-2 font-medium", index === all.length - 1 ? "text-center" : index >= 3 ? "text-right" : "text-left")}>
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {visibleLines.map((line, index) => {
                    const available = stockOf(line.itemId);
                    const short = available !== undefined && available < Math.min(line.remaining, line.maxQty);
                    const qtyText = qtys[line.orderLineId] ?? "";
                    const alt = altQty(toNumber(qtyText), line.altUomFactor);
                    const lineError = errors[`qty.${line.orderLineId}`];
                    return (
                      <tr key={line.orderLineId} className={cn(short && "bg-danger/15 text-danger")}>
                        <td className={cn("px-2 py-1.5 tabular-nums", !short && "text-ink-faint")}>{index + 1}</td>
                        <td className={cn("px-2 py-1.5 whitespace-nowrap", !short && "text-ink-muted")}>{line.itemCode}</td>
                        <td className={cn("px-2 py-1.5", !short && "text-ink")}><BatchItemMark itemId={line.itemId} />{line.itemName}</td>
                        <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                          {formatQty(line.qty)} {line.uom}
                        </td>
                        {!hideStock && (
                          <td className={cn("px-2 py-1.5 text-right tabular-nums", short && "font-medium text-danger")}>
                            {available === undefined ? (header.warehouseId ? "…" : "—") : formatQty(available)}
                          </td>
                        )}
                        <td className="px-2 py-1.5 text-right tabular-nums">{line.tolerancePercent ? `${line.tolerancePercent}%` : "0"}</td>
                        <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                          {line.altUom ? `${formatQty(altQty(line.remaining, line.altUomFactor) ?? 0)} ${line.altUom}` : "—"}
                        </td>
                        <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                          {formatQty(line.remaining)} {line.uom}
                        </td>
                        <td className="w-28 px-2 py-1.5">
                          <input
                            aria-label={`Pack quantity, ${line.itemName}`}
                            type="number"
                            min={0}
                            step="any"
                            disabled={!line.altUomFactor || line.maxQty <= 0}
                            value={alt === null || qtyText === "" ? "" : String(alt)}
                            placeholder={line.altUom ?? "—"}
                            onChange={(event) =>
                              setQtys({
                                ...qtys,
                                [line.orderLineId]: event.target.value === "" ? "" : String(Math.round(toNumber(event.target.value) * (line.altUomFactor ?? 1) * 1000) / 1000),
                              })
                            }
                            className={cn(CONTROL, "h-7 w-full text-right tabular-nums")}
                          />
                        </td>
                        <td className="px-2 py-1.5 text-right whitespace-nowrap text-ink-muted tabular-nums" title="Packs and loose units">
                          {line.altUomFactor && toNumber(qtyText) > 0
                            ? `${Math.floor(toNumber(qtyText) / line.altUomFactor)}-${Math.round((toNumber(qtyText) % line.altUomFactor) * 1000) / 1000} ${line.altUom ?? ""}`
                            : "0"}
                        </td>
                        <td className="w-32 px-2 py-1.5">
                          <input
                            aria-label={`Delivery quantity, ${line.itemName}`}
                            type="number"
                            min={0}
                            step="any"
                            disabled={line.maxQty <= 0}
                            value={qtyText}
                            placeholder="Quantity"
                            onChange={(event) => setQtys({ ...qtys, [line.orderLineId]: event.target.value })}
                            className={cn(CONTROL, "h-7 w-full text-right tabular-nums", lineError && "ring-1 ring-danger")}
                          />
                          {lineError && <p className="mt-0.5 text-right text-xs text-danger">{lineError}</p>}
                        </td>
                        <td className="w-12 px-2 py-1.5 text-center">
                          <Button variant="ghost" size="icon" aria-label={`Remove ${line.itemName} from this delivery`} title="Remove from this delivery" onClick={() => removeOrderLine(line.orderLineId)}>
                            <Trash2 />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                  {extras.map((line, index) => {
                    const info = extraInfo(line.itemId);
                    const available = stockOf(line.itemId);
                    const qty = toNumber(line.qty);
                    const short = available !== undefined && available < qty;
                    const alt = altQty(qty, info.altUomFactor);
                    const lineError = errors[`extra.${line.key}`];
                    const setQty = (value: string) => setExtras((current) => current.map((candidate) => (candidate.key === line.key ? { ...candidate, qty: value } : candidate)));
                    return (
                      <tr key={line.key} className={cn(short && "bg-danger/15 text-danger")}>
                        <td className="px-2 py-1.5 text-ink-faint tabular-nums">{visibleLines.length + index + 1}</td>
                        <td className="px-2 py-1.5 whitespace-nowrap text-ink-muted">{info.code}</td>
                        <td className="px-2 py-1.5 text-ink">
                          <BatchItemMark itemId={line.itemId} />
                          {info.name}
                          <span className="ml-2 inline-flex align-middle">
                            <Indicator color="blue">Added · Rate {formatAmount(toNumber(line.unitPrice))}</Indicator>
                          </span>
                        </td>
                        <td className="px-2 py-1.5 text-right text-ink-faint">—</td>
                        {!hideStock && (
                          <td className={cn("px-2 py-1.5 text-right tabular-nums", short && "font-medium text-danger")}>
                            {available === undefined ? (header.warehouseId ? "…" : "—") : formatQty(available)}
                          </td>
                        )}
                        <td className="px-2 py-1.5 text-right text-ink-faint">—</td>
                        <td className="px-2 py-1.5 text-right text-ink-faint">—</td>
                        <td className="px-2 py-1.5 text-right text-ink-faint">—</td>
                        <td className="w-28 px-2 py-1.5">
                          <input
                            aria-label={`Pack quantity, ${info.name}`}
                            type="number"
                            min={0}
                            step="any"
                            disabled={!info.altUomFactor}
                            value={alt === null || line.qty === "" ? "" : String(alt)}
                            placeholder={info.altUom ?? "—"}
                            onChange={(event) =>
                              setQty(event.target.value === "" ? "" : String(Math.round(toNumber(event.target.value) * (info.altUomFactor ?? 1) * 1000) / 1000))
                            }
                            className={cn(CONTROL, "h-7 w-full text-right tabular-nums")}
                          />
                        </td>
                        <td className="px-2 py-1.5 text-right whitespace-nowrap text-ink-muted tabular-nums" title="Packs and loose units">
                          {info.altUomFactor && qty > 0
                            ? `${Math.floor(qty / info.altUomFactor)}-${Math.round((qty % info.altUomFactor) * 1000) / 1000} ${info.altUom ?? ""}`
                            : "0"}
                        </td>
                        <td className="w-32 px-2 py-1.5">
                          <input
                            aria-label={`Delivery quantity, ${info.name}`}
                            type="number"
                            min={0}
                            step="any"
                            value={line.qty}
                            placeholder="Quantity"
                            onChange={(event) => setQty(event.target.value)}
                            className={cn(CONTROL, "h-7 w-full text-right tabular-nums", lineError && "ring-1 ring-danger")}
                          />
                          {lineError && <p className="mt-0.5 text-right text-xs text-danger">{lineError}</p>}
                        </td>
                        <td className="w-12 px-2 py-1.5 text-center">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Delete ${info.name}`}
                            title="Delete"
                            onClick={() => setExtras((current) => current.filter((candidate) => candidate.key !== line.key))}
                          >
                            <Trash2 />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                  {visibleLines.length === 0 && extras.length === 0 && (
                    <tr>
                      <td colSpan={hideStock ? 11 : 12} className="px-2 py-6 text-center text-ink-muted">
                        No items. Add a product above or restore a removed order item.
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot className="border-t border-line-strong bg-canvas font-medium text-ink">
                  <tr>
                    <td colSpan={3} className="px-2 py-2">
                      Total
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{formatQty(visibleLines.reduce((sum, line) => sum + line.qty, 0))}</td>
                    <td colSpan={hideStock ? 5 : 6} />
                    <td className="px-2 py-2 text-right tabular-nums">{formatQty(totals.totalQty)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
            {removedLines.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                <span>Removed from this delivery (still on the order):</span>
                {removedLines.map((line) => (
                  <Button key={line.orderLineId} variant="secondary" size="sm" onClick={() => restoreOrderLine(line.orderLineId)}>
                    <RotateCcw aria-hidden="true" />
                    {line.itemName}
                  </Button>
                ))}
              </div>
            )}
            {errors.lines && <p className="text-xs text-danger">{errors.lines}</p>}
            {!hideStock && <p className="text-xs text-ink-faint">Red rows do not have enough stock in the selected warehouse for what is left on the order.</p>}
          </Section>
        </Card>

        <div className="grid gap-4 lg:grid-cols-[1fr_24rem]">
          <div />
          <Card>
            <Section title="Summary">
              <DeliverySummary
                values={header}
                errors={errors}
                set={set}
                itemsTotal={totals.itemsTotal}
                itemsBase={totals.itemsBase}
                vatAmount={totals.vatAmount}
                aitAmount={totals.aitAmount}
                discountAmount={totals.discountAmount}
                total={totals.salesTotal}
              />
            </Section>
          </Card>
        </div>
      </div>
    </PageContainer>
  );
}

function Detail({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid grid-cols-[10rem_1fr] gap-2 text-sm">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="text-ink">: {value || "N/A"}</dd>
    </div>
  );
}
