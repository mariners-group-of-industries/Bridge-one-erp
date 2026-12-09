"use client";

import {
  Banknote,
  ChefHat,
  ChevronDown,
  ChevronUp,
  Clock,
  KeyRound,
  LayoutGrid,
  Minus,
  PauseCircle,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { BatchItemMark } from "@/components/ui/batch-mark";
import { Button, buttonClasses } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { CONTROL, SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { printPosKot, printPosReceipt } from "../lib/pos-print";
import { paths } from "../paths";
import {
  ORDER_TYPE_LABELS,
  POS_ORDER_TYPES,
  type PosOrderDto,
  type PosOrderLineDto,
  type PosOrderType,
  type PosSessionDto,
  type PosTableStatus,
} from "../schemas/pos-orders.schema";
import { PAYMENT_LABELS, POS_PAYMENT_METHODS, saleTotals, type PosCounter, type PosPaymentMethod, type PosQuote, type PosSale } from "../schemas/pos.schema";
import { posOrdersApi } from "../services/pos-orders.api";
import { posApi, type CatalogItem, type QuotePayload } from "../services/pos.api";

interface CartLine {
  item: CatalogItem;
  qty: number;
  rate: number;
  discount: number;
  note: string;
}

const QUICK_CASH_NOTES = [50, 100, 200, 500, 1000] as const;
const AUTO_PRINT_KEY = "erp_pos_auto_print_receipt";

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const taka = (n: number) => `৳${money(n)}`;

function minsAgo(iso: string | null): number {
  if (!iso) return 0;
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
}

const KITCHEN_BADGE: Record<string, string> = {
  QUEUED: "bg-control text-ink-muted",
  PREPARING: "bg-warning/15 text-warning",
  READY: "bg-success/15 text-success",
  SERVED: "bg-control text-ink-faint",
  CANCELLED: "bg-danger/15 text-danger",
};

/**
 * Restaurant & Counter POS Terminal.
 * Supports quick counter checkout, Dine-in / Pick-up / Delivery orders, visual Floor & Table map,
 * Kitchen KOT dispatch, Hold/Recall orders, Cash Shift open/close, and 80mm thermal printing.
 */
export function PosTerminalView() {
  const counters = useResource("pos-terminal-counters", posApi.terminalCounters);
  const [counterId, setCounterId] = useState("");
  const active = counters.data?.find((c) => c.id === counterId) ?? counters.data?.[0];

  return (
    <PageContainer full>
      <PageHead
        title="POS Terminal"
        subtitle={active ? `${active.name} · ${active.warehouseName}` : "Restaurant & counter billing."}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href={paths.kitchen} className={buttonClasses("secondary", "sm")}>
              <ChefHat className="size-3.5" /> Kitchen (KDS)
            </Link>
            <Link href={paths.orders} className={buttonClasses("secondary", "sm")}>
              <UtensilsCrossed className="size-3.5" /> Orders
            </Link>
            <Link href={paths.sessions} className={buttonClasses("secondary", "sm")}>
              <Clock className="size-3.5" /> Sessions
            </Link>
            {counters.data && counters.data.length > 1 && (
              <SelectField
                label="Counter"
                className="min-w-48"
                value={active?.id ?? ""}
                onChange={(e) => setCounterId(e.target.value)}
                options={counters.data.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))}
              />
            )}
          </div>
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
        <Terminal key={active.id} counter={active} />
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

function Terminal({ counter }: { counter: PosCounter }) {
  const secure = counter.mode === "SECURE";
  const [deviceToken, setDeviceToken] = useState<string | null>(() =>
    typeof window === "undefined" ? null : window.localStorage.getItem(deviceKey(counter.id)),
  );
  if (secure && !deviceToken) return <ActivateDevice counterId={counter.id} counterName={counter.name} onActivated={setDeviceToken} />;
  return <TerminalScreen counter={counter} deviceToken={deviceToken} onDeviceRejected={() => setDeviceToken(null)} />;
}

function TerminalScreen({
  counter,
  deviceToken,
  onDeviceRejected,
}: {
  counter: PosCounter;
  deviceToken: string | null;
  onDeviceRejected: () => void;
}) {
  const counterId = counter.id;
  const secure = counter.mode === "SECURE";
  const toast = useToast();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const catalog = useResource(`pos-catalog-${counterId}`, () => posApi.catalog(counterId));
  const sales = useResource(`pos-sales-${counterId}`, () => posApi.counterSales(counterId));
  const floor = useResource(`pos-floor-${counterId}`, () => posOrdersApi.floor(counterId));
  const runningOrders = useResource(`pos-running-${counterId}`, () => posOrdersApi.orders({ counterId, status: "OPEN,HELD,BILLING" }));
  const session = useResource(`pos-session-${counterId}`, () => posOrdersApi.currentSession(counterId));

  // Left pane mode & filters
  const [leftTab, setLeftTab] = useState<"menu" | "tables" | "orders">("menu");
  const [search, setSearch] = useState("");
  const [activeCategory, setActiveCategory] = useState("ALL");
  const [activeFloor, setActiveFloor] = useState("ALL");

  // Active order (when editing/recalling a Dine-in / Running / Held order)
  const [activeOrder, setActiveOrder] = useState<PosOrderDto | null>(null);
  const [orderType, setOrderType] = useState<PosOrderType>("DINE_IN");
  const [selectedTables, setSelectedTables] = useState<{ id: string; name: string }[]>([]);
  const [guestCount, setGuestCount] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");

  // Cart & billing fields
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [customerMobile, setCustomerMobile] = useState("");
  const [discount, setDiscount] = useState("");
  const [vatPercent, setVatPercent] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>("CASH");
  const [paid, setPaid] = useState("");
  const [voucherCode, setVoucherCode] = useState("");
  const [redeemPoints, setRedeemPoints] = useState("");
  const [redeemOtp, setRedeemOtp] = useState("");
  const [extrasOpen, setExtrasOpen] = useState(false);

  // Action states & dialogs
  const [saving, setSaving] = useState(false);
  const [sendingKot, setSendingKot] = useState(false);
  const [holding, setHolding] = useState(false);
  const [lastSale, setLastSale] = useState<PosSale | null>(null);
  const [autoPrint, setAutoPrint] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(AUTO_PRINT_KEY) === "1";
  });

  // Shift open/close dialog
  const [shiftModal, setShiftModal] = useState<"open" | "close" | null>(null);
  const [shiftCash, setShiftCash] = useState("");
  const [shiftNote, setShiftNote] = useState("");
  const [shiftBusy, setShiftBusy] = useState(false);

  // Void sale dialog
  const [voidTarget, setVoidTarget] = useState<PosSale | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidBusy, setVoidBusy] = useState(false);

  // Keyboard shortcut: "/" focuses search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
        e.preventDefault();
        setLeftTab("menu");
        window.setTimeout(() => searchInputRef.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const toggleAutoPrint = (next: boolean) => {
    setAutoPrint(next);
    try {
      window.localStorage.setItem(AUTO_PRINT_KEY, next ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  // Catalog categories sorted cleanly
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const i of catalog.data ?? []) {
      counts.set(i.category, (counts.get(i.category) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [catalog.data]);

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (catalog.data ?? []).filter((i) => {
      if (activeCategory !== "ALL" && i.category !== activeCategory) return false;
      if (!q) return true;
      return i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q) || i.category.toLowerCase().includes(q);
    });
  }, [catalog.data, search, activeCategory]);

  // Floors list from live floor status
  const floors = useMemo(() => {
    const names = new Set<string>();
    for (const t of floor.data ?? []) names.add(t.floorName);
    return [...names];
  }, [floor.data]);

  const visibleTables = useMemo(
    () => (floor.data ?? []).filter((t) => activeFloor === "ALL" || t.floorName === activeFloor),
    [floor.data, activeFloor],
  );

  // Sent kitchen lines on the currently loaded order (read-only)
  const sentOrderLines: PosOrderLineDto[] = useMemo(
    () => (activeOrder?.lines ?? []).filter((l) => l.ticketId !== null),
    [activeOrder],
  );

  // Combined lines for quoting the full bill (sent lines + unsent cart lines)
  const allBillLines = useMemo(() => {
    const list: { itemId: string; qty: number; rate: number; discount: number }[] = [];
    for (const l of sentOrderLines) {
      list.push({ itemId: l.itemId, qty: l.qty, rate: l.rate, discount: 0 });
    }
    for (const l of cart) {
      if (l.qty > 0) list.push({ itemId: l.item.id, qty: l.qty, rate: l.rate, discount: l.discount });
    }
    return list;
  }, [sentOrderLines, cart]);

  const quoteRequest: QuotePayload | null = useMemo(
    () =>
      allBillLines.length === 0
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
            lines: allBillLines,
          },
    [allBillLines, counterId, customerName, customerMobile, discount, vatPercent, voucherCode, redeemPoints, redeemOtp],
  );
  const quoteKey = quoteRequest ? JSON.stringify(quoteRequest) : "";
  const [quoteState, setQuoteState] = useState<{ key: string; quote: PosQuote | null; error: string | null }>({ key: "", quote: null, error: null });
  useEffect(() => {
    if (!quoteRequest) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      posApi
        .quote(quoteRequest)
        .then((q) => alive && setQuoteState({ key: quoteKey, quote: q, error: null }))
        .catch((error: unknown) => alive && setQuoteState({ key: quoteKey, quote: null, error: errorMessage(error) }));
    }, 300);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [quoteKey, quoteRequest]);

  const quote = quoteState.key === quoteKey ? quoteState.quote : null;
  const quoteError = quoteState.key === quoteKey ? quoteState.error : null;
  const pricing = quoteRequest !== null && !quote && !quoteError;

  const local = saleTotals(allBillLines, Number(discount) || 0, Number(vatPercent) || 0);
  const totals = quote
    ? { subtotal: quote.subtotal, vatAmount: quote.vatAmount, total: quote.total }
    : { subtotal: local.subtotal, vatAmount: local.vatAmount, total: local.total };
  const amountDue = quote ? quote.amountDue : totals.total;
  const paidAmount = paid === "" ? amountDue : Number(paid) || 0;
  const change = Math.max(0, Math.round((paidAmount - amountDue) * 100) / 100);
  const lineAmount = (itemId: string, fallback: number) => quote?.lines.find((x) => x.itemId === itemId)?.amount ?? fallback;
  const lineRate = (itemId: string, fallback: number) => quote?.lines.find((x) => x.itemId === itemId)?.rate ?? fallback;

  const inCart = (itemId: string) => cart.find((l) => l.item.id === itemId)?.qty ?? 0;
  const totalItemQty = sentOrderLines.reduce((t, l) => t + l.qty, 0) + cart.reduce((t, l) => t + l.qty, 0);

  const reloadAll = useCallback(() => {
    catalog.reload();
    sales.reload();
    floor.reload();
    runningOrders.reload();
    session.reload();
  }, [catalog, sales, floor, runningOrders, session]);

  const handleDeviceError = (message: string) => {
    if (secure && /not activated|activate this PC/i.test(message)) {
      window.localStorage.removeItem(deviceKey(counterId));
      onDeviceRejected();
    }
  };

  const add = (item: CatalogItem) => {
    const unlimited = !!item.isService;
    if (!unlimited && inCart(item.id) + 1 > item.inStock) {
      toast.error(`Only ${item.inStock} ${item.uom} of ${item.name} in stock.`);
      return;
    }
    setCart((all) =>
      all.some((l) => l.item.id === item.id)
        ? all.map((l) => (l.item.id === item.id ? { ...l, qty: l.qty + 1 } : l))
        : [...all, { item, qty: 1, rate: item.rate, discount: 0, note: "" }],
    );
  };

  const setLine = (itemId: string, patch: Partial<CartLine>) =>
    setCart((all) => all.map((l) => (l.item.id === itemId ? { ...l, ...patch } : l)));

  const reset = () => {
    setActiveOrder(null);
    setOrderType("DINE_IN");
    setSelectedTables([]);
    setGuestCount("");
    setDeliveryAddress("");
    setCart([]);
    setCustomerName("");
    setCustomerMobile("");
    setDiscount("");
    setPaid("");
    setVoucherCode("");
    setRedeemPoints("");
    setRedeemOtp("");
  };

  /** Loads a running or held order into the right-hand cart for adding items, sending KOT, or billing. */
  const loadOrder = useCallback(
    async (orderId: string) => {
      try {
        const order = await posOrdersApi.order(orderId);
        setActiveOrder(order);
        setOrderType(order.orderType);
        setSelectedTables(order.tables ?? []);
        setGuestCount(order.guestCount ? String(order.guestCount) : "");
        setDeliveryAddress(order.deliveryAddress ?? "");
        setCustomerName(order.customerName ?? "");
        setCustomerMobile(order.customerMobile ?? "");
        setDiscount("");
        setPaid("");
        // Populate unsent pending lines into cart
        const catalogById = new Map((catalog.data ?? []).map((c) => [c.id, c]));
        const pendingCart: CartLine[] = order.lines
          .filter((l) => l.ticketId === null)
          .map((l) => ({
            item: catalogById.get(l.itemId) ?? {
              id: l.itemId,
              code: l.itemCode,
              name: l.itemName,
              uom: "pcs",
              category: l.category,
              rate: l.rate,
              isService: true,
              inStock: 999_999,
            },
            qty: l.qty,
            rate: l.rate,
            discount: 0,
            note: l.note ?? "",
          }));
        setCart(pendingCart);
        setLeftTab("menu");
      } catch (error) {
        toast.error(errorMessage(error));
      }
    },
    [catalog.data, toast],
  );

  const onTableClick = (table: PosTableStatus) => {
    if (table.orderId) {
      void loadOrder(table.orderId);
      return;
    }
    setOrderType("DINE_IN");
    setSelectedTables((prev) =>
      prev.some((t) => t.id === table.id)
        ? prev.filter((t) => t.id !== table.id)
        : [...prev, { id: table.id, name: table.tableName }],
    );
    setLeftTab("menu");
  };

  /** Sends items to kitchen (KOT) or saves as a held order. */
  const saveOrder = async (mode: "kot" | "hold") => {
    if (mode === "kot" && cart.length === 0) {
      toast.error("Add new items before sending to kitchen.");
      return;
    }
    if (allBillLines.length === 0) {
      toast.error("Add at least one item first.");
      return;
    }
    const setBusy = mode === "kot" ? setSendingKot : setHolding;
    setBusy(true);
    try {
      const pendingPayload = cart.map((l) => ({
        itemId: l.item.id,
        qty: l.qty,
        note: l.note.trim() || null,
      }));
      const kotLinesSnapshot = cart.map((l) => ({
        itemName: l.item.name,
        qty: l.qty,
        note: l.note.trim() || null,
      }));
      const token = secure ? deviceToken : null;
      let saved: PosOrderDto;
      if (activeOrder) {
        saved = await posOrdersApi.updateOrder(
          activeOrder.id,
          {
            orderType,
            tables: orderType === "DINE_IN" ? selectedTables : [],
            guestCount: guestCount ? Number(guestCount) : null,
            customerName: customerName.trim() || null,
            customerMobile: customerMobile.trim() || null,
            deliveryAddress: orderType === "DELIVERY" ? deliveryAddress.trim() || null : null,
            pendingLines: pendingPayload,
            hold: mode === "hold",
            sendToKitchen: mode === "kot",
          },
          token,
        );
      } else {
        saved = await posOrdersApi.createOrder(
          {
            counterId,
            orderType,
            tables: orderType === "DINE_IN" ? selectedTables : [],
            guestCount: guestCount ? Number(guestCount) : null,
            customerName: customerName.trim() || null,
            customerMobile: customerMobile.trim() || null,
            deliveryAddress: orderType === "DELIVERY" ? deliveryAddress.trim() || null : null,
            lines: pendingPayload,
            hold: mode === "hold",
            sendToKitchen: mode === "kot",
          },
          token,
        );
      }

      if (mode === "kot") {
        const latestTicketNo = saved.lines.find((l) => l.ticketNumber)?.ticketNumber ?? saved.number;
        toast.success(`KOT sent to kitchen for ${saved.tableRef ? `Table ${saved.tableRef}` : saved.number}.`);
        if (autoPrint && kotLinesSnapshot.length > 0) {
          printPosKot({
            number: latestTicketNo,
            orderNumber: saved.number,
            orderType: ORDER_TYPE_LABELS[saved.orderType],
            tableRef: saved.tableRef,
            customerName: saved.customerName,
            counterName: counter.name,
            createdBy: saved.createdBy,
            createdAt: new Date().toISOString(),
            lines: kotLinesSnapshot,
          });
        }
        reset();
      } else {
        toast.success(`Order ${saved.number} put on hold.`);
        reset();
      }
      reloadAll();
    } catch (error) {
      const msg = errorMessage(error);
      toast.error(msg);
      handleDeviceError(msg);
    } finally {
      setBusy(false);
    }
  };

  /** Completes direct counter sale OR settles an active running/held order. */
  const complete = async () => {
    setSaving(true);
    try {
      const token = secure ? deviceToken : null;
      let sale: PosSale;
      if (activeOrder) {
        // Persist any unsent cart items onto the order before billing so nothing is missed.
        if (cart.length > 0) {
          await posOrdersApi.updateOrder(
            activeOrder.id,
            {
              orderType,
              tables: orderType === "DINE_IN" ? selectedTables : [],
              guestCount: guestCount ? Number(guestCount) : null,
              customerName: customerName.trim() || null,
              customerMobile: customerMobile.trim() || null,
              pendingLines: cart.map((l) => ({ itemId: l.item.id, qty: l.qty, note: l.note.trim() || null })),
              hold: false,
              sendToKitchen: false,
            },
            token,
          );
        }
        const billed = await posOrdersApi.billOrder(
          activeOrder.id,
          {
            discount: Number(discount) || 0,
            vatPercent: Number(vatPercent) || 0,
            paymentMethod,
            paidAmount,
            voucherCode: voucherCode.trim() || null,
            redeemPoints: Math.floor(Number(redeemPoints) || 0) || undefined,
            redeemOtp: redeemOtp.trim() || null,
            customerName: customerName.trim() || null,
            customerMobile: customerMobile.trim() || null,
          },
          token,
        );
        sale = billed.sale;
      } else {
        const tableSummary =
          orderType === "DINE_IN" && selectedTables.length > 0
            ? selectedTables.map((t) => t.name).join(", ")
            : ORDER_TYPE_LABELS[orderType];
        sale = await posApi.sell(
          {
            counterId,
            customerName: customerName.trim() || undefined,
            customerMobile: customerMobile.trim() || undefined,
            tableRef: tableSummary,
            discount: Number(discount) || 0,
            vatPercent: Number(vatPercent) || 0,
            paymentMethod,
            paidAmount,
            voucherCode: voucherCode.trim() || undefined,
            redeemPoints: Math.floor(Number(redeemPoints) || 0) || undefined,
            redeemOtp: redeemOtp.trim() || undefined,
            lines: cart.map((l) => ({ itemId: l.item.id, qty: l.qty, rate: l.rate, discount: l.discount })),
          },
          token,
        );
      }

      toast.success(`${sale.number} completed · ${taka(sale.total)}${sale.changeAmount > 0 ? ` · Change ${taka(sale.changeAmount)}` : ""}`);
      setLastSale(sale);
      if (autoPrint) {
        printPosReceipt(sale, { counterName: counter.name, footer: counter.receiptMessage });
      }
      reset();
      reloadAll();
    } catch (error) {
      const msg = errorMessage(error);
      toast.error(msg);
      handleDeviceError(msg);
    } finally {
      setSaving(false);
    }
  };

  const submitShift = async (e: FormEvent) => {
    e.preventDefault();
    if (!shiftModal) return;
    setShiftBusy(true);
    try {
      const amount = Math.max(0, Number(shiftCash) || 0);
      const token = secure ? deviceToken : null;
      if (shiftModal === "open") {
        const opened = await posOrdersApi.openSession({ counterId, openingCash: amount, openingNote: shiftNote.trim() || undefined }, token);
        toast.success(`Shift ${opened.number} opened with ${taka(opened.openingCash)} float.`);
      } else {
        const closed = await posOrdersApi.closeSession({ counterId, closingCash: amount, closingNote: shiftNote.trim() || undefined }, token);
        toast.success(`Shift ${closed.number} closed. Variance: ${taka(closed.variance ?? 0)}.`);
      }
      setShiftModal(null);
      setShiftCash("");
      setShiftNote("");
      session.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setShiftBusy(false);
    }
  };

  const confirmVoid = async (e: FormEvent) => {
    e.preventDefault();
    if (!voidTarget || !voidReason.trim()) return;
    setVoidBusy(true);
    try {
      await posApi.voidSale(voidTarget.id, voidReason.trim());
      toast.success(`${voidTarget.number} voided.`);
      setVoidTarget(null);
      setVoidReason("");
      reloadAll();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setVoidBusy(false);
    }
  };

  const activeSession: PosSessionDto | null = session.data ?? null;
  const occupiedCount = (floor.data ?? []).filter((t) => t.state === "OCCUPIED" || t.state === "READY").length;
  const totalTablesCount = (floor.data ?? []).length;
  const openOrdersList = runningOrders.data ?? [];
  const hasExtras = Boolean(discount || voucherCode || redeemPoints || Number(vatPercent) > 0);

  return (
    <div className="flex flex-col gap-3">
      {/* Compact Shift & Live Counter Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-surface px-3.5 py-2 shadow-2xs">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {activeSession ? (
            <>
              <span className="inline-flex items-center gap-1.5 font-semibold text-success">
                <span className="size-2 rounded-full bg-success" aria-hidden="true" />
                Shift {activeSession.number} Open
              </span>
              <span className="text-ink-muted">
                Sales: <strong className="text-ink tabular-nums">{activeSession.totals.saleCount}</strong> ({taka(activeSession.totals.salesTotal)})
              </span>
              <span className="text-ink-muted">
                Cash: <strong className="text-ink tabular-nums">{taka(activeSession.openingCash + activeSession.totals.byMethod.CASH)}</strong>
              </span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-medium text-warning">
              <span className="size-2 rounded-full bg-warning" aria-hidden="true" />
              No active cash shift open
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-line bg-control px-2.5 py-1 text-xs text-ink-muted">
            <input
              type="checkbox"
              checked={autoPrint}
              onChange={(e) => toggleAutoPrint(e.target.checked)}
              className="size-3.5 accent-(--accent-strong)"
            />
            Auto-print 80mm
          </label>
          <Button variant="ghost" size="sm" onClick={reloadAll} title="Refresh menu, tables & orders">
            <RefreshCw className="size-3.5" /> Refresh
          </Button>
          {activeSession ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setShiftCash(String(Math.round((activeSession.openingCash + activeSession.totals.byMethod.CASH) * 100) / 100));
                setShiftNote("");
                setShiftModal("close");
              }}
            >
              <Banknote className="size-3.5" /> Close Shift
            </Button>
          ) : (
            <Button
              variant="accent"
              size="sm"
              onClick={() => {
                setShiftCash("0");
                setShiftNote("");
                setShiftModal("open");
              }}
            >
              <Banknote className="size-3.5" /> Open Shift
            </Button>
          )}
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* LEFT PANE: Menu / Floor Map / Running Orders */}
        <Card className="xl:col-span-7">
          <div className="flex flex-col gap-3 p-4">
            {/* View Switcher Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
              <div className="inline-flex rounded border border-line bg-canvas p-0.5">
                <button
                  type="button"
                  onClick={() => setLeftTab("menu")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold transition-colors",
                    leftTab === "menu" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                  )}
                >
                  <UtensilsCrossed className="size-3.5" /> Menu ({catalog.data?.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setLeftTab("tables")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold transition-colors",
                    leftTab === "tables" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                  )}
                >
                  <LayoutGrid className="size-3.5" /> Floor & Tables
                  {totalTablesCount > 0 && (
                    <span className="rounded bg-control px-1.5 py-px text-[11px] tabular-nums">
                      {occupiedCount}/{totalTablesCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setLeftTab("orders")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold transition-colors",
                    leftTab === "orders" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                  )}
                >
                  <Receipt className="size-3.5" /> Running & Held
                  {openOrdersList.length > 0 && (
                    <span className="rounded bg-accent-soft px-1.5 py-px text-[11px] font-bold text-accent-strong tabular-nums">
                      {openOrdersList.length}
                    </span>
                  )}
                </button>
              </div>

              {leftTab === "menu" && (
                <label className="relative min-w-56 flex-1 sm:max-w-xs">
                  <span className="sr-only">Search menu items</span>
                  <Search aria-hidden="true" className="pointer-events-none absolute top-2 left-2.5 size-4 text-ink-faint" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setSearch("");
                    }}
                    placeholder="Search dish or code… (/)"
                    className={cn(CONTROL, "h-8 pl-8 pr-2")}
                  />
                </label>
              )}
            </div>

            {/* TAB 1: MENU GRID */}
            {leftTab === "menu" && (
              <>
                {categories.length > 1 && (
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    <button
                      type="button"
                      onClick={() => setActiveCategory("ALL")}
                      className={cn(
                        "shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                        activeCategory === "ALL"
                          ? "border-accent bg-accent-soft text-accent-strong"
                          : "border-line bg-surface text-ink-muted hover:text-ink",
                      )}
                    >
                      All ({catalog.data?.length ?? 0})
                    </button>
                    {categories.map(([cat, count]) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setActiveCategory(cat)}
                        className={cn(
                          "shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                          activeCategory === cat
                            ? "border-accent bg-accent-soft text-accent-strong"
                            : "border-line bg-surface text-ink-muted hover:text-ink",
                        )}
                      >
                        {cat} ({count})
                      </button>
                    ))}
                  </div>
                )}

                {catalog.error ? (
                  <ErrorState message={catalog.error.message} onRetry={catalog.reload} />
                ) : !catalog.data ? (
                  <LoadingState label="Loading menu…" />
                ) : items.length === 0 ? (
                  <EmptyState title="No dishes match" subtitle="Try another search or switch category." />
                ) : (
                  <div className="grid max-h-[62vh] grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3 lg:grid-cols-4">
                    {items.map((item) => {
                      const qtySelected = inCart(item.id);
                      const unlimited = !!item.isService;
                      const left = unlimited ? 999_999 : item.inStock - qtySelected;
                      const out = !unlimited && left <= 0;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={out}
                          onClick={() => add(item)}
                          className={cn(
                            "relative flex flex-col justify-between gap-1.5 rounded border p-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                            qtySelected > 0
                              ? "border-accent bg-accent-soft/60"
                              : "border-line bg-surface hover:border-accent hover:bg-accent-soft/30",
                          )}
                        >
                          {qtySelected > 0 && (
                            <span className="absolute top-2 right-2 inline-flex min-w-5 items-center justify-center rounded-full bg-accent-strong px-1.5 py-px text-[11px] font-bold text-white tabular-nums">
                              {qtySelected}
                            </span>
                          )}
                          <div className="pr-5">
                            <span className="line-clamp-2 text-[13px] font-semibold leading-snug text-ink">
                              <BatchItemMark itemId={item.id} />
                              {item.name}
                            </span>
                            <span className="mt-0.5 block truncate text-[11px] text-ink-faint">{item.category}</span>
                          </div>
                          <div className="flex items-end justify-between gap-1 border-t border-line/60 pt-1.5">
                            <span className="text-sm font-bold text-ink tabular-nums">{taka(item.rate)}</span>
                            <span className={cn("text-[10px] font-medium tabular-nums", out ? "text-danger" : "text-ink-faint")}>
                              {unlimited ? item.code : out ? "Out of stock" : `${left} ${item.uom}`}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}

            {/* TAB 2: VISUAL FLOOR & TABLE MAP */}
            {leftTab === "tables" && (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setActiveFloor("ALL")}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-xs font-medium",
                        activeFloor === "ALL" ? "border-accent bg-accent-soft text-accent-strong" : "border-line bg-surface text-ink-muted",
                      )}
                    >
                      All Floors ({totalTablesCount})
                    </button>
                    {floors.map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setActiveFloor(f)}
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-xs font-medium",
                          activeFloor === f ? "border-accent bg-accent-soft text-accent-strong" : "border-line bg-surface text-ink-muted",
                        )}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-ink-muted">
                    <span className="inline-flex items-center gap-1">
                      <span className="size-2 rounded-full bg-success" /> Free
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="size-2 rounded-full bg-accent-strong" /> Running
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="size-2 rounded-full bg-warning" /> Ready / Reserved
                    </span>
                  </div>
                </div>

                {floor.error ? (
                  <ErrorState message={floor.error.message} onRetry={floor.reload} />
                ) : !floor.data ? (
                  <LoadingState label="Loading floor plan…" />
                ) : visibleTables.length === 0 ? (
                  <EmptyState title="No tables configured" subtitle="Add floors and tables in POS Setup › Floor & Table." />
                ) : (
                  <div className="grid max-h-[60vh] grid-cols-2 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3 lg:grid-cols-4">
                    {visibleTables.map((t) => {
                      const picked = selectedTables.some((x) => x.id === t.id);
                      const isOccupied = t.state === "OCCUPIED";
                      const isReady = t.state === "READY";
                      const isReserved = t.state === "RESERVED";
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onTableClick(t)}
                          className={cn(
                            "flex flex-col justify-between gap-2 rounded border p-3 text-left transition-colors",
                            picked
                              ? "border-accent bg-accent-soft ring-1 ring-accent-strong/40"
                              : isReady
                                ? "border-success/50 bg-success/10 hover:bg-success/15"
                                : isOccupied
                                  ? "border-accent/60 bg-accent-soft/50 hover:bg-accent-soft"
                                  : isReserved
                                    ? "border-warning/40 bg-warning/10"
                                    : "border-line bg-surface hover:border-accent",
                          )}
                        >
                          <div className="flex items-start justify-between gap-1">
                            <div>
                              <div className="text-sm font-bold text-ink">{t.tableName}</div>
                              <div className="text-[11px] text-ink-faint">{t.floorName}</div>
                            </div>
                            <span className="inline-flex items-center gap-0.5 text-[11px] text-ink-muted">
                              <Users className="size-3" /> {t.guestCount ?? t.capacity}
                            </span>
                          </div>
                          <div className="flex items-center justify-between border-t border-line/60 pt-1.5 text-[11px]">
                            {t.orderId ? (
                              <>
                                <span className="font-semibold text-ink tabular-nums">{taka(t.orderTotal)}</span>
                                <span className="text-ink-muted tabular-nums">
                                  {isReady ? "Food Ready" : `${minsAgo(t.since)}m`}
                                </span>
                              </>
                            ) : (
                              <>
                                <span className={cn("font-medium", isReserved ? "text-warning" : "text-success")}>
                                  {picked ? "Selected" : isReserved ? "Reserved" : "Available"}
                                </span>
                                <span className="text-ink-faint">{t.capacity} seats</span>
                              </>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: RUNNING & HELD ORDERS */}
            {leftTab === "orders" && (
              <div className="flex flex-col gap-2">
                {runningOrders.error ? (
                  <ErrorState message={runningOrders.error.message} onRetry={runningOrders.reload} />
                ) : !runningOrders.data ? (
                  <LoadingState label="Loading running orders…" />
                ) : openOrdersList.length === 0 ? (
                  <EmptyState title="No running or held orders" subtitle="Send an order to kitchen or hold a bill to see it here." />
                ) : (
                  <div className="grid max-h-[60vh] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                    {openOrdersList.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => void loadOrder(o.id)}
                        className={cn(
                          "flex flex-col gap-1.5 rounded border p-3 text-left transition-colors hover:border-accent",
                          activeOrder?.id === o.id ? "border-accent bg-accent-soft/60" : "border-line bg-surface",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-ink">{o.number}</span>
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                              o.status === "HELD" ? "bg-control text-ink-muted" : "bg-accent-soft text-accent-strong",
                            )}
                          >
                            {o.status === "HELD" ? "Held" : "Running"}
                          </span>
                        </div>
                        <div className="text-xs text-ink-muted">
                          {ORDER_TYPE_LABELS[o.orderType]}
                          {o.tableRef ? ` · Table ${o.tableRef}` : ""}
                          {o.customerName ? ` · ${o.customerName}` : ""}
                        </div>
                        <div className="flex items-center justify-between border-t border-line/60 pt-1.5 text-xs">
                          <span className="text-ink-faint">
                            {o.itemCount} item(s) · {minsAgo(o.createdAt)}m ago
                          </span>
                          <span className="font-bold text-ink tabular-nums">{taka(o.total)}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>

        {/* RIGHT PANE: ORDER & BILLING */}
        <Card className="xl:col-span-5">
          <div className="flex flex-col gap-3 p-4">
            {/* Active Order Header / Order Type Picker */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShoppingCart className="size-4 text-ink-muted" />
                <h2 className="text-sm font-bold text-ink">
                  {activeOrder ? `Order ${activeOrder.number}` : "New Order"}
                </h2>
                {totalItemQty > 0 && (
                  <span className="rounded-full bg-control px-2 py-0.5 text-[11px] font-semibold text-ink tabular-nums">
                    {totalItemQty} items
                  </span>
                )}
              </div>
              {activeOrder && (
                <Button variant="ghost" size="sm" onClick={reset}>
                  <X className="size-3.5" /> Start New
                </Button>
              )}
            </div>

            {/* Order Type Pills */}
            <div className="grid grid-cols-3 gap-1.5">
              {POS_ORDER_TYPES.map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setOrderType(type)}
                  className={cn(
                    "rounded border py-1.5 text-xs font-semibold transition-colors",
                    orderType === type
                      ? "border-accent bg-accent-soft text-accent-strong"
                      : "border-line bg-surface text-ink-muted hover:text-ink",
                  )}
                >
                  {ORDER_TYPE_LABELS[type]}
                </button>
              ))}
            </div>

            {/* Dine-in Table Selector Bar */}
            {orderType === "DINE_IN" && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-canvas px-2.5 py-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-medium text-ink-muted">Tables:</span>
                  {selectedTables.length === 0 ? (
                    <span className="text-ink-faint">None selected</span>
                  ) : (
                    selectedTables.map((t) => (
                      <span
                        key={t.id}
                        className="inline-flex items-center gap-1 rounded bg-accent-soft px-2 py-0.5 font-semibold text-accent-strong"
                      >
                        {t.name}
                        <button
                          type="button"
                          aria-label={`Remove table ${t.name}`}
                          onClick={() => setSelectedTables((prev) => prev.filter((x) => x.id !== t.id))}
                        >
                          <X className="size-3" />
                        </button>
                      </span>
                    ))
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={100}
                    placeholder="Guests"
                    aria-label="Guest count"
                    value={guestCount}
                    onChange={(e) => setGuestCount(e.target.value)}
                    className={cn(CONTROL, "h-7 w-16 px-2 text-center text-xs")}
                  />
                  <Button variant="secondary" size="sm" onClick={() => setLeftTab("tables")}>
                    <LayoutGrid className="size-3.5" /> Pick Table
                  </Button>
                </div>
              </div>
            )}

            {orderType === "DELIVERY" && (
              <TextField
                label="Delivery address"
                value={deliveryAddress}
                maxLength={300}
                placeholder="House, road, area…"
                onChange={(e) => setDeliveryAddress(e.target.value)}
              />
            )}

            {/* Sent to Kitchen Lines (if editing an existing order) */}
            {sentOrderLines.length > 0 && (
              <div className="rounded border border-line bg-canvas/70 p-2.5">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-ink-muted">
                  <span className="inline-flex items-center gap-1">
                    <ChefHat className="size-3.5" /> Already Sent to Kitchen
                  </span>
                  <span>{sentOrderLines.reduce((t, l) => t + l.qty, 0)} items</span>
                </div>
                <ul className="space-y-1 text-xs">
                  {sentOrderLines.map((l) => (
                    <li key={l.id} className="flex items-center justify-between gap-2">
                      <span className="truncate text-ink">
                        <strong className="tabular-nums">{l.qty} ×</strong> {l.itemName}
                        {l.note && <span className="ml-1 text-[11px] text-warning">({l.note})</span>}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {l.kitchenStatus && (
                          <span className={cn("rounded px-1.5 py-px text-[10px] font-semibold", KITCHEN_BADGE[l.kitchenStatus] ?? "bg-control text-ink-muted")}>
                            {l.kitchenStatus}
                          </span>
                        )}
                        <span className="font-semibold tabular-nums text-ink">{money(l.amount)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Current Cart Lines */}
            {cart.length === 0 && sentOrderLines.length === 0 ? (
              <p className="rounded border border-dashed border-line p-6 text-center text-sm text-ink-faint">
                Tap dishes from the menu to start an order.
              </p>
            ) : cart.length > 0 ? (
              <div className="max-h-56 overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-surface text-xs text-ink-muted">
                    <tr>
                      <th className="py-1 text-left font-semibold">Item</th>
                      <th className="w-24 py-1 text-center font-semibold">Qty</th>
                      <th className="w-20 py-1 text-right font-semibold">Amount</th>
                      <th className="w-7" />
                    </tr>
                  </thead>
                  <tbody>
                    {cart.map((l) => {
                      const unlimited = !!l.item.isService;
                      const amt = lineAmount(l.item.id, Math.max(0, l.qty * l.rate - l.discount));
                      return (
                        <tr key={l.item.id} className="border-t border-line">
                          <td className="py-1.5 pr-1">
                            <div className="text-[13px] font-medium leading-tight text-ink">
                              <BatchItemMark itemId={l.item.id} />
                              {l.item.name}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5">
                              <span className="text-[11px] text-ink-faint tabular-nums">@ {money(lineRate(l.item.id, l.rate))}</span>
                              <input
                                type="text"
                                value={l.note}
                                maxLength={120}
                                placeholder="Kitchen note…"
                                aria-label={`Kitchen note for ${l.item.name}`}
                                onChange={(e) => setLine(l.item.id, { note: e.target.value })}
                                className="w-28 border-b border-dashed border-line bg-transparent px-1 text-[11px] text-ink-muted placeholder:text-ink-faint focus:border-accent focus:outline-none"
                              />
                            </div>
                          </td>
                          <td className="py-1.5">
                            <div className="flex items-center justify-center gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="Decrease quantity"
                                onClick={() =>
                                  l.qty <= 1
                                    ? setCart(cart.filter((x) => x.item.id !== l.item.id))
                                    : setLine(l.item.id, { qty: l.qty - 1 })
                                }
                              >
                                <Minus className="size-3" />
                              </Button>
                              <input
                                aria-label={`Quantity of ${l.item.name}`}
                                type="number"
                                min={1}
                                step="any"
                                value={l.qty}
                                onChange={(e) => {
                                  const raw = Math.max(0, Number(e.target.value) || 0);
                                  setLine(l.item.id, { qty: unlimited ? raw : Math.min(l.item.inStock, raw) });
                                }}
                                className={cn(CONTROL, "h-7 w-11 px-1 text-center text-xs tabular-nums")}
                              />
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="Increase quantity"
                                disabled={!unlimited && l.qty + 1 > l.item.inStock}
                                onClick={() => setLine(l.item.id, { qty: l.qty + 1 })}
                              >
                                <Plus className="size-3" />
                              </Button>
                            </div>
                          </td>
                          <td className="py-1.5 text-right text-[13px] font-semibold tabular-nums">{money(amt)}</td>
                          <td className="py-1.5 text-right">
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label="Remove item"
                              onClick={() => {
                                setCart(cart.filter((x) => x.item.id !== l.item.id));
                                void posApi.log({
                                  counterId,
                                  type: "DELETE_ITEM",
                                  itemId: l.item.id,
                                  itemName: l.item.name,
                                  qty: l.qty,
                                  amount: amt,
                                  customer: customerName.trim() || customerMobile.trim() || undefined,
                                });
                              }}
                            >
                              <Trash2 className="size-3.5 text-ink-faint hover:text-danger" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}

            {/* Compact Guest Row */}
            <div className="grid grid-cols-2 gap-2">
              <TextField label="Guest Name" value={customerName} maxLength={150} placeholder="Walk-in" onChange={(e) => setCustomerName(e.target.value)} />
              <TextField label="Mobile" value={customerMobile} maxLength={30} placeholder="01XXXXXXXXX" onChange={(e) => setCustomerMobile(e.target.value)} />
            </div>

            {/* Collapsible Discounts, VAT, Voucher & Loyalty */}
            <div className="rounded border border-line bg-canvas/50">
              <button
                type="button"
                onClick={() => setExtrasOpen((o) => !o)}
                className="flex w-full items-center justify-between px-3 py-1.5 text-xs font-semibold text-ink-muted hover:text-ink"
              >
                <span className="inline-flex items-center gap-1.5">
                  <SlidersHorizontal className="size-3.5" />
                  Discount, VAT, Voucher & Loyalty
                  {hasExtras && <span className="rounded bg-accent-soft px-1.5 py-px text-[10px] text-accent-strong">Active</span>}
                </span>
                {extrasOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </button>
              {extrasOpen && (
                <div className="grid grid-cols-2 gap-2 border-t border-line p-2.5">
                  <TextField label="Invoice Discount (৳)" type="number" min={0} step="any" value={discount} onChange={(e) => setDiscount(e.target.value)} />
                  <TextField
                    label={quote?.vatFromSetup ? "VAT % (Setup)" : "VAT %"}
                    type="number"
                    min={0}
                    max={100}
                    step="any"
                    value={quote?.vatFromSetup ? String(quote.vatPercent) : vatPercent}
                    disabled={!!quote?.vatFromSetup}
                    onChange={(e) => setVatPercent(e.target.value)}
                  />
                  <TextField label="Voucher Code" value={voucherCode} maxLength={60} onChange={(e) => setVoucherCode(e.target.value)} />
                  <TextField
                    label={quote?.pointsBalance != null ? `Redeem Points (${quote.pointsBalance})` : "Redeem Points"}
                    type="number"
                    min={0}
                    step={1}
                    value={redeemPoints}
                    onChange={(e) => setRedeemPoints(e.target.value)}
                  />
                  {Number(redeemPoints) > 0 && (
                    <TextField label="Redeem OTP" value={redeemOtp} maxLength={12} inputMode="numeric" onChange={(e) => setRedeemOtp(e.target.value)} />
                  )}
                </div>
              )}
            </div>

            {/* Totals Summary */}
            <dl className="grid grid-cols-2 gap-y-1 rounded border border-line bg-canvas p-3 text-sm">
              <dt className="text-ink-muted">Subtotal</dt>
              <dd className="text-right tabular-nums">{taka(totals.subtotal)}</dd>
              {(quote?.promotions ?? [])
                .filter((p) => p.kind === "PRODUCT_DISCOUNT")
                .map((p) => (
                  <PromoRow key={`p-${p.recordId}`} label={`Offer: ${p.name}`} value={`(−${money(p.amount)} in prices)`} />
                ))}
              {quote && quote.specialDiscount > 0 && (
                <PromoRow
                  label={`Special: ${quote.promotions.find((p) => p.kind === "SPECIAL_DISCOUNT")?.name ?? "discount"}`}
                  value={`−${taka(quote.specialDiscount)}`}
                />
              )}
              {(quote ? quote.manualDiscount : Number(discount) || 0) > 0 && (
                <>
                  <dt className="text-ink-muted">Discount</dt>
                  <dd className="text-right tabular-nums">−{taka(quote ? quote.manualDiscount : Number(discount) || 0)}</dd>
                </>
              )}
              {totals.vatAmount > 0 && (
                <>
                  <dt className="text-ink-muted">VAT{quote ? ` (${quote.vatPercent}%)` : ""}</dt>
                  <dd className="text-right tabular-nums">{taka(totals.vatAmount)}</dd>
                </>
              )}
              <dt className="border-t border-line pt-1 font-bold text-ink">Total</dt>
              <dd className="border-t border-line pt-1 text-right text-lg font-bold tabular-nums text-ink">{taka(totals.total)}</dd>
              {quote && quote.voucherAmount > 0 && <PromoRow label={`Voucher ${voucherCode.trim()}`} value={`−${taka(quote.voucherAmount)}`} />}
              {quote && quote.pointsAmount > 0 && <PromoRow label={`${quote.pointsRedeemed} points`} value={`−${taka(quote.pointsAmount)}`} />}
              {quote && (quote.voucherAmount > 0 || quote.pointsAmount > 0) && (
                <>
                  <dt className="font-bold text-ink">To Pay</dt>
                  <dd className="text-right text-lg font-bold tabular-nums text-accent-strong">{taka(quote.amountDue)}</dd>
                </>
              )}
              {quote && quote.pointsEarned > 0 && <PromoRow label="Points Earned" value={String(quote.pointsEarned)} />}
            </dl>

            {quoteError && (
              <p role="alert" className="rounded border border-danger/40 bg-danger/5 px-3 py-2 text-xs text-danger">
                {quoteError}
              </p>
            )}

            {/* Payment Method Pills */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-ink-muted">Payment Method</span>
              <div className="grid grid-cols-5 gap-1">
                {POS_PAYMENT_METHODS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentMethod(m)}
                    className={cn(
                      "rounded border px-1.5 py-1.5 text-[11px] font-semibold transition-colors",
                      paymentMethod === m
                        ? "border-accent bg-accent-soft text-accent-strong"
                        : "border-line bg-surface text-ink-muted hover:text-ink",
                    )}
                  >
                    {PAYMENT_LABELS[m]}
                  </button>
                ))}
              </div>
            </div>

            {/* Received & Quick Cash Tender */}
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 items-end gap-2">
                <TextField
                  label="Received (৳)"
                  type="number"
                  min={0}
                  step="any"
                  placeholder={money(amountDue)}
                  value={paid}
                  onChange={(e) => setPaid(e.target.value)}
                />
                <div className="rounded border border-line bg-canvas px-3 py-1.5 text-right">
                  <div className="text-[10px] font-medium uppercase text-ink-faint">Change</div>
                  <div className="text-base font-bold text-ink tabular-nums">{taka(change)}</div>
                </div>
              </div>
              {paymentMethod === "CASH" && amountDue > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setPaid(String(Math.round(amountDue * 100) / 100))}
                    className="rounded border border-accent/50 bg-accent-soft/60 px-2 py-1 text-[11px] font-semibold text-accent-strong hover:bg-accent-soft"
                  >
                    Exact
                  </button>
                  {QUICK_CASH_NOTES.map((note) => (
                    <button
                      key={note}
                      type="button"
                      onClick={() => setPaid(String((Number(paid) || 0) + note))}
                      className="rounded border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:border-accent tabular-nums"
                    >
                      +৳{note}
                    </button>
                  ))}
                  {paid !== "" && (
                    <button
                      type="button"
                      onClick={() => setPaid("")}
                      className="ml-auto text-[11px] text-ink-faint hover:text-ink"
                    >
                      Clear
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Restaurant Action Buttons: Clear / Hold / Send KOT / Complete Sale */}
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-3 gap-2">
                <Button
                  variant="secondary"
                  disabled={saving || sendingKot || holding || (cart.length === 0 && !activeOrder)}
                  onClick={() => {
                    if (cart.length > 0) {
                      void posApi.log({
                        counterId,
                        type: "SALES_PAGE_CLEAR",
                        qty: cart.reduce((t, l) => t + l.qty, 0),
                        amount: amountDue,
                        customer: customerName.trim() || customerMobile.trim() || undefined,
                      });
                    }
                    reset();
                  }}
                >
                  Clear
                </Button>
                <Button
                  variant="secondary"
                  loading={holding}
                  disabled={saving || sendingKot || allBillLines.length === 0}
                  onClick={() => void saveOrder("hold")}
                >
                  <PauseCircle className="size-3.5" /> Hold
                </Button>
                <Button
                  variant="accent"
                  loading={sendingKot}
                  disabled={saving || holding || cart.length === 0}
                  onClick={() => void saveOrder("kot")}
                >
                  <ChefHat className="size-3.5" /> Send KOT
                </Button>
              </div>
              <Button
                variant="primary"
                className="h-10 w-full text-sm"
                loading={saving}
                disabled={allBillLines.length === 0 || cart.some((l) => l.qty <= 0) || pricing || !!quoteError || paidAmount + 0.005 < amountDue}
                onClick={() => void complete()}
              >
                {pricing
                  ? "Calculating…"
                  : activeOrder
                    ? `Settle Bill (${activeOrder.number}) · ${taka(amountDue)}`
                    : `Complete Sale · ${taka(amountDue)}`}
              </Button>
            </div>

            {/* Last Sale Print Banner */}
            {lastSale && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-success/40 bg-success/10 px-3 py-2 text-xs">
                <span className="text-ink">
                  Last bill <strong className="font-mono">{lastSale.number}</strong> · {taka(lastSale.total)} ({PAYMENT_LABELS[lastSale.paymentMethod]})
                  {lastSale.changeAmount > 0 ? ` · Change ${taka(lastSale.changeAmount)}` : ""}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => printPosReceipt(lastSale, { counterName: counter.name, footer: counter.receiptMessage })}
                >
                  <Printer className="size-3.5" /> Print 80mm
                </Button>
              </div>
            )}
          </div>
        </Card>

        {/* BOTTOM CARD: Today at this counter */}
        <Card className="xl:col-span-12">
          <div className="p-4">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-bold text-ink">Today at {counter.name}</h2>
              <span className="text-xs text-ink-muted tabular-nums">{sales.data?.length ?? 0} bill(s)</span>
            </div>
            {sales.error ? (
              <ErrorState message={sales.error.message} onRetry={sales.reload} />
            ) : !sales.data ? (
              <LoadingState label="Loading sales…" />
            ) : sales.data.length === 0 ? (
              <p className="text-sm text-ink-faint">No completed bills yet today.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-line text-xs text-ink-muted">
                    <tr>
                      <th className="py-1.5 text-left font-semibold">Invoice</th>
                      <th className="py-1.5 text-left font-semibold">Time</th>
                      <th className="py-1.5 text-left font-semibold">Table / Guest</th>
                      <th className="py-1.5 text-left font-semibold">Payment</th>
                      <th className="py-1.5 text-right font-semibold">Total</th>
                      <th className="py-1.5 text-left font-semibold">Status</th>
                      <th className="w-36 py-1.5 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sales.data.map((s) => (
                      <tr key={s.id} className="border-t border-line">
                        <td className="py-1.5 font-mono text-xs font-semibold text-ink">{s.number}</td>
                        <td className="py-1.5 text-xs text-ink-muted tabular-nums">
                          {new Date(s.soldAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
                        </td>
                        <td className="py-1.5 text-xs text-ink">
                          {s.tableRef ? <span className="font-medium">{s.tableRef}</span> : null}
                          {s.tableRef && (s.customerName || s.customerMobile) ? " · " : null}
                          {s.customerName || s.customerMobile || (!s.tableRef ? "Walk-in" : "")}
                        </td>
                        <td className="py-1.5 text-xs">{PAYMENT_LABELS[s.paymentMethod]}</td>
                        <td className="py-1.5 text-right font-semibold tabular-nums">{taka(s.total)}</td>
                        <td className="py-1.5">
                          <span
                            className={cn(
                              "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                              s.status === "VOIDED" ? "bg-danger/10 text-danger" : "bg-success/10 text-success",
                            )}
                          >
                            {s.status === "VOIDED" ? "Voided" : "Completed"}
                          </span>
                        </td>
                        <td className="py-1.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              title="Reprint 80mm receipt"
                              onClick={() => printPosReceipt(s, { counterName: counter.name, footer: counter.receiptMessage })}
                            >
                              <Printer className="size-3.5" /> Print
                            </Button>
                            {s.status === "COMPLETED" && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setVoidTarget(s);
                                  setVoidReason("");
                                }}
                              >
                                <Undo2 className="size-3.5" /> Void
                              </Button>
                            )}
                          </div>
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

      {/* Open / Close Shift Dialog */}
      <Dialog
        open={shiftModal !== null}
        onClose={() => !shiftBusy && setShiftModal(null)}
        title={shiftModal === "open" ? `Open Shift · ${counter.name}` : `Close Shift · ${activeSession?.number ?? ""}`}
        description={
          shiftModal === "open"
            ? "Count the opening cash float in the drawer before taking orders."
            : activeSession
              ? `Expected drawer cash: ${taka(activeSession.openingCash + activeSession.totals.byMethod.CASH)} (Opening ${taka(activeSession.openingCash)} + Cash sales ${taka(activeSession.totals.byMethod.CASH)}).`
              : undefined
        }
        onSubmit={submitShift}
        footer={
          <>
            <Button variant="secondary" disabled={shiftBusy} onClick={() => setShiftModal(null)}>
              Cancel
            </Button>
            <Button type="submit" variant={shiftModal === "open" ? "accent" : "primary"} loading={shiftBusy}>
              {shiftModal === "open" ? "Open Shift" : "Close Shift"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <TextField
            label={shiftModal === "open" ? "Opening Cash Float (৳)" : "Counted Closing Cash (৳)"}
            type="number"
            min={0}
            step="any"
            required
            value={shiftCash}
            onChange={(e) => setShiftCash(e.target.value)}
          />
          <TextField
            label="Note (optional)"
            maxLength={300}
            value={shiftNote}
            placeholder={shiftModal === "open" ? "Morning shift" : "Handover note"}
            onChange={(e) => setShiftNote(e.target.value)}
          />
        </div>
      </Dialog>

      {/* Void Sale Dialog */}
      <Dialog
        open={voidTarget !== null}
        onClose={() => !voidBusy && setVoidTarget(null)}
        title={voidTarget ? `Void ${voidTarget.number}` : "Void Sale"}
        description={voidTarget ? `This reverses ${taka(voidTarget.total)} and restores any stocked items.` : undefined}
        onSubmit={confirmVoid}
        footer={
          <>
            <Button variant="secondary" disabled={voidBusy} onClick={() => setVoidTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={voidBusy} disabled={!voidReason.trim()}>
              Confirm Void
            </Button>
          </>
        }
      >
        <TextField
          label="Reason for voiding"
          required
          maxLength={300}
          placeholder="e.g. Wrong item billed / Customer cancelled"
          value={voidReason}
          onChange={(e) => setVoidReason(e.target.value)}
        />
      </Dialog>
    </div>
  );
}

function PromoRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-xs text-accent-strong">{label}</dt>
      <dd className="text-right text-xs font-medium text-accent-strong tabular-nums">{value}</dd>
    </>
  );
}
