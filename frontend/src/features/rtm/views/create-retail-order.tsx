"use client";

import { BadgePercent, Ban, Save, Search } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { CONTROL, SelectField, TextAreaField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { apiRequest, errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { options } from "../components/kit";
import { directDelivery, retailOrder } from "../navigation";
import { rtmPaths } from "../paths";
import { tryPosition } from "../lib/position";
import { money, qty as fmtQty, rtmApi, today } from "../services/rtm.api";

interface FormItem {
  id: string;
  code: string;
  name: string;
  uom: string;
  categoryId: string | null;
  category: string | null;
  tp: number;
  mrp: number;
  offer: string | null;
  minQty: number;
  /** Distributor's stock (Create Direct Delivery only). */
  stock?: number;
  /** What the distributor can still supply (Branch Config › Stock Check in Secondary Sales). */
  available?: number | null;
}

interface OrderForm {
  outlet: { id: string; code: string; name: string; phone: string | null; address: string | null; channel: string | null; distributor: string; area: string };
  date: string;
  salesForce: { id: string; code: string; name: string }[];
  categories: { id: string; name: string }[];
  items: FormItem[];
  specialDiscounts: { id: string; name: string; auto?: boolean }[];
  existingOrder: { id: string; number: string } | null;
  noOrder: { id: string; reason: string | null; note: string | null; hasImage: boolean } | null;
  /** Configuration › Order Configuration; empty = the SR writes the reason by hand. */
  noOrderReasons?: NoOrderReason[];
  /** Direct deliveries allowed in RTM Configuration (Create Direct Delivery only). */
  allowed?: boolean;
  /** Branch Config › Stock Check in Secondary Sales: order qty is limited to each item's `available`. */
  stockChecked?: boolean;
}

interface NoOrderReason {
  id: string;
  label: string;
  remarks: string;
  isImageRequired: boolean;
  isReasonRequired: boolean;
}

/** Create Retail Order takes an order; Create Direct Delivery delivers at once from the distributor's stock. */
const MODES = {
  order: { page: retailOrder, path: rtmPaths.retailOrder, api: "retail-order", title: "Create Retail Order", save: "Save", dateKey: "orderDate" },
  direct: { page: directDelivery, path: rtmPaths.directDelivery, api: "direct-delivery", title: "Create Direct Delivery", save: "Deliver", dateKey: "deliveryDate" },
} as const;

interface Priced {
  lines: { itemId: string; qty: number; rate: number; amount: number; discount: number; isFree?: boolean; name?: string }[];
  subtotal: number;
  itemDiscount: number;
  special: { id: string; name: string; discount: number; auto?: boolean } | null;
  discount: number;
  total: number;
}

/**
 * Create Retail Order for one outlet and day: every item with a price in Standard
 * Price Setup (TP, MRP), its offer, and an order quantity. "Apply Offer" prices the
 * order with its item offers and special discount; Save does the same on the server.
 */
export function CreateRetailOrderView({ mode = "order" }: { mode?: keyof typeof MODES }) {
  const m = MODES[mode];
  const direct = mode === "direct";
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const can = useFeaturePermissions(m.path);
  const outletId = params.get("outletId") ?? "";
  const date = params.get("date") || today();
  const back = `${m.path}${params.get("back") ? `?${params.get("back")}` : ""}`;
  const form = useResource(`rtm-${mode}-form-${outletId}-${date}`, () => rtmApi.get<OrderForm>(`${m.api}/form`, { outletId, date }));

  const [srId, setSrId] = useState(params.get("srId") ?? "");
  const [categoryId, setCategoryId] = useState("");
  const [query, setQuery] = useState("");
  const [specialOfferId, setSpecialOfferId] = useState("");
  const [remarks, setRemarks] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [priced, setPriced] = useState<Priced | null>(null);
  const [busy, setBusy] = useState<"offer" | "save" | "none" | null>(null);
  const [noOrderOpen, setNoOrderOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonId, setReasonId] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [noOrderError, setNoOrderError] = useState<string | null>(null);

  const data = form.data;
  const srOptions = useMemo(() => {
    const list = data?.salesForce ?? [];
    return options(list, (s) => `${s.code} · ${s.name}`, (s) => s.id, list.length ? "Select sales force" : "No sales force on this market");
  }, [data]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.items ?? []).filter((i) => (!categoryId || i.categoryId === categoryId) && (!q || `${i.name} ${i.code}`.toLowerCase().includes(q)));
  }, [data, categoryId, query]);

  const qtyOf = (id: string) => {
    const n = Number(quantities[id]);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const lines = (data?.items ?? []).filter((i) => qtyOf(i.id) > 0).map((i) => ({ itemId: i.id, qty: qtyOf(i.id) }));
  const discountOf = new Map(priced?.lines.filter((l) => !l.isFree).map((l) => [l.itemId, l.discount]) ?? []);
  const freeGoods = priced?.lines.filter((l) => l.isFree) ?? [];
  const subtotal = (data?.items ?? []).reduce((t, i) => t + qtyOf(i.id) * i.tp, 0);
  const discount = priced?.discount ?? 0;
  const blocked = Boolean(data?.existingOrder) || data?.allowed === false;
  const short = direct ? (data?.items ?? []).filter((i) => qtyOf(i.id) > (i.stock ?? 0)) : [];

  const setQty = (id: string, value: string) => {
    setQuantities((q) => ({ ...q, [id]: value }));
    setPriced(null); // Quantities changed: offers must be applied again.
  };
  const body = () => ({ outletId, orderDate: date, [m.dateKey]: date, srId: srId || undefined, specialOfferId: specialOfferId || undefined, remarks: remarks || undefined, lines });

  const applyOffer = async () => {
    if (!lines.length) return toast.error("Enter an order quantity for at least one item.");
    setBusy("offer");
    try {
      const result = await rtmApi.post<Priced>(`${m.api}/price`, body());
      setPriced(result);
      toast.success(result.discount > 0 ? `Offers applied: ${money(result.discount)} discount.` : "No offer applies to this order.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };
  const save = async () => {
    if (!lines.length) return toast.error("Enter an order quantity for at least one item.");
    if (short.length) return toast.error(`Not enough stock with the distributor: ${short.map((i) => i.name).join(", ")}.`);
    setBusy("save");
    try {
      // In the field, the order is also the sales rep's visit to the outlet: send where the phone is.
      const position = await tryPosition();
      const saved = await rtmApi.post<{ number?: string } | null>(m.api, { ...body(), latitude: position?.latitude, longitude: position?.longitude });
      toast.success(direct ? `${saved?.number ?? "Delivery"} saved for ${data?.outlet.name}. Stock left the distributor.` : `Order saved for ${data?.outlet.name}.`);
      router.push(back);
    } catch (error) {
      toast.error(errorMessage(error));
      setBusy(null);
    }
  };
  const reasons = data?.noOrderReasons ?? [];
  const pickedReason = reasons.find((r) => r.id === reasonId);
  const noOrder = async () => {
    // What the picked reason asks for (the server checks it again).
    const missing = reasons.length && !pickedReason ? "Pick the No Order reason." : pickedReason?.isReasonRequired && !reason.trim() ? "Write the reason." : pickedReason?.isImageRequired && !photo ? "Take or attach a photo of the outlet." : null;
    setNoOrderError(missing);
    if (missing) return;
    setBusy("none");
    try {
      const position = await tryPosition();
      const payload = { outletId, orderDate: date, srId: srId || undefined, reasonId: pickedReason?.id, reason: reason.trim() || undefined, latitude: position?.latitude, longitude: position?.longitude };
      if (photo) {
        const body = new FormData();
        body.append("data", JSON.stringify(payload));
        body.append("image", photo);
        await apiRequest("/api/rtm/retail-order/no-order", { method: "POST", body });
      } else await rtmApi.post("retail-order/no-order", payload);
      toast.success(`${data?.outlet.name} marked No Order.`);
      router.push(back);
    } catch (error) {
      toast.error(errorMessage(error));
      setBusy(null);
    }
  };

  const crumbs = [{ label: m.page.label, href: back }];
  if (!outletId) {
    return (
      <PageContainer full>
        <PageHead title={m.title} breadcrumbs={crumbs} />
        <EmptyState title="No outlet picked">Open Retail Order, pick a market and use + on an outlet.</EmptyState>
      </PageContainer>
    );
  }

  return (
    <PageContainer full>
      <PageHead
        title={m.title}
        breadcrumbs={crumbs}
        subtitle={data ? `${data.outlet.code} · ${data.outlet.name} · ${date}` : date}
        actions={
          can.create && (
            <>
              <Button onClick={applyOffer} loading={busy === "offer"} disabled={!data || blocked || busy !== null}>
                {busy !== "offer" && <BadgePercent />} Apply Offer
              </Button>
              {!direct && (
                <Button variant="danger" onClick={() => setNoOrderOpen(true)} disabled={!data || blocked || busy !== null}>
                  <Ban /> No Order
                </Button>
              )}
              <Button variant="primary" onClick={save} loading={busy === "save"} disabled={!data || blocked || busy !== null}>
                {busy !== "save" && <Save />} {m.save}
              </Button>
            </>
          )
        }
      />
      {form.error ? (
        <ErrorState message={form.error.message} onRetry={form.reload} />
      ) : !data ? (
        <LoadingState />
      ) : (
        <div className="flex flex-col gap-4">
          {data.existingOrder && (
            <p role="status" className="rounded border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-[13px] text-amber-700 dark:text-amber-400">
              This outlet already has order <span className="font-mono font-semibold">{data.existingOrder.number}</span> on {date}. Cancel it on Retail Order to take a new one.
            </p>
          )}
          {data.allowed === false && (
            <p role="status" className="rounded border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-[13px] text-amber-700 dark:text-amber-400">
              Direct deliveries are turned off in RTM Configuration (Allow direct delivery).
            </p>
          )}
          {data.noOrder && !data.existingOrder && (
            <p role="status" className="rounded border border-line bg-surface px-4 py-2.5 text-[13px] text-ink-muted">
              Marked No Order on {date}
              {data.noOrder.reason ? ` (${[data.noOrder.reason, data.noOrder.note].filter(Boolean).join(": ")})` : ""}. Saving an order replaces it.
              {data.noOrder.hasImage && (
                <>
                  {" "}
                  <a className="font-medium text-blue-600 underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-blue-500/20 focus-visible:outline-none" href={`/api/rtm/retail-order/no-order/${data.noOrder.id}/image`} target="_blank" rel="noreferrer">
                    View photo
                  </a>
                </>
              )}
            </p>
          )}
          <Card>
            <div className="grid gap-x-6 gap-y-1 border-b border-line px-4 py-3 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
              <Info label="Outlet" value={`${data.outlet.code} · ${data.outlet.name}`} />
              <Info label="Area" value={data.outlet.area} />
              <Info label="Distributor" value={data.outlet.distributor} />
              <Info label="Channel · Mobile" value={[data.outlet.channel, data.outlet.phone].filter(Boolean).join(" · ")} />
            </div>
            <div className="flex flex-wrap items-end gap-3 px-4 py-3">
              <SelectField label="Sales Force" className="w-60" value={srId} onChange={(e) => setSrId(e.target.value)} options={srOptions} />
              <SelectField label="Filter By" className="w-56" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} options={options(data.categories, (c) => c.name, (c) => c.id, "All categories")} />
              <SelectField
                label="Special Discount"
                className="w-64"
                value={specialOfferId}
                onChange={(e) => {
                  setSpecialOfferId(e.target.value);
                  setPriced(null);
                }}
                options={options(data.specialDiscounts, (o) => o.name, (o) => o.id, !data.specialDiscounts.length ? "No special discount today" : data.specialDiscounts.some((o) => o.auto) ? "Auto (best that applies)" : "None")}
              />
              <TextField label="Remarks" className="min-w-48 flex-1" value={remarks} maxLength={500} onChange={(e) => setRemarks(e.target.value)} />
              <label className="relative w-full sm:w-64">
                <span className="sr-only">Search items</span>
                <Search aria-hidden="true" className="pointer-events-none absolute top-2 left-2 size-4 text-ink-faint" />
                <input type="search" value={query} placeholder="Search item…" onChange={(e) => setQuery(e.target.value)} className={cn(CONTROL, "h-8 pl-7")} />
              </label>
            </div>
          </Card>

          <Card>
            {data.items.length === 0 ? (
              <EmptyState title="No priced items">No item has a Trade Price in Standard Price Setup on {date}.</EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="sticky top-0 bg-canvas text-xs text-ink-muted">
                    <tr className="border-b border-line">
                      <th className="w-12 px-3 py-2 text-right font-semibold">SL</th>
                      <th className="px-3 py-2 text-left font-semibold">Item</th>
                      <th className="px-3 py-2 text-left font-semibold">Offer</th>
                      <th className="px-3 py-2 text-right font-semibold">TP</th>
                      <th className="px-3 py-2 text-right font-semibold">MRP</th>
                      <th className="px-3 py-2 text-right font-semibold">Min Order Qty</th>
                      {direct && <th className="px-3 py-2 text-right font-semibold">Stock</th>}
                      {!direct && data?.stockChecked && <th className="px-3 py-2 text-right font-semibold">Available</th>}
                      <th className="px-3 py-2 text-right font-semibold">Discount</th>
                      <th className="px-3 py-2 text-right font-semibold">Total</th>
                      <th className="w-36 px-3 py-2 text-right font-semibold">Order Qty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((i, index) => {
                      const q = qtyOf(i.id);
                      const d = discountOf.get(i.id) ?? 0;
                      return (
                        <tr key={i.id} className={cn("border-b border-line last:border-0", q > 0 && "bg-blue-600/5")}>
                          <td className="px-3 py-1.5 text-right tabular-nums text-ink-muted">{index + 1}</td>
                          <td className="px-3 py-1.5">
                            <span className="font-medium text-ink">{i.name}</span> <span className="font-mono text-[12px] text-ink-faint">{i.code}</span>
                          </td>
                          <td className="px-3 py-1.5 text-ink-muted">{i.offer ?? "—"}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{money(i.tp)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{money(i.mrp)}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{fmtQty(i.minQty)}</td>
                          {direct && <td className={cn("px-3 py-1.5 text-right tabular-nums", q > (i.stock ?? 0) ? "font-semibold text-danger" : (i.stock ?? 0) <= 0 && "text-ink-faint")}>{fmtQty(i.stock)}</td>}
                          {!direct && data?.stockChecked && <td className={cn("px-3 py-1.5 text-right tabular-nums", q > (i.available ?? 0) && "font-semibold text-danger")}>{fmtQty(i.available ?? 0)}</td>}
                          <td className="px-3 py-1.5 text-right tabular-nums">{money(d)}</td>
                          <td className="px-3 py-1.5 text-right font-medium tabular-nums">{money(q * i.tp - d)}</td>
                          <td className="px-3 py-1">
                            <input
                              type="number"
                              inputMode="decimal"
                              min={0}
                              step="any"
                              aria-label={`Order quantity of ${i.name}`}
                              value={quantities[i.id] ?? ""}
                              placeholder="0"
                              disabled={blocked}
                              onChange={(e) => setQty(i.id, e.target.value)}
                              className={cn(CONTROL, "h-8 text-right tabular-nums")}
                            />
                          </td>
                        </tr>
                      );
                    })}
                    {shown.length === 0 && (
                      <tr>
                        <td colSpan={direct ? 10 : 9} className="px-3 py-6 text-center text-ink-muted">
                          No item matches this filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex flex-wrap items-start justify-between gap-4 border-t border-line px-4 py-3">
              <p className="text-xs text-ink-muted">
                {lines.length} item{lines.length === 1 ? "" : "s"} · {fmtQty(lines.reduce((t, l) => t + l.qty, 0))} units
                {!priced && lines.length > 0 && " · Apply Offer to see discounts (Save applies them too)."}
              </p>
              <dl className="grid w-full max-w-64 grid-cols-2 gap-y-1 text-[13px]">
                <dt className="text-ink-muted">Subtotal</dt>
                <dd className="text-right tabular-nums">{money(subtotal)}</dd>
                <dt className="text-ink-muted">Item offers</dt>
                <dd className="text-right tabular-nums">{money(priced?.itemDiscount ?? 0)}</dd>
                <dt className="text-ink-muted" title={priced?.special ? `${priced.special.name}${priced.special.auto ? " (auto applied)" : ""}` : undefined}>Special discount{priced?.special?.auto ? " (auto)" : ""}</dt>
                <dd className="text-right tabular-nums">{money(priced?.special?.discount ?? 0)}</dd>
                <dt className="font-semibold text-ink">Total</dt>
                <dd className="text-right font-semibold tabular-nums">{money(subtotal - discount)}</dd>
              </dl>
              {freeGoods.length > 0 && (
                <div className="w-full rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800">
                  <span className="font-semibold">Free goods (Offer):</span> {freeGoods.map((l) => `${l.name ?? "Item"} × ${fmtQty(l.qty)}`).join(", ")}
                </div>
              )}
            </div>
          </Card>
        </div>
      )}
      <Dialog
        open={noOrderOpen}
        title="No Order"
        description={data ? `${data.outlet.name} ordered nothing on ${date}.` : undefined}
        onClose={() => setNoOrderOpen(false)}
        footer={
          <>
            <Button onClick={() => setNoOrderOpen(false)} disabled={busy === "none"}>
              Back
            </Button>
            <Button variant="danger" onClick={noOrder} loading={busy === "none"}>
              Save No Order
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {reasons.length > 0 && (
            <SelectField
              label="No Order Reason"
              required
              value={reasonId}
              options={[{ value: "", label: "Select reason" }, ...reasons.map((r) => ({ value: r.id, label: r.label }))]}
              hint={pickedReason?.remarks}
              onChange={(e) => {
                setReasonId(e.target.value);
                setNoOrderError(null);
              }}
            />
          )}
          {(reasons.length === 0 || pickedReason) && (
            <TextAreaField
              label="Reason"
              required={Boolean(pickedReason?.isReasonRequired)}
              value={reason}
              maxLength={reasons.length ? 500 : 300}
              placeholder={reasons.length ? "Write what the outlet said…" : "Shop closed, stock available, owner absent…"}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
          {pickedReason?.isImageRequired && (
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-ink-muted">
                Outlet Photo <span className="text-rose-600">*</span>
              </span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                capture="environment"
                className={cn(CONTROL, "h-auto py-1.5 file:mr-3 file:rounded file:border-0 file:bg-blue-600/10 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-blue-700")}
                onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
              />
              <span className="text-xs text-ink-faint">PNG, JPEG or WebP, 5 MB at most.</span>
            </label>
          )}
          {noOrderError && (
            <p role="alert" className="text-xs font-medium text-rose-600">
              {noOrderError}
            </p>
          )}
        </div>
      </Dialog>
    </PageContainer>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className="text-xs font-medium text-ink-muted">{label}</span>
      <span className="truncate text-ink">{value || "—"}</span>
    </div>
  );
}
