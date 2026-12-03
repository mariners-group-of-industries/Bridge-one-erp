"use client";

import { KeyRound, Minus, Plus, Search, ShoppingCart, Trash2, Undo2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button, buttonClasses } from "@/components/ui/button";
import { CONTROL, SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { paths } from "../paths";
import { PAYMENT_LABELS, POS_PAYMENT_METHODS, saleTotals, type PosPaymentMethod, type PosQuote, type PosSale } from "../schemas/pos.schema";
import { posApi, type CatalogItem, type QuotePayload } from "../services/pos.api";
import { BatchItemMark } from "@/components/ui/batch-mark";

interface CartLine {
  item: CatalogItem;
  qty: number;
  rate: number;
  discount: number;
}

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Counter sale screen. Completing a sale takes the items out of the counter's
 * warehouse (stock ledger) and records the payment; a sale can be voided later,
 * which puts the items back.
 */
export function PosTerminalView() {
  const counters = useResource("pos-terminal-counters", posApi.terminalCounters);
  const [counterId, setCounterId] = useState("");
  const active = counters.data?.find((c) => c.id === counterId) ?? counters.data?.[0];

  return (
    <PageContainer full>
      <PageHead
        title="POS Terminal"
        subtitle={active ? `${active.name} · sells from ${active.warehouseName}` : "Sell at a counter."}
        actions={
          counters.data && counters.data.length > 0 ? (
            <SelectField
              label="Counter"
              className="min-w-56"
              value={active?.id ?? ""}
              onChange={(e) => setCounterId(e.target.value)}
              options={counters.data.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))}
            />
          ) : undefined
        }
      />
      {counters.error ? (
        <ErrorState message={counters.error.message} onRetry={counters.reload} />
      ) : !counters.data ? (
        <LoadingState label="Loading counters…" />
      ) : !active ? (
        <Card>
          <EmptyState title="No active counter" subtitle="Add a counter and the warehouse it sells from in POS Setup › Counter Setup.">
            <Link href={paths.setup} className={buttonClasses("accent", "sm", "mt-3")}>
              Open POS Setup
            </Link>
          </EmptyState>
        </Card>
      ) : (
        <Terminal key={active.id} counterId={active.id} counterName={active.name} secure={active.mode === "SECURE"} />
      )}
    </PageContainer>
  );
}

const deviceKey = (counterId: string) => `erp_pos_device_${counterId}`;

/** Activates this PC for a Secure counter with an activation key from Counter Setup. */
function ActivateDevice({ counterId, counterName, onActivated }: { counterId: string; counterName: string; onActivated: (token: string) => void }) {
  const toast = useToast();
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { deviceToken } = await posApi.activateDevice({ key, counterId, name });
      window.localStorage.setItem(deviceKey(counterId), deviceToken);
      toast.success(`This PC is activated for ${counterName}.`);
      onActivated(deviceToken);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <form onSubmit={submit} className="mx-auto flex max-w-md flex-col gap-3 p-6">
        <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
          <KeyRound className="size-4" /> Activate this PC
        </h2>
        <p className="text-sm text-ink-muted">
          {counterName} is a Secure counter: it sells only from activated PCs. Enter an activation key from POS Setup › Counter Setup › Activation Keys.
        </p>
        <TextField label="Activation key" required value={key} maxLength={60} autoComplete="off" onChange={(e) => setKey(e.target.value)} />
        <TextField label="PC name" required value={name} maxLength={100} placeholder="e.g. Front desk PC" onChange={(e) => setName(e.target.value)} />
        <Button type="submit" variant="primary" loading={busy}>
          Activate
        </Button>
      </form>
    </Card>
  );
}

function Terminal({ counterId, counterName, secure }: { counterId: string; counterName: string; secure: boolean }) {
  const [deviceToken, setDeviceToken] = useState<string | null>(() =>
    typeof window === "undefined" ? null : window.localStorage.getItem(deviceKey(counterId)),
  );
  if (secure && !deviceToken) return <ActivateDevice counterId={counterId} counterName={counterName} onActivated={setDeviceToken} />;
  return <TerminalScreen counterId={counterId} deviceToken={deviceToken} onDeviceRejected={() => setDeviceToken(null)} secure={secure} />;
}

function TerminalScreen({
  counterId,
  deviceToken,
  secure,
  onDeviceRejected,
}: {
  counterId: string;
  deviceToken: string | null;
  secure: boolean;
  onDeviceRejected: () => void;
}) {
  const toast = useToast();
  const catalog = useResource(`pos-catalog-${counterId}`, () => posApi.catalog(counterId));
  const sales = useResource(`pos-sales-${counterId}`, () => posApi.counterSales(counterId));
  const tables = useResource(`pos-tables-${counterId}`, () => posApi.tables(counterId));
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [customerMobile, setCustomerMobile] = useState("");
  const [tableRef, setTableRef] = useState("");
  const [discount, setDiscount] = useState("");
  const [vatPercent, setVatPercent] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>("CASH");
  const [paid, setPaid] = useState("");
  const [saving, setSaving] = useState(false);
  const [lastSale, setLastSale] = useState<PosSale | null>(null);
  const [voucherCode, setVoucherCode] = useState("");
  const [redeemPoints, setRedeemPoints] = useState("");
  const [redeemOtp, setRedeemOtp] = useState("");

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (catalog.data ?? []).filter((i) => !q || i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q) || i.category.toLowerCase().includes(q));
  }, [catalog.data, search]);

  // The server prices the cart (item master prices, offers, VAT setup, voucher, points).
  const quoteRequest: QuotePayload | null = useMemo(
    () =>
      cart.length === 0 || cart.some((l) => l.qty <= 0)
        ? null
        : {
            counterId,
            customerName: customerName.trim() || undefined,
            customerMobile: customerMobile.trim() || undefined,
            discount: Number(discount) || 0,
            vatPercent: Number(vatPercent) || 0,
            voucherCode: voucherCode.trim() || undefined,
            redeemPoints: Math.floor(Number(redeemPoints) || 0) || undefined,
            redeemOtp: redeemOtp.trim() || undefined,
            lines: cart.map((l) => ({ itemId: l.item.id, qty: l.qty, rate: l.rate, discount: l.discount })),
          },
    [cart, counterId, customerName, customerMobile, discount, vatPercent, voucherCode, redeemPoints, redeemOtp],
  );
  const quoteKey = quoteRequest ? JSON.stringify(quoteRequest) : "";
  const [quoteState, setQuoteState] = useState<{ key: string; quote: PosQuote | null; error: string | null }>({ key: "", quote: null, error: null });
  useEffect(() => {
    if (!quoteRequest) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      posApi
        .quote(quoteRequest)
        .then((quote) => alive && setQuoteState({ key: quoteKey, quote, error: null }))
        .catch((error: unknown) => alive && setQuoteState({ key: quoteKey, quote: null, error: errorMessage(error) }));
    }, 350);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [quoteKey, quoteRequest]);
  const quote = quoteState.key === quoteKey ? quoteState.quote : null;
  const quoteError = quoteState.key === quoteKey ? quoteState.error : null;
  const pricing = quoteRequest !== null && !quote && !quoteError;

  const local = saleTotals(cart, Number(discount) || 0, Number(vatPercent) || 0);
  const totals = quote
    ? { subtotal: quote.subtotal, vatAmount: quote.vatAmount, total: quote.total }
    : { subtotal: local.subtotal, vatAmount: local.vatAmount, total: local.total };
  const amountDue = quote ? quote.amountDue : totals.total;
  const paidAmount = paid === "" ? amountDue : Number(paid) || 0;
  const change = Math.max(0, Math.round((paidAmount - amountDue) * 100) / 100);
  const lineAmount = (itemId: string, fallback: number) => quote?.lines.find((x) => x.itemId === itemId)?.amount ?? fallback;
  const lineRate = (itemId: string, fallback: number) => quote?.lines.find((x) => x.itemId === itemId)?.rate ?? fallback;
  const inCart = (itemId: string) => cart.find((l) => l.item.id === itemId)?.qty ?? 0;

  const add = (item: CatalogItem) => {
    if (inCart(item.id) + 1 > item.inStock) {
      toast.error(`Only ${item.inStock} ${item.uom} of ${item.name} in stock.`);
      return;
    }
    setCart((all) =>
      all.some((l) => l.item.id === item.id)
        ? all.map((l) => (l.item.id === item.id ? { ...l, qty: l.qty + 1 } : l))
        : [...all, { item, qty: 1, rate: item.rate, discount: 0 }],
    );
  };
  const setLine = (itemId: string, patch: Partial<CartLine>) => setCart((all) => all.map((l) => (l.item.id === itemId ? { ...l, ...patch } : l)));

  const reset = () => {
    setCart([]);
    setCustomerName("");
    setCustomerMobile("");
    setTableRef("");
    setDiscount("");
    setPaid("");
    setVoucherCode("");
    setRedeemPoints("");
    setRedeemOtp("");
  };

  const complete = async () => {
    setSaving(true);
    try {
      const sale = await posApi.sell({
        counterId,
        customerName: customerName || undefined,
        customerMobile: customerMobile || undefined,
        tableRef: tableRef || undefined,
        discount: Number(discount) || 0,
        vatPercent: Number(vatPercent) || 0,
        paymentMethod,
        paidAmount,
        voucherCode: voucherCode.trim() || undefined,
        redeemPoints: Math.floor(Number(redeemPoints) || 0) || undefined,
        redeemOtp: redeemOtp.trim() || undefined,
        lines: cart.map((l) => ({ itemId: l.item.id, qty: l.qty, rate: l.rate, discount: l.discount })),
      }, secure ? deviceToken : null);
      toast.success(`${sale.number} completed. Change ${money(sale.changeAmount)}.`);
      setLastSale(sale);
      reset();
      catalog.reload();
      sales.reload();
    } catch (error) {
      const message = errorMessage(error);
      toast.error(message);
      // The PC was deactivated (or the counter became Secure): ask for activation again.
      if (secure && /not activated|activate this PC/i.test(message)) {
        window.localStorage.removeItem(`erp_pos_device_${counterId}`);
        onDeviceRejected();
      }
    } finally {
      setSaving(false);
    }
  };

  const voidSale = async (sale: PosSale) => {
    const reason = window.prompt(`Why is ${sale.number} voided?`);
    if (!reason) return;
    try {
      await posApi.voidSale(sale.id, reason);
      toast.success(`${sale.number} voided. Items are back in stock.`);
      catalog.reload();
      sales.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
      <Card className="xl:col-span-3">
        <div className="flex flex-col gap-3 p-4">
          <label className="relative">
            <span className="sr-only">Search items</span>
            <Search aria-hidden="true" className="pointer-events-none absolute top-2 left-2.5 size-4 text-ink-faint" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search item, code or category…"
              className={cn(CONTROL, "h-8 pl-8")}
            />
          </label>
          {catalog.error ? (
            <ErrorState message={catalog.error.message} onRetry={catalog.reload} />
          ) : !catalog.data ? (
            <LoadingState label="Loading items…" />
          ) : items.length === 0 ? (
            <EmptyState title="No items" subtitle="No active items match the search." />
          ) : (
            <div className="grid max-h-[60vh] grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3 lg:grid-cols-4">
              {items.map((item) => {
                const left = item.inStock - inCart(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={left <= 0}
                    onClick={() => add(item)}
                    className="flex flex-col items-start gap-0.5 rounded border border-line bg-surface p-2.5 text-left transition-colors hover:border-accent hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="line-clamp-2 text-sm font-semibold text-ink"><BatchItemMark itemId={item.id} />{item.name}</span>
                    <span className="text-xs text-ink-faint">
                      {item.code} · {item.category}
                    </span>
                    <span className="mt-1 text-sm font-bold text-ink tabular-nums">{money(item.rate)}</span>
                    <span className={cn("text-xs tabular-nums", left > 0 ? "text-ink-muted" : "text-danger")}>
                      {left > 0 ? `${left} ${item.uom} left` : "Out of stock"}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </Card>

      <Card className="xl:col-span-2">
        <div className="flex flex-col gap-3 p-4">
          <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
            <ShoppingCart className="size-4" /> Current sale
          </h2>
          {cart.length === 0 ? (
            <p className="rounded border border-dashed border-line p-4 text-center text-sm text-ink-faint">Tap an item to add it.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-xs text-ink-muted">
                <tr>
                  <th className="py-1 text-left font-semibold">Item</th>
                  <th className="w-28 py-1 text-center font-semibold">Qty</th>
                  <th className="w-20 py-1 text-right font-semibold">Disc.</th>
                  <th className="w-24 py-1 text-right font-semibold">Amount</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {cart.map((l) => (
                  <tr key={l.item.id} className="border-t border-line">
                    <td className="py-1.5">
                      <div className="font-medium text-ink"><BatchItemMark itemId={l.item.id} />{l.item.name}</div>
                      <div className="text-xs text-ink-faint">@ {money(lineRate(l.item.id, l.rate))}</div>
                    </td>
                    <td className="py-1.5">
                      <div className="flex items-center justify-center gap-1">
                        <Button variant="ghost" size="icon" aria-label="Less" onClick={() => setLine(l.item.id, { qty: Math.max(1, l.qty - 1) })}>
                          <Minus className="size-3.5" />
                        </Button>
                        <input
                          aria-label={`Quantity of ${l.item.name}`}
                          type="number"
                          min={0}
                          step="any"
                          value={l.qty}
                          onChange={(e) => setLine(l.item.id, { qty: Math.min(l.item.inStock, Math.max(0, Number(e.target.value) || 0)) })}
                          className={cn(CONTROL, "h-7 w-12 px-1 text-center")}
                        />
                        <Button variant="ghost" size="icon" aria-label="More" disabled={l.qty + 1 > l.item.inStock} onClick={() => setLine(l.item.id, { qty: l.qty + 1 })}>
                          <Plus className="size-3.5" />
                        </Button>
                      </div>
                    </td>
                    <td className="py-1.5">
                      <input
                        aria-label={`Discount on ${l.item.name}`}
                        type="number"
                        min={0}
                        step="any"
                        value={l.discount || ""}
                        onChange={(e) => setLine(l.item.id, { discount: Math.max(0, Number(e.target.value) || 0) })}
                        className={cn(CONTROL, "h-7 text-right")}
                      />
                    </td>
                    <td className="py-1.5 text-right font-semibold tabular-nums">{money(lineAmount(l.item.id, Math.max(0, l.qty * l.rate - l.discount)))}</td>
                    <td className="py-1.5 text-right">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Remove"
                        onClick={() => {
                          setCart(cart.filter((x) => x.item.id !== l.item.id));
                          void posApi.log({ counterId, type: "DELETE_ITEM", itemId: l.item.id, itemName: l.item.name, qty: l.qty, amount: lineAmount(l.item.id, Math.max(0, l.qty * l.rate - l.discount)), customer: customerName.trim() || customerMobile.trim() || undefined });
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div className="grid grid-cols-2 gap-2">
            <TextField label="Customer" value={customerName} maxLength={150} onChange={(e) => setCustomerName(e.target.value)} />
            <TextField label="Mobile" value={customerMobile} maxLength={30} onChange={(e) => setCustomerMobile(e.target.value)} />
            <TextField
              label="Table / reference"
              value={tableRef}
              maxLength={100}
              list={`pos-tables-${counterId}`}
              onChange={(e) => setTableRef(e.target.value)}
            />
            <datalist id={`pos-tables-${counterId}`}>
              {(tables.data ?? []).map((t) => (
                <option key={t.id} value={t.tableName}>
                  {`${t.floorName} · ${t.capacity} seats · ${t.status}`}
                </option>
              ))}
            </datalist>
            <TextField label="Invoice discount" type="number" min={0} step="any" value={discount} onChange={(e) => setDiscount(e.target.value)} />
            <TextField
              label={quote?.vatFromSetup ? "VAT % (Sales Setup)" : "VAT %"}
              type="number"
              min={0}
              max={100}
              step="any"
              value={quote?.vatFromSetup ? String(quote.vatPercent) : vatPercent}
              disabled={!!quote?.vatFromSetup}
              onChange={(e) => setVatPercent(e.target.value)}
            />
            <TextField label="Voucher code" value={voucherCode} maxLength={60} onChange={(e) => setVoucherCode(e.target.value)} />
            <TextField
              label={quote?.pointsBalance != null ? `Redeem points (has ${quote.pointsBalance})` : "Redeem points"}
              type="number"
              min={0}
              step={1}
              value={redeemPoints}
              onChange={(e) => setRedeemPoints(e.target.value)}
            />
            {Number(redeemPoints) > 0 && (
              <TextField label="Redeem OTP" value={redeemOtp} maxLength={12} inputMode="numeric" onChange={(e) => setRedeemOtp(e.target.value)} />
            )}
            <SelectField
              label="Payment"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PosPaymentMethod)}
              options={POS_PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_LABELS[m] }))}
            />
          </div>

          <dl className="grid grid-cols-2 gap-y-1 rounded bg-canvas p-3 text-sm">
            <dt className="text-ink-muted">Subtotal</dt>
            <dd className="text-right tabular-nums">{money(totals.subtotal)}</dd>
            {(quote?.promotions ?? [])
              .filter((p) => p.kind === "PRODUCT_DISCOUNT")
              .map((p) => (
                <PromoRow key={`p-${p.recordId}`} label={`Offer: ${p.name}`} value={`(−${money(p.amount)} in prices)`} />
              ))}
            {quote && quote.specialDiscount > 0 && (
              <PromoRow
                label={`Special: ${quote.promotions.find((p) => p.kind === "SPECIAL_DISCOUNT")?.name ?? "discount"}`}
                value={`−${money(quote.specialDiscount)}`}
              />
            )}
            <dt className="text-ink-muted">Discount</dt>
            <dd className="text-right tabular-nums">−{money(quote ? quote.manualDiscount : Number(discount) || 0)}</dd>
            <dt className="text-ink-muted">VAT{quote ? ` (${quote.vatPercent}%)` : ""}</dt>
            <dd className="text-right tabular-nums">{money(totals.vatAmount)}</dd>
            {(quote?.promotions ?? [])
              .filter((p) => p.kind === "VAT_DISCOUNT")
              .map((p) => (
                <PromoRow key={`v-${p.recordId}`} label={p.name} value={`(VAT saved ${money(p.amount)})`} />
              ))}
            <dt className="font-bold text-ink">Total</dt>
            <dd className="text-right text-lg font-bold tabular-nums">{money(totals.total)}</dd>
            {quote && quote.voucherAmount > 0 && <PromoRow label={`Voucher ${voucherCode.trim()}`} value={`−${money(quote.voucherAmount)}`} />}
            {quote && quote.pointsAmount > 0 && <PromoRow label={`${quote.pointsRedeemed} points`} value={`−${money(quote.pointsAmount)}`} />}
            {quote && (quote.voucherAmount > 0 || quote.pointsAmount > 0) && (
              <>
                <dt className="font-bold text-ink">To pay</dt>
                <dd className="text-right text-lg font-bold tabular-nums">{money(quote.amountDue)}</dd>
              </>
            )}
            {quote && quote.pointsEarned > 0 && <PromoRow label="Points earned" value={String(quote.pointsEarned)} />}
          </dl>
          {quoteError && (
            <p role="alert" className="rounded border border-danger/40 bg-danger/5 px-3 py-2 text-xs text-danger">
              {quoteError}
            </p>
          )}
          <div className="grid grid-cols-2 items-end gap-2">
            <TextField
              label="Received"
              type="number"
              min={0}
              step="any"
              placeholder={money(amountDue)}
              value={paid}
              onChange={(e) => setPaid(e.target.value)}
            />
            <div className="pb-1.5 text-right text-sm">
              Change <span className="font-bold tabular-nums">{money(change)}</span>
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              onClick={() => {
                void posApi.log({
                  counterId,
                  type: "SALES_PAGE_CLEAR",
                  qty: cart.reduce((t, l) => t + l.qty, 0),
                  amount: amountDue,
                  customer: customerName.trim() || customerMobile.trim() || undefined,
                });
                reset();
              }}
              disabled={saving || cart.length === 0}
            >
              Clear
            </Button>
            <Button
              variant="primary"
              className="flex-1"
              loading={saving}
              disabled={cart.length === 0 || cart.some((l) => l.qty <= 0) || pricing || !!quoteError || paidAmount + 0.005 < amountDue}
              onClick={complete}
            >
              {pricing ? "Pricing…" : `Complete sale · ${money(amountDue)}`}
            </Button>
          </div>
          {lastSale && (
            <p className="text-xs text-ink-muted">
              Last sale {lastSale.number}: {money(lastSale.total)} by {PAYMENT_LABELS[lastSale.paymentMethod]}, change {money(lastSale.changeAmount)}.
            </p>
          )}
        </div>
      </Card>

      <Card className="xl:col-span-5">
        <div className="p-4">
          <h2 className="mb-2 text-sm font-bold text-ink">Today at this counter</h2>
          {sales.error ? (
            <ErrorState message={sales.error.message} onRetry={sales.reload} />
          ) : !sales.data ? (
            <LoadingState label="Loading sales…" />
          ) : sales.data.length === 0 ? (
            <p className="text-sm text-ink-faint">No sales yet today.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-ink-muted">
                  <tr>
                    <th className="py-1 text-left font-semibold">Invoice</th>
                    <th className="py-1 text-left font-semibold">Time</th>
                    <th className="py-1 text-left font-semibold">Customer</th>
                    <th className="py-1 text-left font-semibold">Payment</th>
                    <th className="py-1 text-right font-semibold">Total</th>
                    <th className="py-1 text-left font-semibold">Status</th>
                    <th className="w-20" />
                  </tr>
                </thead>
                <tbody>
                  {sales.data.map((s) => (
                    <tr key={s.id} className="border-t border-line">
                      <td className="py-1.5 font-mono">{s.number}</td>
                      <td className="py-1.5">{new Date(s.soldAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</td>
                      <td className="py-1.5">{s.customerName || "Walk-in"}</td>
                      <td className="py-1.5">{PAYMENT_LABELS[s.paymentMethod]}</td>
                      <td className="py-1.5 text-right tabular-nums">{money(s.total)}</td>
                      <td className={cn("py-1.5", s.status === "VOIDED" && "text-danger")}>{s.status === "VOIDED" ? `Voided (${s.voidReason})` : "Paid"}</td>
                      <td className="py-1.5 text-right">
                        {s.status === "COMPLETED" && (
                          <Button size="sm" variant="ghost" onClick={() => voidSale(s)}>
                            <Undo2 /> Void
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

function PromoRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="truncate text-xs text-success">{label}</dt>
      <dd className="text-right text-xs tabular-nums text-success">{value}</dd>
    </>
  );
}
