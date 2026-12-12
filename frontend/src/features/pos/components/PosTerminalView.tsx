"use client";

import {
  ArrowLeftRight,
  Banknote,
  ChefHat,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudUpload,
  KeyRound,
  LayoutGrid,
  Minus,
  PauseCircle,
  Pencil,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  Split,
  Star,
  Trash2,
  Undo2,
  Usb,
  Users,
  UtensilsCrossed,
  Wallet,
  WifiOff,
  X,
} from "lucide-react";
import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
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
import {
  connectThermalPrinter,
  disconnectThermalPrinter,
  isSerialPrinterConnected,
  isSerialPrintSupported,
  printPosKot,
  printPosPreBill,
  printPosReceipt,
} from "../lib/pos-print";
import {
  acknowledgeOfflineSales,
  enqueueOfflineSale,
  isNetworkOfflineError,
  loadOfflineQueue,
  toOfflineSyncPayload,
  type QueuedOfflineSale,
} from "../lib/pos-offline-queue";
import { paths } from "../paths";
import {
  ORDER_TYPE_LABELS,
  type PosDueCustomerDto,
  type PosOrderDto,
  type PosOrderLineDto,
  type PosOrderType,
  type PosRuntimeConfig,
  type PosSessionDto,
  type PosTableStatus,
} from "../schemas/pos-orders.schema";
import { PAYMENT_LABELS, POS_PAYMENT_METHODS, saleTotals, type PosCounter, type PosPaymentMethod, type PosQuote, type PosSale } from "../schemas/pos.schema";
import { posOrdersApi } from "../services/pos-orders.api";
import { posApi, type CatalogItem, type QuotePayload } from "../services/pos.api";

interface CartModifier {
  groupId: string;
  optionId: string;
  name: string;
  price: number;
}

interface CartLine {
  item: CatalogItem;
  qty: number;
  rate: number;
  discount: number;
  note: string;
  modifiers?: CartModifier[];
  course?: string;
  seat?: string;
}

interface ModifierGroupRecord {
  id: string;
  name: string;
  required?: boolean;
  multiSelect?: boolean;
  itemIds?: string[];
  categories?: string[];
  options?: { id: string; name: string; price: number }[];
  status?: string;
}

interface ComboMealRecord {
  id: string;
  name: string;
  code?: string;
  price: number;
  components?: { itemId: string; itemName: string; qty: number }[];
  status?: string;
}

const COURSE_OPTIONS = ["Starter", "Main", "Dessert", "Drinks"] as const;
const SEAT_OPTIONS = ["S1", "S2", "S3", "S4", "S5", "S6"] as const;

function formatLineNote(l: CartLine): string | null {
  const tags: string[] = [];
  if (l.course) tags.push(l.course);
  if (l.seat) tags.push(l.seat);
  const prefix = tags.length > 0 ? `[${tags.join(" · ")}]` : "";
  const mods = (l.modifiers ?? []).map((m) => (m.price > 0 ? `${m.name} (+৳${m.price})` : m.name)).join(", ");
  const text = [prefix, mods, l.note.trim()].filter(Boolean).join(" ").trim();
  return text || null;
}

const DEFAULT_CASH_NOTES = [50, 100, 200, 500, 1000] as const;
const KITCHEN_MODIFIERS = ["Less Spicy", "Extra Spicy", "No Onion", "Extra Cheese", "Well Done", "Separate Pack"] as const;
const AUTO_PRINT_KEY = "erp_pos_auto_print_receipt";
const FAV_ITEMS_KEY = (counterId: string) => `erp_pos_fav_items_${counterId}`;

function toggleNoteChip(note: string, tag: string): string {
  const parts = note.split(",").map((s) => s.trim()).filter(Boolean);
  const exists = parts.some((p) => p.toLowerCase() === tag.toLowerCase());
  const next = exists ? parts.filter((p) => p.toLowerCase() !== tag.toLowerCase()) : [...parts, tag];
  return next.join(", ");
}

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

  const bootstrap = useResource(`pos-bootstrap-${counterId}`, () => posOrdersApi.bootstrap(counterId));
  const reloadBootstrap = bootstrap.reload;
  const [liveData, setLiveData] = useState<{
    counterId: string;
    session: PosSessionDto | null;
    orders: PosOrderDto[];
    floor: PosTableStatus[];
    sales: PosSale[];
    config?: PosRuntimeConfig;
    dueCustomers?: PosDueCustomerDto[];
  } | null>(null);
  const activeLive = liveData?.counterId === counterId ? liveData : null;
  const runtimeConfig = activeLive?.config ?? bootstrap.data?.config;
  const dueCustomers = useMemo(() => activeLive?.dueCustomers ?? bootstrap.data?.dueCustomers ?? [], [activeLive?.dueCustomers, bootstrap.data?.dueCustomers]);
  const currencySetup = useResource("pos-currency-notes", () =>
    posApi.terminalSetup<{ noteValue?: number; status?: string }>("CURRENCY_NOTE"),
  );
  const modifierSetup = useResource("pos-modifier-groups", () =>
    posApi.terminalSetup<ModifierGroupRecord>("MODIFIER_GROUP"),
  );
  const comboSetup = useResource("pos-combo-meals", () =>
    posApi.terminalSetup<ComboMealRecord>("COMBO_MEAL"),
  );
  const activeModifierGroups = useMemo(
    () => (modifierSetup.data ?? []).filter((g) => (g.status ?? "Active") === "Active" && Array.isArray(g.options) && g.options.length > 0),
    [modifierSetup.data],
  );
  const activeCombos = useMemo(
    () => (comboSetup.data ?? []).filter((c) => (c.status ?? "Active") === "Active" && Array.isArray(c.components) && c.components.length > 0),
    [comboSetup.data],
  );

  const triggerLiveReload = useCallback(
    () =>
      void posOrdersApi
        .live(counterId)
        .then((res) => setLiveData({ counterId, ...res }))
        .catch(() => reloadBootstrap()),
    [counterId, reloadBootstrap],
  );

  const catalog = useMemo(
    () => ({
      data: bootstrap.data?.catalog,
      error: bootstrap.error,
      reload: reloadBootstrap,
    }),
    [bootstrap.data?.catalog, bootstrap.error, reloadBootstrap],
  );
  const sales = useMemo(
    () => ({
      data: activeLive?.sales ?? bootstrap.data?.sales,
      error: bootstrap.error,
      reload: triggerLiveReload,
    }),
    [activeLive?.sales, bootstrap.data?.sales, bootstrap.error, triggerLiveReload],
  );
  const floor = useMemo(
    () => ({
      data: activeLive?.floor ?? bootstrap.data?.floor,
      error: bootstrap.error,
      reload: triggerLiveReload,
    }),
    [activeLive?.floor, bootstrap.data?.floor, bootstrap.error, triggerLiveReload],
  );
  const runningOrders = useMemo(
    () => ({
      data: activeLive?.orders ?? bootstrap.data?.orders,
      error: bootstrap.error,
      reload: triggerLiveReload,
    }),
    [activeLive?.orders, bootstrap.data?.orders, bootstrap.error, triggerLiveReload],
  );
  const session = useMemo(
    () => ({
      data: activeLive !== null ? activeLive.session : bootstrap.data?.session,
      reload: triggerLiveReload,
    }),
    [activeLive, bootstrap.data?.session, triggerLiveReload],
  );

  // Left pane mode & filters
  const [leftTab, setLeftTab] = useState<"menu" | "tables" | "orders">("menu");
  const [compactGrid, setCompactGrid] = useState(true);
  const [search, setSearch] = useState("");
  const [activeCategory, setActiveCategory] = useState("ALL");
  const [favouriteIds, setFavouriteIds] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem(FAV_ITEMS_KEY(counterId));
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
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
  const [discountMode, setDiscountMode] = useState<"FIXED" | "PERCENT">("FIXED");
  const [vatPercent, setVatPercent] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>("CASH");
  const [paid, setPaid] = useState("");
  const [splitMode, setSplitMode] = useState(false);
  const [splitAmounts, setSplitAmounts] = useState<Record<PosPaymentMethod, string>>({
    CASH: "",
    CARD: "",
    MFS: "",
    VOUCHER: "",
    DUE: "",
  });
  const [voucherCode, setVoucherCode] = useState("");
  const [redeemPoints, setRedeemPoints] = useState("");
  const [redeemOtp, setRedeemOtp] = useState("");
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [moveTableOpen, setMoveTableOpen] = useState(false);
  const [movingTable, setMovingTable] = useState(false);

  // Action states & dialogs
  const [saving, setSaving] = useState(false);
  const [sendingKot, setSendingKot] = useState(false);
  const [holding, setHolding] = useState(false);
  const [lastSale, setLastSale] = useState<PosSale | null>(null);
  const [autoPrint, setAutoPrint] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(AUTO_PRINT_KEY) === "1";
  });
  const [isOnline, setIsOnline] = useState<boolean>(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const [offlineQueue, setOfflineQueue] = useState<QueuedOfflineSale[]>([]);
  const [syncingOffline, setSyncingOffline] = useState(false);

  useEffect(() => {
    let alive = true;
    void loadOfflineQueue(counterId)
      .then((rows) => {
        if (alive) setOfflineQueue(rows);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [counterId]);
  const serialSupported = useSyncExternalStore(() => () => { }, () => isSerialPrintSupported(), () => false);
  const [serialConnected, setSerialConnected] = useState(() => isSerialPrinterConnected());

  // Shift open/close dialog & Cash In / Cash Out dialog
  const [shiftModal, setShiftModal] = useState<"open" | "close" | null>(null);
  const [shiftCash, setShiftCash] = useState("");
  const [shiftNote, setShiftNote] = useState("");
  const [shiftBusy, setShiftBusy] = useState(false);

  const [cashModal, setCashModal] = useState<"CASH_IN" | "CASH_OUT" | null>(null);
  const [cashAmount, setCashAmount] = useState("");
  const [cashReason, setCashReason] = useState("");
  const [cashBusy, setCashBusy] = useState(false);
  const [onlyDueSales, setOnlyDueSales] = useState(false);
  const [managerPin, setManagerPin] = useState("");
  const [splitCheckMode, setSplitCheckMode] = useState(false);
  const [splitLineIds, setSplitLineIds] = useState<Record<string, boolean>>({});
  const [openNoteItemId, setOpenNoteItemId] = useState<string | null>(null);
  const [dueModalOpen, setDueModalOpen] = useState(false);
  const [dueTarget, setDueTarget] = useState<PosDueCustomerDto | null>(null);
  const [dueCollectAmount, setDueCollectAmount] = useState("");
  const [dueCollectMethod, setDueCollectMethod] = useState<"CASH" | "CARD" | "MFS">("CASH");
  const [dueCollectNote, setDueCollectNote] = useState("");
  const [dueCollectBusy, setDueCollectBusy] = useState(false);

  // Void sale dialog
  const [voidTarget, setVoidTarget] = useState<PosSale | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidPin, setVoidPin] = useState("");
  const [voidBusy, setVoidBusy] = useState(false);

  // Keyboard shortcuts: "/" or F2 focuses search, F8 reprints the last receipt.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if ((e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA") || e.key === "F2") {
        e.preventDefault();
        setLeftTab("menu");
        window.setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 0);
      } else if (e.key === "F8" && lastSale) {
        e.preventDefault();
        printPosReceipt(lastSale, {
          counterName: counter.name,
          footer: counter.receiptMessage,
          mushakEnabled: runtimeConfig?.mushakEnabled,
          binNumber: runtimeConfig?.binNumber,
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lastSale, counter.name, counter.receiptMessage, runtimeConfig?.mushakEnabled, runtimeConfig?.binNumber]);

  const favouriteSet = useMemo(() => new Set(favouriteIds), [favouriteIds]);

  const toggleFavourite = (itemId: string) => {
    setFavouriteIds((prev) => {
      const next = prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId];
      try {
        window.localStorage.setItem(FAV_ITEMS_KEY(counterId), JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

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

  const favouriteCount = useMemo(
    () => (catalog.data ?? []).filter((i) => favouriteSet.has(i.id)).length,
    [catalog.data, favouriteSet],
  );

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (catalog.data ?? []).filter((i) => {
      if (activeCategory === "__FAV__" && !favouriteSet.has(i.id)) return false;
      if (activeCategory !== "ALL" && activeCategory !== "__FAV__" && i.category !== activeCategory) return false;
      if (!q) return true;
      return i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q) || i.category.toLowerCase().includes(q);
    });
    if (activeCategory === "ALL" && !q && favouriteSet.size > 0) {
      return [...list].sort((a, b) => (favouriteSet.has(b.id) ? 1 : 0) - (favouriteSet.has(a.id) ? 1 : 0));
    }
    return list;
  }, [catalog.data, search, activeCategory, favouriteSet]);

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

  // Combined lines for quoting the full bill (or selected lines when Split Check is active)
  const allBillLines = useMemo(() => {
    const list: { itemId: string; qty: number; rate: number; discount: number; modifiers?: { groupId: string; optionId: string }[] }[] = [];
    for (const l of sentOrderLines) {
      if (splitCheckMode && !splitLineIds[l.id]) continue;
      list.push({ itemId: l.itemId, qty: l.qty, rate: l.rate, discount: 0 });
    }
    if (!splitCheckMode) {
      for (const l of cart) {
        if (l.qty > 0) {
          list.push({
            itemId: l.item.id,
            qty: l.qty,
            rate: l.rate,
            discount: l.discount,
            ...(l.modifiers?.length ? { modifiers: l.modifiers.map((m) => ({ groupId: m.groupId, optionId: m.optionId })) } : {}),
          });
        }
      }
    }
    return list;
  }, [sentOrderLines, cart, splitCheckMode, splitLineIds]);

  // Effective manual discount amount (Fixed ৳ or % of raw item subtotal)
  const rawSubtotal = useMemo(
    () => Math.round(allBillLines.reduce((t, l) => t + Math.max(0, l.qty * l.rate - l.discount), 0) * 100) / 100,
    [allBillLines],
  );
  const discountAmount = useMemo(() => {
    const raw = Math.max(0, Number(discount) || 0);
    if (discountMode === "PERCENT") {
      return Math.round(((rawSubtotal * Math.min(100, raw)) / 100) * 100) / 100;
    }
    return raw;
  }, [discount, discountMode, rawSubtotal]);

  const quoteRequest: QuotePayload | null = useMemo(
    () =>
      allBillLines.length === 0
        ? null
        : {
          counterId,
          customerName: customerName.trim() || undefined,
          customerMobile: customerMobile.trim() || undefined,
          discount: discountAmount,
          vatPercent: Number(vatPercent) || 0,
          voucherCode: voucherCode.trim() || undefined,
          redeemPoints: Math.floor(Number(redeemPoints) || 0) || undefined,
          redeemOtp: redeemOtp.trim() || undefined,
          lines: allBillLines,
        },
    [allBillLines, counterId, customerName, customerMobile, discountAmount, vatPercent, voucherCode, redeemPoints, redeemOtp],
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

  const local = saleTotals(allBillLines, discountAmount, Number(vatPercent) || 0);
  const totals = quote
    ? { subtotal: quote.subtotal, vatAmount: quote.vatAmount, total: quote.total }
    : { subtotal: local.subtotal, vatAmount: local.vatAmount, total: local.total };
  const amountDue = quote ? quote.amountDue : totals.total;

  useEffect(() => {
    try {
      const displayLines = [
        ...sentOrderLines.map((l) => ({ name: l.itemName, qty: l.qty, rate: l.rate, amount: l.amount })),
        ...cart.filter((l) => l.qty > 0).map((l) => ({ name: l.item.name, qty: l.qty, rate: l.rate, amount: Math.round(l.qty * l.rate * 100) / 100 })),
      ];
      const payload = {
        counterName: counter.name ?? "BridgeOne POS",
        status: displayLines.length > 0 ? "ORDERING" : "IDLE",
        orderNumber: activeOrder?.number,
        lines: displayLines,
        subtotal: totals.subtotal,
        discount: discountAmount,
        vat: totals.vatAmount,
        total: amountDue,
        updatedAt: new Date().toISOString(),
      };
      window.localStorage.setItem("bridgeone.pos.display", JSON.stringify(payload));
      if (typeof BroadcastChannel !== "undefined") {
        const bc = new BroadcastChannel("bridgeone-pos-display");
        bc.postMessage(payload);
        bc.close();
      }
    } catch {
      // Ignore storage/BroadcastChannel errors.
    }
  }, [counter.name, activeOrder?.number, amountDue, cart, discountAmount, sentOrderLines, totals.subtotal, totals.vatAmount]);

  const quickCashNotes = useMemo(() => {
    const configured = (currencySetup.data ?? [])
      .filter((n) => (n.status ?? "Active") === "Active" && typeof n.noteValue === "number" && n.noteValue > 0)
      .map((n) => n.noteValue as number)
      .sort((a, b) => a - b);
    return configured.length > 0 ? configured : [...DEFAULT_CASH_NOTES];
  }, [currencySetup.data]);

  const activeSplits = useMemo(
    () =>
      POS_PAYMENT_METHODS.map((m) => ({ method: m, amount: Math.max(0, Math.round((Number(splitAmounts[m]) || 0) * 100) / 100) })).filter(
        (s) => s.amount > 0.004,
      ),
    [splitAmounts],
  );
  const splitPaidTotal = useMemo(() => Math.round(activeSplits.reduce((t, s) => t + s.amount, 0) * 100) / 100, [activeSplits]);

  const paidAmount = splitMode ? splitPaidTotal : paid === "" ? amountDue : Number(paid) || 0;
  const effectivePaymentMethod = splitMode
    ? ([...activeSplits].sort((a, b) => b.amount - a.amount)[0]?.method ?? paymentMethod)
    : paymentMethod;
  const change = Math.max(0, Math.round((paidAmount - amountDue) * 100) / 100);
  const splitRemaining = Math.max(0, Math.round((amountDue - paidAmount) * 100) / 100);
  const lineAmount = (itemId: string, fallback: number) => quote?.lines.find((x) => x.itemId === itemId)?.amount ?? fallback;
  const lineRate = (itemId: string, fallback: number) => quote?.lines.find((x) => x.itemId === itemId)?.rate ?? fallback;

  const inCart = (itemId: string) => cart.find((l) => l.item.id === itemId)?.qty ?? 0;
  const totalItemQty = sentOrderLines.reduce((t, l) => t + l.qty, 0) + cart.reduce((t, l) => t + l.qty, 0);

  const reloadAll = useCallback(() => {
    triggerLiveReload();
  }, [triggerLiveReload]);

  const syncOfflineQueue = useCallback(async () => {
    const pending = await loadOfflineQueue(counterId);
    if (pending.length === 0 || syncingOffline) return;
    setSyncingOffline(true);
    try {
      const token = secure ? deviceToken : null;
      const results = await posOrdersApi.syncOffline(
        { counterId, sales: pending.slice(0, 50).map(toOfflineSyncPayload) },
        token,
      );
      const doneRefs = results.filter((r) => r.status === "SYNCED" || r.status === "DUPLICATE").map((r) => r.clientRef);
      const syncedCount = results.filter((r) => r.status === "SYNCED").length;
      const failedCount = results.filter((r) => r.status === "FAILED").length;
      const remaining = doneRefs.length > 0 ? await acknowledgeOfflineSales(counterId, doneRefs) : pending;
      setOfflineQueue(remaining);
      if (syncedCount > 0) {
        toast.success(`Synced ${syncedCount} offline bill(s) to server.`);
        reloadAll();
      }
      if (failedCount > 0) {
        toast.error(`${failedCount} offline bill(s) failed validation.`);
      }
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSyncingOffline(false);
    }
  }, [counterId, secure, deviceToken, syncingOffline, toast, reloadAll]);

  useEffect(() => {
    const goOnline = () => {
      setIsOnline(true);
      void syncOfflineQueue();
    };
    const goOffline = () => setIsOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, [syncOfflineQueue]);

  const toggleThermalPrinter = async () => {
    if (serialConnected) {
      await disconnectThermalPrinter();
      setSerialConnected(false);
      toast.info("USB/Serial thermal printer disconnected.");
      return;
    }
    const ok = await connectThermalPrinter();
    setSerialConnected(ok);
    if (ok) toast.success("Thermal printer connected for silent 80mm printing.");
    else toast.error("Could not open serial thermal printer.");
  };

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

  const toggleLineModifier = (line: CartLine, group: ModifierGroupRecord, opt: { id: string; name: string; price: number }) => {
    const current = line.modifiers ?? [];
    const exists = current.some((m) => m.groupId === group.id && m.optionId === opt.id);
    let next: CartModifier[];
    if (exists) {
      next = current.filter((m) => !(m.groupId === group.id && m.optionId === opt.id));
    } else if (group.multiSelect === false) {
      next = [...current.filter((m) => m.groupId !== group.id), { groupId: group.id, optionId: opt.id, name: opt.name, price: Number(opt.price) || 0 }];
    } else {
      next = [...current, { groupId: group.id, optionId: opt.id, name: opt.name, price: Number(opt.price) || 0 }];
    }
    const extra = next.reduce((s, m) => s + m.price, 0);
    setLine(line.item.id, { modifiers: next, rate: Math.round((line.item.rate + extra) * 100) / 100 });
  };

  const addCombo = (combo: ComboMealRecord) => {
    const byId = new Map((catalog.data ?? []).map((i) => [i.id, i]));
    const matched = (combo.components ?? [])
      .map((c) => ({ item: byId.get(c.itemId), qty: Number(c.qty) || 1 }))
      .filter((x): x is { item: CatalogItem; qty: number } => Boolean(x.item));
    if (matched.length === 0) {
      toast.error(`Combo "${combo.name}" has no active catalog items.`);
      return;
    }
    const rawSum = matched.reduce((s, x) => s + x.item.rate * x.qty, 0);
    const comboSavings = Math.max(0, Math.round((rawSum - (Number(combo.price) || rawSum)) * 100) / 100);
    setCart((all) => {
      const next = [...all];
      matched.forEach((m, idx) => {
        const lineDisc = idx === 0 ? comboSavings : 0;
        const existingIdx = next.findIndex((l) => l.item.id === m.item.id);
        if (existingIdx >= 0) {
          next[existingIdx] = {
            ...next[existingIdx],
            qty: next[existingIdx].qty + m.qty,
            discount: Math.round((next[existingIdx].discount + lineDisc) * 100) / 100,
          };
        } else {
          next.push({ item: m.item, qty: m.qty, rate: m.item.rate, discount: lineDisc, note: `Combo: ${combo.name}` });
        }
      });
      return next;
    });
  };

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
    setDiscountMode("FIXED");
    setPaid("");
    setSplitMode(false);
    setSplitAmounts({ CASH: "", CARD: "", MFS: "", VOUCHER: "", DUE: "" });
    setVoucherCode("");
    setRedeemPoints("");
    setRedeemOtp("");
    setManagerPin("");
    setSplitCheckMode(false);
    setSplitLineIds({});
    setOpenNoteItemId(null);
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
        note: formatLineNote(l),
      }));
      const kotLinesSnapshot = cart.map((l) => ({
        itemName: l.item.name,
        qty: l.qty,
        note: formatLineNote(l),
        category: l.item.category,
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
        const splitSelection = splitCheckMode
          ? sentOrderLines.filter((l) => splitLineIds[l.id]).map((l) => ({ lineId: l.id, qty: l.qty }))
          : undefined;
        if (splitCheckMode && (!splitSelection || splitSelection.length === 0)) {
          toast.error("Select at least one item in Already Sent to Kitchen to split-bill.");
          return;
        }
        const billed = await posOrdersApi.billOrder(
          activeOrder.id,
          {
            discount: discountAmount,
            vatPercent: Number(vatPercent) || 0,
            paymentMethod: effectivePaymentMethod,
            paidAmount,
            paymentSplits: splitMode ? activeSplits : undefined,
            voucherCode: voucherCode.trim() || null,
            redeemPoints: Math.floor(Number(redeemPoints) || 0) || undefined,
            redeemOtp: redeemOtp.trim() || null,
            customerName: customerName.trim() || null,
            customerMobile: customerMobile.trim() || null,
            managerPin: managerPin.trim() || null,
            splitLines: splitSelection,
          },
          token,
        );
        sale = billed.sale;
        toast.success(`${sale.number} completed · ${taka(sale.total)}${sale.changeAmount > 0 ? ` · Change ${taka(sale.changeAmount)}` : ""}`);
        setLastSale(sale);
        if (autoPrint) {
          printPosReceipt(sale, {
            counterName: counter.name,
            footer: counter.receiptMessage,
            mushakEnabled: runtimeConfig?.mushakEnabled,
            binNumber: runtimeConfig?.binNumber,
          });
        }
        if (billed.order.status === "OPEN") {
          setActiveOrder(billed.order);
          setSplitCheckMode(false);
          setSplitLineIds({});
          setPaid("");
          setDiscount("");
        } else {
          reset();
        }
        reloadAll();
        return;
      } else {
        const tableSummary =
          orderType === "DINE_IN" && selectedTables.length > 0
            ? selectedTables.map((t) => t.name).join(", ")
            : ORDER_TYPE_LABELS[orderType];
        const canQueueOffline =
          !splitMode &&
          (effectivePaymentMethod === "CASH" || effectivePaymentMethod === "CARD" || effectivePaymentMethod === "MFS") &&
          !voucherCode.trim() &&
          !(Number(redeemPoints) > 0);

        const queueOfflineBill = async (): Promise<PosSale> => {
          const r2 = (n: number) => Math.round(n * 100) / 100;
          const subtotal = r2(cart.reduce((s, l) => s + l.qty * l.rate, 0));
          const manualDisc = r2(Math.min(discountAmount, subtotal));
          const vatPct = Number(vatPercent) || 0;
          const taxable = Math.max(0, subtotal - manualDisc);
          const vatAmt = r2((taxable * vatPct) / 100);
          const totalAmt = r2(taxable + vatAmt);
          const clientRef =
            typeof crypto !== "undefined" && "randomUUID" in crypto
              ? crypto.randomUUID()
              : `OFF-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          const offlineNumber = `OFF-${Date.now().toString().slice(-6)}`;
          const soldAt = new Date().toISOString();
          const queued: QueuedOfflineSale = {
            clientRef,
            offlineNumber,
            soldAt,
            sessionId: activeSession?.id,
            orderType,
            customerName: customerName.trim() || undefined,
            customerMobile: customerMobile.trim() || undefined,
            tableRef: tableSummary,
            discount: manualDisc,
            vatPercent: vatPct,
            paymentMethod: effectivePaymentMethod as "CASH" | "CARD" | "MFS",
            paidAmount,
            lines: cart.map((l) => ({ itemId: l.item.id, qty: l.qty, rate: l.rate })),
            subtotal,
            vatAmount: vatAmt,
            total: totalAmt,
            changeAmount: Math.max(0, r2(paidAmount - totalAmt)),
            lineDetails: cart.map((l) => ({
              itemId: l.item.id,
              itemName: l.item.name,
              category: l.item.category,
              qty: l.qty,
              rate: l.rate,
              amount: r2(l.qty * l.rate),
            })),
          };
          const nextQueue = await enqueueOfflineSale(counterId, queued);
          setOfflineQueue(nextQueue);
          return {
            id: clientRef,
            number: offlineNumber,
            saleDate: soldAt.slice(0, 10),
            soldAt,
            counterId,
            counterName: counter.name,
            warehouseName: counter.warehouseName,
            customerName: queued.customerName ?? null,
            customerMobile: queued.customerMobile ?? null,
            tableRef: queued.tableRef ?? null,
            subtotal,
            discount: manualDisc,
            vatPercent: vatPct,
            vatAmount: vatAmt,
            total: totalAmt,
            paidAmount,
            changeAmount: queued.changeAmount,
            paymentMethod: queued.paymentMethod,
            voucherCode: null,
            promotions: [],
            voucherAmount: 0,
            pointsAmount: 0,
            pointsRedeemed: 0,
            pointsEarned: 0,
            amountDue: totalAmt,
            status: "COMPLETED",
            voidReason: null,
            createdBy: "Offline Queue",
            voidedBy: null,
            lines: queued.lineDetails.map((l) => ({
              lineId: "", // offline receipt: no server line until it syncs
              itemId: l.itemId,
              itemCode: "",
              itemName: l.itemName,
              category: l.category,
              uom: "",
              qty: l.qty,
              rate: l.rate,
              discount: 0,
              amount: l.amount,
            })),
          };
        };

        if (!isOnline && canQueueOffline) {
          sale = await queueOfflineBill();
          toast.info(`Offline mode: ${sale.number} queued (${taka(sale.total)}) and will auto-sync when online.`);
          setLastSale(sale);
          if (autoPrint) {
            printPosReceipt(sale, {
              counterName: counter.name,
              footer: counter.receiptMessage,
              mushakEnabled: runtimeConfig?.mushakEnabled,
              binNumber: runtimeConfig?.binNumber,
            });
          }
          reset();
          return;
        }

        try {
          sale = await posApi.sell(
            {
              counterId,
              customerName: customerName.trim() || undefined,
              customerMobile: customerMobile.trim() || undefined,
              tableRef: tableSummary,
              discount: discountAmount,
              vatPercent: Number(vatPercent) || 0,
              paymentMethod: effectivePaymentMethod,
              paidAmount,
              paymentSplits: splitMode ? activeSplits : undefined,
              voucherCode: voucherCode.trim() || undefined,
              redeemPoints: Math.floor(Number(redeemPoints) || 0) || undefined,
              redeemOtp: redeemOtp.trim() || undefined,
              managerPin: managerPin.trim() || undefined,
              orderType,
              lines: cart.map((l) => ({
                itemId: l.item.id,
                qty: l.qty,
                rate: l.rate,
                discount: l.discount,
                ...(l.modifiers?.length ? { modifiers: l.modifiers.map((m) => ({ groupId: m.groupId, optionId: m.optionId })) } : {}),
              })),
            },
            token,
          );
        } catch (sellErr) {
          if (canQueueOffline && isNetworkOfflineError(sellErr)) {
            setIsOnline(false);
            sale = await queueOfflineBill();
            toast.info(`Network unreachable: ${sale.number} saved offline and will auto-sync cleanly.`);
            setLastSale(sale);
            if (autoPrint) {
              printPosReceipt(sale, {
                counterName: counter.name,
                footer: counter.receiptMessage,
                mushakEnabled: runtimeConfig?.mushakEnabled,
                binNumber: runtimeConfig?.binNumber,
              });
            }
            reset();
            return;
          }
          throw sellErr;
        }
      }

      toast.success(`${sale.number} completed · ${taka(sale.total)}${sale.changeAmount > 0 ? ` · Change ${taka(sale.changeAmount)}` : ""}`);
      setLastSale(sale);
      if (autoPrint) {
        printPosReceipt(sale, {
          counterName: counter.name,
          footer: counter.receiptMessage,
          mushakEnabled: runtimeConfig?.mushakEnabled,
          binNumber: runtimeConfig?.binNumber,
        });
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
      await posApi.voidSale(voidTarget.id, voidReason.trim(), voidPin.trim() || null);
      toast.success(`${voidTarget.number} voided.`);
      setVoidTarget(null);
      setVoidReason("");
      setVoidPin("");
      reloadAll();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setVoidBusy(false);
    }
  };

  const submitDueCollect = async (e: FormEvent) => {
    e.preventDefault();
    if (!dueTarget) return;
    const amt = Number(dueCollectAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error("Enter a valid collection amount.");
      return;
    }
    setDueCollectBusy(true);
    try {
      const res = await posOrdersApi.collectDue(
        {
          counterId,
          customerMobile: dueTarget.mobile,
          customerName: dueTarget.name,
          amount: amt,
          method: dueCollectMethod,
          note: dueCollectNote.trim() || undefined,
        },
        secure ? deviceToken : null,
      );
      toast.success(`Collected ${taka(amt)} from ${dueTarget.name}.`);
      setDueTarget(null);
      setDueCollectAmount("");
      setDueCollectNote("");
      setLiveData((prev) =>
        prev && prev.counterId === counterId
          ? { ...prev, session: res.session, dueCustomers: res.dueCustomers }
          : bootstrap.data
            ? {
              counterId,
              session: res.session,
              orders: bootstrap.data.orders,
              floor: bootstrap.data.floor,
              sales: bootstrap.data.sales,
              config: bootstrap.data.config,
              dueCustomers: res.dueCustomers,
            }
            : null,
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDueCollectBusy(false);
    }
  };

  const submitCashMovement = async (e: FormEvent) => {
    e.preventDefault();
    if (!cashModal) return;
    const amt = Number(cashAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error("Enter an amount greater than 0.");
      return;
    }
    if (!cashReason.trim()) {
      toast.error("Enter a reason for the cash movement.");
      return;
    }
    setCashBusy(true);
    try {
      const updatedSession = await posOrdersApi.recordSessionCash(
        { counterId, type: cashModal, amount: amt, reason: cashReason.trim() },
        secure ? deviceToken : null,
      );
      toast.success(`${cashModal === "CASH_IN" ? "Cash In" : "Cash Out"} of ${taka(amt)} recorded.`);
      setCashModal(null);
      setCashAmount("");
      setCashReason("");
      setLiveData((prev) =>
        prev && prev.counterId === counterId
          ? { ...prev, session: updatedSession }
          : bootstrap.data
            ? { counterId, session: updatedSession, orders: bootstrap.data.orders, floor: bootstrap.data.floor, sales: bootstrap.data.sales }
            : null,
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setCashBusy(false);
    }
  };

  const activeSession: PosSessionDto | null = session.data ?? null;
  const expectedDrawerCash = activeSession
    ? Math.round(
      (activeSession.openingCash +
        activeSession.totals.byMethod.CASH +
        (activeSession.totals.cashIn ?? 0) -
        (activeSession.totals.cashOut ?? 0) +
        (activeSession.totals.dueCashCollected ?? 0)) *
      100,
    ) / 100
    : 0;
  const occupiedCount = (floor.data ?? []).filter((t) => t.state === "OCCUPIED" || t.state === "READY").length;
  const totalTablesCount = (floor.data ?? []).length;
  const openOrdersList = runningOrders.data ?? [];
  // Line discounts count too (the server checks the same: the cashier's discounts above 15% of the bill).
  const lineDiscountTotal = allBillLines.reduce((t, l) => t + Math.min(Math.max(0, l.discount), l.qty * l.rate), 0);
  const needsDiscountPin =
    !!runtimeConfig?.hasManagerPin && lineDiscountTotal + discountAmount > (rawSubtotal + lineDiscountTotal) * 0.15 + 0.01;
  const hasExtras = Boolean(discount || voucherCode || redeemPoints || Number(vatPercent) > 0 || needsDiscountPin);
  const matchedDueCustomer = customerMobile.trim()
    ? dueCustomers.find((c) => c.mobile.includes(customerMobile.trim()) && c.balance > 0.004)
    : undefined;
  const hasDueSelected = splitMode ? Number(splitAmounts.DUE) > 0.004 : paymentMethod === "DUE";
  const missingDueCustomer = hasDueSelected && !customerName.trim() && !customerMobile.trim();

  return (
    <div className="flex flex-col gap-3">
      {/* Compact Shift & Counter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-4 py-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          {activeSession ? (
            <>
              <span className="inline-flex items-center gap-1.5 font-semibold text-success">
                <span className="size-2 rounded-full bg-success" aria-hidden="true" />
                Shift {activeSession.number}
              </span>
              <span className="text-ink-muted">
                Sales <strong className="text-ink tabular-nums">{activeSession.totals.saleCount}</strong> ({taka(activeSession.totals.salesTotal)})
              </span>
              <span className="text-ink-muted">
                Drawer <strong className="text-ink tabular-nums">{taka(expectedDrawerCash)}</strong>
              </span>
              {((activeSession.totals.cashIn ?? 0) > 0 || (activeSession.totals.cashOut ?? 0) > 0) && (
                <span className="text-xs text-ink-faint tabular-nums">
                  (+{taka(activeSession.totals.cashIn ?? 0)} / −{taka(activeSession.totals.cashOut ?? 0)})
                </span>
              )}
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-medium text-warning">
              <span className="size-2 rounded-full bg-warning" aria-hidden="true" />
              No active cash shift open
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-control px-2.5 text-xs text-ink-muted">
            <input
              type="checkbox"
              checked={autoPrint}
              onChange={(e) => toggleAutoPrint(e.target.checked)}
              className="size-3.5 accent-(--primary)"
            />
            Auto-print 80mm
          </label>
          {serialSupported && (
            <Button
              variant={serialConnected ? "accent" : "ghost"}
              size="sm"
              onClick={() => void toggleThermalPrinter()}
              title={serialConnected ? "USB Thermal Printer connected (click to disconnect)" : "Pair USB/Serial 80mm thermal printer for silent printing"}
            >
              <Usb className="size-3.5" /> {serialConnected ? "Thermal Ready" : "USB Printer"}
            </Button>
          )}
          {!isOnline && (
            <span className="inline-flex h-7 items-center gap-1 rounded-lg border border-warning/40 bg-warning/10 px-2.5 text-xs font-semibold text-warning">
              <WifiOff className="size-3.5" /> Offline
            </span>
          )}
          {offlineQueue.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              loading={syncingOffline}
              disabled={!isOnline}
              onClick={() => void syncOfflineQueue()}
              title="Upload queued offline bills to server"
            >
              <CloudUpload className="size-3.5" /> Sync ({offlineQueue.length})
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={reloadAll} title="Refresh menu, tables & orders">
            <RefreshCw className="size-3.5" /> Refresh
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setDueModalOpen(true)} title="Customer Due Ledger & Collection">
            Due ({dueCustomers.filter((c) => c.balance > 0.004).length})
          </Button>
          {activeSession ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setCashAmount("");
                  setCashReason("");
                  setCashModal("CASH_IN");
                }}
                title="Record Cash In or Cash Out from drawer"
              >
                <Wallet className="size-3.5" /> Cash In / Out
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setShiftCash(String(expectedDrawerCash));
                  setShiftNote("");
                  setShiftModal("close");
                }}
              >
                <Banknote className="size-3.5" /> Close Shift
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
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
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <div className="inline-flex rounded-lg border border-line bg-control p-0.5">
                <button
                  type="button"
                  onClick={() => setLeftTab("menu")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                    leftTab === "menu" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                  )}
                >
                  <UtensilsCrossed className="size-3.5" /> Menu ({catalog.data?.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setLeftTab("tables")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                    leftTab === "tables" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                  )}
                >
                  <LayoutGrid className="size-3.5" /> Floor & Tables
                  {totalTablesCount > 0 && (
                    <span className="rounded bg-control px-1.5 py-px text-xs tabular-nums">
                      {occupiedCount}/{totalTablesCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setLeftTab("orders")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                    leftTab === "orders" ? "bg-surface text-ink shadow-2xs" : "text-ink-muted hover:text-ink",
                  )}
                >
                  <Receipt className="size-3.5" /> Running & Held
                  {openOrdersList.length > 0 && (
                    <span className="rounded bg-accent-soft px-1.5 py-px text-xs font-semibold text-accent-strong tabular-nums">
                      {openOrdersList.length}
                    </span>
                  )}
                </button>
              </div>

              {leftTab === "menu" && (
                <div className="flex flex-1 items-center gap-2 sm:max-w-md">
                  <label className="relative flex-1">
                    <span className="sr-only">Search menu items</span>
                    <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-ink-faint" />
                    <input
                      ref={searchInputRef}
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setSearch("");
                        } else if (e.key === "Enter") {
                          const q = search.trim().toLowerCase();
                          if (!q) return;
                          const exactCode = (catalog.data ?? []).find((i) => i.code.trim().toLowerCase() === q);
                          const match = exactCode ?? (items.length === 1 ? items[0] : null);
                          if (match) {
                            e.preventDefault();
                            add(match);
                            setSearch("");
                          }
                        }
                      }}
                      placeholder="Search or scan barcode ( / or F2 )"
                      className={cn(CONTROL, "h-9 pl-8 pr-2")}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setCompactGrid((v) => !v)}
                    title="Switch between Compact Tiles and Photo Cards"
                    className={cn(
                      "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors",
                      compactGrid
                        ? "border-accent-line bg-accent-soft text-accent-strong"
                        : "border-line bg-surface text-ink-muted hover:text-ink",
                    )}
                  >
                    <LayoutGrid className="size-3.5" />
                    {compactGrid ? "Compact" : "Photos"}
                  </button>
                </div>
              )}
            </div>

            {/* TAB 1: MENU GRID */}
            {leftTab === "menu" && (
              <>
                <div className="flex flex-col gap-3 md:flex-row">
                  {(categories.length > 1 || favouriteCount > 0) && (
                    <aside className="flex shrink-0 gap-2 overflow-x-auto pb-1 md:max-h-[65vh] md:w-52 md:flex-col md:overflow-y-auto md:overflow-x-visible md:border-r md:border-line md:pr-2.5" aria-label="Categories">
                      <button
                        type="button"
                        onClick={() => setActiveCategory("ALL")}
                        className={cn(
                          "flex shrink-0 items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-sm font-semibold transition-colors",
                          activeCategory === "ALL"
                            ? "border-rose-600 bg-rose-600 text-white"
                            : "border-line bg-surface text-ink hover:bg-control",
                        )}
                      >
                        <span className="truncate">All items</span>
                        <span className={cn("rounded-full px-2 py-0.5 text-xs tabular-nums", activeCategory === "ALL" ? "bg-white/20 text-white" : "bg-control text-ink-muted")}>
                          {catalog.data?.length ?? 0}
                        </span>
                      </button>
                      {favouriteCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setActiveCategory("__FAV__")}
                          className={cn(
                            "flex shrink-0 items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-sm font-semibold transition-colors",
                            activeCategory === "__FAV__"
                              ? "border-rose-600 bg-rose-600 text-white"
                              : "border-line bg-surface text-ink hover:bg-control",
                          )}
                        >
                          <span className="inline-flex min-w-0 items-center gap-1.5">
                            <Star className={cn("size-3.5 shrink-0", activeCategory === "__FAV__" ? "fill-current" : "text-warning")} aria-hidden="true" />
                            <span className="truncate">Favourites</span>
                          </span>
                          <span className={cn("rounded-full px-2 py-0.5 text-xs tabular-nums", activeCategory === "__FAV__" ? "bg-white/20 text-white" : "bg-control text-ink-muted")}>
                            {favouriteCount}
                          </span>
                        </button>
                      )}
                      {categories.map(([cat, count]) => {
                        const active = activeCategory === cat;
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setActiveCategory(cat)}
                            className={cn(
                              "flex shrink-0 items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-sm font-semibold transition-colors",
                              active
                                ? "border-rose-600 bg-rose-600 text-white"
                                : "border-line bg-surface text-ink hover:bg-control",
                            )}
                          >
                            <span className="truncate">{cat}</span>
                            <span className={cn("rounded-full px-2 py-0.5 text-xs tabular-nums", active ? "bg-white/20 text-white" : "bg-control text-ink-muted")}>
                              {count}
                            </span>
                          </button>
                        );
                      })}
                    </aside>
                  )}

                  <div className="min-w-0 flex-1">
                    {activeCombos.length > 0 && (
                      <div className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-1">
                        <span className="shrink-0 text-[11px] font-semibold text-ink-faint">Combos:</span>
                        {activeCombos.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => addCombo(c)}
                            className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg border border-accent-line bg-accent-soft/60 px-2.5 py-1 text-xs font-semibold text-accent-strong transition-colors hover:bg-accent-soft"
                          >
                            <span>{c.name}</span>
                            <span className="tabular-nums">{taka(c.price)}</span>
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
                      <div
                        className={cn(
                          "grid max-h-[65vh] overflow-y-auto pr-1",
                          compactGrid
                            ? "grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-1.5"
                            : "grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2",
                        )}
                      >
                    {items.map((item) => {
                      const qtySelected = inCart(item.id);
                      const unlimited = !!item.isService;
                      const left = unlimited ? 999_999 : item.inStock - qtySelected;
                      const out = !unlimited && left <= 0;
                      const isFav = favouriteSet.has(item.id);
                      if (compactGrid) {
                        return (
                          <div
                            key={item.id}
                            className={cn(
                              "group relative flex min-h-[68px] items-center gap-2 rounded-lg border p-2 transition-colors",
                              out && "opacity-45",
                              qtySelected > 0
                                ? "border-primary bg-accent-soft/60 ring-1 ring-primary/40"
                                : "border-line bg-surface hover:border-line-strong hover:bg-control/50",
                            )}
                          >
                            <button
                              type="button"
                              disabled={out}
                              onClick={() => add(item)}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left active:scale-[0.98] disabled:cursor-not-allowed"
                            >
                              {item.imageUrl ? (
                                <div className="size-10 shrink-0 overflow-hidden rounded-md bg-control">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={item.imageUrl}
                                    alt=""
                                    loading="lazy"
                                    onError={(e) => {
                                      e.currentTarget.style.display = "none";
                                    }}
                                    className="size-full object-cover"
                                  />
                                </div>
                              ) : (
                                <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-control text-xs font-semibold text-ink-muted">
                                  {item.name.slice(0, 2).toUpperCase()}
                                </div>
                              )}
                              <div className="min-w-0 flex-1 pr-3">
                                <span className="line-clamp-2 text-xs font-semibold leading-snug text-ink">
                                  <BatchItemMark itemId={item.id} />
                                  {item.name}
                                </span>
                                <div className="mt-1 flex items-center justify-between gap-1">
                                  <span className="text-[13px] font-semibold text-ink tabular-nums">{taka(item.rate)}</span>
                                  {!unlimited && (
                                    <span className={cn("text-[11px] font-medium tabular-nums", out ? "text-danger" : "text-ink-faint")}>
                                      {out ? "Out" : left}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>
                            <button
                              type="button"
                              aria-label={isFav ? `Unpin ${item.name} from favourites` : `Pin ${item.name} to favourites`}
                              onClick={() => toggleFavourite(item.id)}
                              className={cn(
                                "absolute top-0.5 right-0.5 inline-flex size-6 items-center justify-center rounded transition-colors pointer-coarse:size-11",
                                isFav ? "text-warning" : "text-ink-faint opacity-0 group-hover:opacity-100 hover:text-ink focus-visible:opacity-100 pointer-coarse:opacity-100",
                              )}
                            >
                              <Star className={cn("size-3", isFav && "fill-current")} aria-hidden="true" />
                            </button>
                            {qtySelected > 0 && (
                              <span className="pointer-events-none absolute -top-1.5 -right-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-semibold text-primary-fg tabular-nums shadow-xs">
                                ×{qtySelected}
                              </span>
                            )}
                          </div>
                        );
                      }
                      return (
                        <div
                          key={item.id}
                          className={cn(
                            "group relative flex flex-col justify-between overflow-hidden rounded-xl border p-2.5 transition-colors",
                            out && "opacity-45",
                            qtySelected > 0
                              ? "border-primary bg-accent-soft/50 ring-1 ring-primary/60"
                              : "border-line bg-surface hover:border-line-strong hover:bg-control/40",
                          )}
                        >
                          <button
                            type="button"
                            disabled={out}
                            onClick={() => add(item)}
                            className="flex flex-1 flex-col justify-between gap-2 text-left active:scale-[0.98] disabled:cursor-not-allowed"
                          >
                            {item.imageUrl && (
                              <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-control">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={item.imageUrl}
                                  alt={item.name}
                                  loading="lazy"
                                  onError={(e) => {
                                    const box = e.currentTarget.parentElement;
                                    if (box) box.style.display = "none";
                                  }}
                                  className="size-full object-cover"
                                />
                              </div>
                            )}
                            <div className={item.imageUrl ? "pt-0.5" : "pr-6"}>
                              <span className="line-clamp-2 text-[13px] font-semibold leading-snug text-ink">
                                <BatchItemMark itemId={item.id} />
                                {item.name}
                              </span>
                              <span className="mt-0.5 block truncate text-xs text-ink-faint">{item.category}</span>
                            </div>
                            <div className="flex items-end justify-between gap-1 pt-1">
                              <span className="text-sm font-semibold text-ink tabular-nums">{taka(item.rate)}</span>
                              {!unlimited && (
                                <span className={cn("text-[11px] font-medium tabular-nums", out ? "text-danger" : "text-ink-faint")}>
                                  {out ? "Out of stock" : `${left} ${item.uom}`}
                                </span>
                              )}
                            </div>
                          </button>
                          <button
                            type="button"
                            aria-label={isFav ? `Unpin ${item.name} from favourites` : `Pin ${item.name} to favourites`}
                            onClick={() => toggleFavourite(item.id)}
                            className={cn(
                              "absolute top-3 left-3 inline-flex size-7 items-center justify-center rounded-md bg-surface/85 backdrop-blur-xs transition-colors pointer-coarse:size-11",
                              isFav ? "text-warning" : "text-ink-muted opacity-0 group-hover:opacity-100 hover:text-ink focus-visible:opacity-100 pointer-coarse:opacity-100",
                            )}
                          >
                            <Star className={cn("size-3.5", isFav && "fill-current")} aria-hidden="true" />
                          </button>
                          {qtySelected > 0 && (
                            <span className="pointer-events-none absolute top-3.5 right-3.5 inline-flex min-w-6 items-center justify-center rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-fg tabular-nums shadow-xs">
                              ×{qtySelected}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                  </div>
                </div>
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
                  <div className="grid max-h-[60vh] grid-cols-2 gap-6 overflow-y-auto p-3 sm:grid-cols-3 lg:grid-cols-4">
                    {visibleTables.map((t) => {
                      const picked = selectedTables.some((x) => x.id === t.id);
                      const isOccupied = t.state === "OCCUPIED";
                      const isReady = t.state === "READY";
                      const isReserved = t.state === "RESERVED";
                      const elapsed = t.orderId ? minsAgo(t.since) : 0;
                      const cap = Math.max(2, Math.min(12, t.capacity || 4));
                      const hasSides = cap >= 4;
                      const rem = Math.max(2, cap - (hasSides ? 2 : 0));
                      const topChairs = Math.ceil(rem / 2);
                      const botChairs = Math.floor(rem / 2);
                      const chairTone = isReady
                        ? "border-emerald-600 bg-emerald-500"
                        : isOccupied
                          ? "border-orange-600 bg-orange-500"
                          : isReserved
                            ? "border-teal-700 bg-teal-600"
                            : "border-slate-300 bg-white";
                      const boxTone = picked
                        ? "border-rose-600 bg-rose-50 text-rose-800 ring-2 ring-rose-500/30"
                        : isReady
                          ? "border-emerald-300 bg-emerald-100 text-emerald-900"
                          : isOccupied
                            ? "border-orange-300 bg-orange-100 text-orange-900"
                            : isReserved
                              ? "border-teal-300 bg-teal-100 text-teal-900"
                              : "border-slate-200 bg-slate-100 text-slate-700";

                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onTableClick(t)}
                          className={cn(
                            "flex flex-col items-center justify-center gap-1.5 rounded-2xl p-2 transition-colors hover:bg-control/60",
                            cap >= 6 && "sm:col-span-2",
                          )}
                        >
                          <div className="flex items-center justify-center gap-2">
                            {Array.from({ length: topChairs }, (_, i) => (
                              <span key={i} className={cn("h-2.5 w-4 rounded-t-md border", chairTone)} />
                            ))}
                          </div>
                          <div className="flex w-full items-center justify-center gap-1.5">
                            {hasSides && <span className={cn("h-5 w-2.5 rounded-l-md border", chairTone)} />}
                            <div className={cn("flex min-h-20 w-full max-w-[200px] flex-col items-center justify-center gap-0.5 rounded-2xl border px-3 py-2 text-center shadow-2xs", boxTone)}>
                              <span className="text-sm font-bold">{t.tableName}</span>
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold opacity-80 tabular-nums">
                                <Users className="size-3" /> {t.guestCount ?? t.capacity}
                                {t.orderId ? ` · ${taka(t.orderTotal)}` : ""}
                              </span>
                              {t.orderId ? (
                                <span className="text-[10.5px] font-bold">{isReady ? "Food Ready" : `${elapsed}m`}</span>
                              ) : isReserved ? (
                                <span className="text-[10.5px] font-semibold">Reserved</span>
                              ) : (
                                <span className="text-[10.5px] opacity-75">{picked ? "Selected" : "Available"}</span>
                              )}
                            </div>
                            {hasSides && <span className={cn("h-5 w-2.5 rounded-r-md border", chairTone)} />}
                          </div>
                          <div className="flex items-center justify-center gap-2">
                            {Array.from({ length: botChairs }, (_, i) => (
                              <span key={i} className={cn("h-2.5 w-4 rounded-b-md border", chairTone)} />
                            ))}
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
                          "flex flex-col gap-1.5 rounded-lg border p-3 text-left transition-colors hover:border-line-strong",
                          activeOrder?.id === o.id ? "border-primary bg-accent-soft/60" : "border-line bg-surface",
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

            {/* Primary Channel Segmented Control + Delivery Partner Pills */}
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-control p-1">
                {(["DINE_IN", "PICKUP", "DELIVERY"] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setOrderType(type)}
                    className={cn(
                      "rounded-md py-1.5 text-xs font-semibold transition-colors",
                      orderType === type
                        ? "bg-surface text-ink shadow-2xs"
                        : "text-ink-muted hover:text-ink",
                    )}
                  >
                    {ORDER_TYPE_LABELS[type]}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(["FOODPANDA", "PATHAO"] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setOrderType(type)}
                    className={cn(
                      "inline-flex h-8 items-center justify-center rounded-lg border text-xs font-semibold transition-colors",
                      orderType === type
                        ? "border-primary bg-accent-soft text-accent-strong"
                        : "border-line bg-surface text-ink-muted hover:bg-control hover:text-ink",
                    )}
                  >
                    {ORDER_TYPE_LABELS[type]}
                  </button>
                ))}
              </div>
            </div>

            {/* Dine-in Table Selector Bar */}
            {orderType === "DINE_IN" && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-canvas px-3 py-2">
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
                    className={cn(CONTROL, "h-8 w-16 px-2 text-center text-xs tabular-nums")}
                  />
                  <Button variant="secondary" size="sm" onClick={() => setLeftTab("tables")}>
                    <LayoutGrid className="size-3.5" /> Pick Table
                  </Button>
                  {activeOrder && (
                    <Button variant="ghost" size="sm" title="Transfer order to another table" onClick={() => setMoveTableOpen(true)}>
                      <ArrowLeftRight className="size-3.5" /> Move
                    </Button>
                  )}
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

            {/* Sent to Kitchen Lines (if editing an existing order, with item-by-item Split Bill check) */}
            {sentOrderLines.length > 0 && (
              <div className="rounded-lg border border-line bg-canvas/70 p-2.5">
                <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-ink-muted">
                  <span className="inline-flex items-center gap-1">
                    <ChefHat className="size-3.5" /> Already Sent to Kitchen
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const next = !splitCheckMode;
                        setSplitCheckMode(next);
                        if (next && Object.keys(splitLineIds).length === 0) {
                          setSplitLineIds(Object.fromEntries(sentOrderLines.map((l) => [l.id, true])));
                        }
                      }}
                      className={cn(
                        "rounded border px-1.5 py-px text-[10px] font-semibold transition-colors",
                        splitCheckMode ? "border-accent bg-accent-soft text-accent-strong" : "border-line bg-surface text-ink-muted hover:text-ink",
                      )}
                    >
                      {splitCheckMode ? "Cancel Split" : "Split Check"}
                    </button>
                    <span>{sentOrderLines.reduce((t, l) => t + l.qty, 0)} items</span>
                  </div>
                </div>
                <ul className="space-y-1 text-xs">
                  {sentOrderLines.map((l) => (
                    <li key={l.id} className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5 truncate text-ink">
                        {splitCheckMode && (
                          <input
                            type="checkbox"
                            checked={!!splitLineIds[l.id]}
                            onChange={(e) => setSplitLineIds((prev) => ({ ...prev, [l.id]: e.target.checked }))}
                            className="size-3.5 accent-(--accent-strong)"
                          />
                        )}
                        <strong className="tabular-nums">{l.qty} ×</strong> {l.itemName}
                        {l.note && <span className="ml-1 text-[11px] text-warning">({l.note})</span>}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {l.kitchenStatus && (
                          <span className={cn("rounded px-1.5 py-px text-[10px] font-semibold", KITCHEN_BADGE[l.kitchenStatus] ?? "bg-control text-ink-muted")}>
                            {l.kitchenStatus}
                          </span>
                        )}
                        <span className="font-semibold tabular-nums text-ink">{taka(l.amount)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Current Cart Lines */}
            {cart.length === 0 && sentOrderLines.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-line bg-canvas/40 px-4 py-7 text-center">
                <p className="text-xs font-medium text-ink-muted">Tap dishes on the left or scan a barcode to start billing</p>
                <p className="text-xs text-ink-faint">
                  <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 text-[11px]">/</kbd> or{" "}
                  <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 text-[11px]">F2</kbd> search ·{" "}
                  <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 text-[11px]">Enter</kbd> quick add ·{" "}
                  <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 text-[11px]">F8</kbd> reprint
                </p>
              </div>
            ) : cart.length > 0 ? (
              <div className="max-h-[42vh] overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-surface text-xs text-ink-muted">
                    <tr>
                      <th className="py-1.5 text-left font-semibold">Item</th>
                      <th className="w-24 py-1.5 text-center font-semibold">Qty</th>
                      <th className="w-24 py-1.5 text-right font-semibold">Amount</th>
                      <th className="w-7" />
                    </tr>
                  </thead>
                  <tbody>
                    {cart.map((l) => {
                      const unlimited = !!l.item.isService;
                      const amt = lineAmount(l.item.id, Math.max(0, l.qty * l.rate - l.discount));
                      const drawerOpen = openNoteItemId === l.item.id;
                      const hasNote = !!l.note.trim();
                      return (
                        <Fragment key={l.item.id}>
                          <tr className="border-t border-line">
                            <td className="py-2 pr-1">
                              <div className="text-[13px] font-semibold leading-tight text-ink">
                                <BatchItemMark itemId={l.item.id} />
                                {l.item.name}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                <span className="text-xs text-ink-faint tabular-nums">@ {taka(lineRate(l.item.id, l.rate))}</span>
                                <button
                                  type="button"
                                  onClick={() => setOpenNoteItemId(drawerOpen ? null : l.item.id)}
                                  className={cn(
                                    "inline-flex items-center gap-1 rounded border px-2 py-px text-[11px] font-medium transition-colors",
                                    hasNote
                                      ? "border-warning/40 bg-warning/10 text-warning"
                                      : "border-dashed border-line-strong text-ink-faint hover:border-line-strong hover:text-ink",
                                  )}
                                >
                                  {hasNote ? (
                                    <>
                                      <Pencil className="size-2.5" aria-hidden="true" />
                                      {l.note}
                                    </>
                                  ) : (
                                    "+ Note"
                                  )}
                                </button>
                              </div>
                            </td>
                            <td className="py-2">
                              <div className="mx-auto inline-flex items-center rounded-lg border border-line bg-canvas p-0.5">
                                <button
                                  type="button"
                                  aria-label="Decrease quantity"
                                  onClick={() =>
                                    l.qty <= 1
                                      ? setCart(cart.filter((x) => x.item.id !== l.item.id))
                                      : setLine(l.item.id, { qty: l.qty - 1 })
                                  }
                                  className="inline-flex size-6 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink"
                                >
                                  <Minus className="size-3" />
                                </button>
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
                                  className="h-6 w-8 bg-transparent text-center text-xs font-bold text-ink tabular-nums focus:outline-none"
                                />
                                <button
                                  type="button"
                                  aria-label="Increase quantity"
                                  disabled={!unlimited && l.qty + 1 > l.item.inStock}
                                  onClick={() => setLine(l.item.id, { qty: l.qty + 1 })}
                                  className="inline-flex size-6 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink disabled:opacity-40"
                                >
                                  <Plus className="size-3" />
                                </button>
                              </div>
                            </td>
                            <td className="py-2 text-right text-[13px] font-semibold tabular-nums text-ink">{taka(amt)}</td>
                            <td className="py-2 text-right">
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="Remove item"
                                onClick={() => {
                                  if (openNoteItemId === l.item.id) setOpenNoteItemId(null);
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
                          {drawerOpen && (
                            <tr className="bg-canvas/70">
                              <td colSpan={4} className="space-y-2 px-2 py-2.5">
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    autoFocus
                                    value={l.note}
                                    maxLength={120}
                                    placeholder="Kitchen note (e.g. less spicy, no onion…)"
                                    aria-label={`Kitchen note for ${l.item.name}`}
                                    onChange={(e) => setLine(l.item.id, { note: e.target.value })}
                                    className="h-7 flex-1 rounded-lg border border-line bg-surface px-2.5 text-[11px] text-ink placeholder:text-ink-faint focus:border-primary focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setOpenNoteItemId(null)}
                                    className="rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-control"
                                  >
                                    Done
                                  </button>
                                </div>
                                <div className="flex flex-wrap items-center gap-1">
                                  <span className="mr-1 text-[11px] font-medium text-ink-faint">Course:</span>
                                  {COURSE_OPTIONS.map((c) => (
                                    <button
                                      key={c}
                                      type="button"
                                      onClick={() => setLine(l.item.id, { course: l.course === c ? undefined : c })}
                                      className={cn(
                                        "rounded border px-2 py-0.5 text-[11px] font-medium transition-colors",
                                        l.course === c ? "border-primary bg-accent-soft text-accent-strong" : "border-line bg-surface text-ink-muted hover:text-ink",
                                      )}
                                    >
                                      {c}
                                    </button>
                                  ))}
                                  <span className="ml-2 mr-1 text-[11px] font-medium text-ink-faint">Seat:</span>
                                  {SEAT_OPTIONS.map((s) => (
                                    <button
                                      key={s}
                                      type="button"
                                      onClick={() => setLine(l.item.id, { seat: l.seat === s ? undefined : s })}
                                      className={cn(
                                        "rounded border px-1.5 py-0.5 text-[11px] font-medium transition-colors",
                                        l.seat === s ? "border-primary bg-accent-soft text-accent-strong" : "border-line bg-surface text-ink-muted hover:text-ink",
                                      )}
                                    >
                                      {s}
                                    </button>
                                  ))}
                                </div>
                                {activeModifierGroups
                                  .filter((g) => {
                                    const byItem = Array.isArray(g.itemIds) && g.itemIds.length > 0 ? g.itemIds.includes(l.item.id) : false;
                                    const byCat = Array.isArray(g.categories) && g.categories.length > 0
                                      ? g.categories.some((c) => c.toLowerCase() === l.item.category.toLowerCase())
                                      : false;
                                    return byItem || byCat || ((!g.itemIds || g.itemIds.length === 0) && (!g.categories || g.categories.length === 0));
                                  })
                                  .map((g) => (
                                    <div key={g.id} className="flex flex-wrap items-center gap-1">
                                      <span className="mr-1 text-[11px] font-medium text-ink-faint">{g.name}:</span>
                                      {(g.options ?? []).map((opt) => {
                                        const picked = (l.modifiers ?? []).some((m) => m.groupId === g.id && m.optionId === opt.id);
                                        return (
                                          <button
                                            key={opt.id}
                                            type="button"
                                            onClick={() => toggleLineModifier(l, g, opt)}
                                            className={cn(
                                              "rounded border px-2 py-0.5 text-[11px] font-medium transition-colors",
                                              picked ? "border-primary bg-accent-soft text-accent-strong" : "border-line bg-surface text-ink-muted hover:text-ink",
                                            )}
                                          >
                                            {opt.name}
                                            {opt.price > 0 ? ` (+${taka(opt.price)})` : ""}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  ))}
                                <div className="flex flex-wrap gap-1">
                                  {KITCHEN_MODIFIERS.map((mod) => {
                                    const active = l.note.toLowerCase().includes(mod.toLowerCase());
                                    return (
                                      <button
                                        key={mod}
                                        type="button"
                                        onClick={() => setLine(l.item.id, { note: toggleNoteChip(l.note, mod) })}
                                        className={cn(
                                          "rounded border px-2 py-0.5 text-[11px] font-medium transition-colors",
                                          active
                                            ? "border-primary bg-accent-soft text-accent-strong"
                                            : "border-line bg-surface text-ink-muted hover:text-ink",
                                        )}
                                      >
                                        {mod}
                                      </button>
                                    );
                                  })}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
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
            {matchedDueCustomer && (
              <div className="flex items-center justify-between rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-[11px] text-warning">
                <span>
                  Outstanding Due ({matchedDueCustomer.name}): <strong className="tabular-nums">{taka(matchedDueCustomer.balance)}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDueTarget(matchedDueCustomer);
                    setDueCollectAmount(String(matchedDueCustomer.balance));
                    setDueModalOpen(true);
                  }}
                  className="font-bold underline"
                >
                  Collect
                </button>
              </div>
            )}

            {/* Collapsible Discounts, VAT, Voucher & Loyalty */}
            <div className="rounded-lg border border-line bg-canvas/50">
              <button
                type="button"
                onClick={() => setExtrasOpen((o) => !o)}
                className="flex w-full items-center justify-between px-3 py-2 text-xs font-semibold text-ink-muted hover:text-ink"
              >
                <span className="inline-flex items-center gap-1.5">
                  <SlidersHorizontal className="size-3.5" />
                  Discount, VAT, Voucher &amp; Loyalty
                  {hasExtras && <span className="rounded bg-accent-soft px-1.5 py-px text-[11px] text-accent-strong">Active</span>}
                </span>
                {extrasOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </button>
              {extrasOpen && (
                <div className="grid grid-cols-2 gap-2 border-t border-line p-2.5">
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-ink-muted">Invoice Discount</span>
                      <div className="inline-flex overflow-hidden rounded border border-line text-[10px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setDiscountMode("FIXED")}
                          className={cn("px-1.5 py-0.5", discountMode === "FIXED" ? "bg-accent text-white" : "bg-surface text-ink-muted")}
                        >
                          ৳
                        </button>
                        <button
                          type="button"
                          onClick={() => setDiscountMode("PERCENT")}
                          className={cn("px-1.5 py-0.5", discountMode === "PERCENT" ? "bg-accent text-white" : "bg-surface text-ink-muted")}
                        >
                          %
                        </button>
                      </div>
                    </div>
                    <input
                      aria-label={discountMode === "PERCENT" ? "Invoice Discount Percentage" : "Invoice Discount Amount"}
                      type="number"
                      min={0}
                      max={discountMode === "PERCENT" ? 100 : undefined}
                      step="any"
                      placeholder={discountMode === "PERCENT" ? "e.g. 10%" : "0"}
                      value={discount}
                      onChange={(e) => setDiscount(e.target.value)}
                      className={cn(CONTROL, "h-8")}
                    />
                    <div className="mt-1 flex flex-wrap gap-1">
                      {[5, 10, 15, 20].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => {
                            setDiscountMode("PERCENT");
                            setDiscount(String(pct));
                          }}
                          className={cn(
                            "rounded border px-1.5 py-0.5 text-[10px] font-semibold transition-colors",
                            discountMode === "PERCENT" && Number(discount) === pct
                              ? "border-accent bg-accent-soft text-accent-strong"
                              : "border-line bg-surface text-ink-muted hover:text-ink",
                          )}
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  </div>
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
                  {needsDiscountPin && (
                    <TextField
                      label="Manager PIN (Required for >15%)"
                      type="password"
                      value={managerPin}
                      maxLength={20}
                      onChange={(e) => setManagerPin(e.target.value)}
                    />
                  )}
                </div>
              )}
            </div>

            {/* Totals Summary */}
            <dl className="grid grid-cols-2 gap-y-1 rounded-lg border border-line bg-canvas p-3 text-sm">
              <dt className="text-ink-muted">Subtotal</dt>
              <dd className="text-right tabular-nums">{taka(totals.subtotal)}</dd>
              {(quote?.promotions ?? [])
                .filter((p) => p.kind === "PRODUCT_DISCOUNT")
                .map((p) => (
                  <PromoRow key={`p-${p.recordId}`} label={`Offer: ${p.name}`} value={`(−${taka(p.amount)} in prices)`} />
                ))}
              {quote && quote.specialDiscount > 0 && (
                <PromoRow
                  label={`Special: ${quote.promotions.find((p) => p.kind === "SPECIAL_DISCOUNT")?.name ?? "discount"}`}
                  value={`−${taka(quote.specialDiscount)}`}
                />
              )}
              {(quote ? quote.manualDiscount : discountAmount) > 0 && (
                <>
                  <dt className="text-ink-muted">Discount{discountMode === "PERCENT" && discount ? ` (${discount}%)` : ""}</dt>
                  <dd className="text-right tabular-nums">−{taka(quote ? quote.manualDiscount : discountAmount)}</dd>
                </>
              )}
              {totals.vatAmount > 0 && (
                <>
                  <dt className="text-ink-muted">VAT{quote ? ` (${quote.vatPercent}%)` : ""}</dt>
                  <dd className="text-right tabular-nums">{taka(totals.vatAmount)}</dd>
                </>
              )}
              <dt className="border-t border-line pt-1.5 font-semibold text-ink">Total</dt>
              <dd className="border-t border-line pt-1.5 text-right text-lg font-semibold tabular-nums text-ink">{taka(totals.total)}</dd>
              {quote && quote.voucherAmount > 0 && <PromoRow label={`Voucher ${voucherCode.trim()}`} value={`−${taka(quote.voucherAmount)}`} />}
              {quote && quote.pointsAmount > 0 && <PromoRow label={`${quote.pointsRedeemed} points`} value={`−${taka(quote.pointsAmount)}`} />}
              {quote && (quote.voucherAmount > 0 || quote.pointsAmount > 0) && (
                <>
                  <dt className="font-semibold text-ink">To Pay</dt>
                  <dd className="text-right text-lg font-semibold tabular-nums text-accent-strong">{taka(quote.amountDue)}</dd>
                </>
              )}
              {quote && quote.pointsEarned > 0 && <PromoRow label="Points Earned" value={String(quote.pointsEarned)} />}
            </dl>

            {quoteError && (
              <p role="alert" className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-xs text-danger">
                {quoteError}
              </p>
            )}

            {/* Payment Method Pills, 1-Tap Discount Presets & Split Mode */}
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1">
                  {[0, 5, 10, 15].map((pct) => {
                    const active = pct === 0 ? !Number(discount) : discountMode === "PERCENT" && Number(discount) === pct;
                    return (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => {
                          setDiscountMode("PERCENT");
                          setDiscount(pct === 0 ? "" : String(pct));
                        }}
                        className={cn(
                          "rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors",
                          active ? "border-primary bg-accent-soft text-accent-strong" : "border-line bg-surface text-ink-muted hover:text-ink",
                        )}
                      >
                        {pct === 0 ? "No Disc" : `${pct}%`}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = !splitMode;
                    setSplitMode(next);
                    if (next && splitPaidTotal === 0 && amountDue > 0) {
                      setSplitAmounts({
                        CASH: paymentMethod === "CASH" ? String(amountDue) : "",
                        CARD: paymentMethod === "CARD" ? String(amountDue) : "",
                        MFS: paymentMethod === "MFS" ? String(amountDue) : "",
                        VOUCHER: paymentMethod === "VOUCHER" ? String(amountDue) : "",
                        DUE: paymentMethod === "DUE" ? String(amountDue) : "",
                      });
                    }
                  }}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors",
                    splitMode ? "border-primary bg-accent-soft text-accent-strong" : "border-line bg-surface text-ink-muted hover:text-ink",
                  )}
                >
                  <Split className="size-3.5" /> {splitMode ? "Split Active" : "Split Pay"}
                </button>
              </div>
              {!splitMode ? (
                <div className="grid grid-cols-3 gap-1.5">
                  {POS_PAYMENT_METHODS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPaymentMethod(m)}
                      className={cn(
                        "min-h-11 rounded-lg border px-2 py-2 text-xs font-semibold leading-tight transition-colors [overflow-wrap:anywhere]",
                        paymentMethod === m
                          ? "border-primary bg-accent-soft text-accent-strong"
                          : "border-line bg-surface text-ink-muted hover:bg-control hover:text-ink",
                      )}
                    >
                      {PAYMENT_LABELS[m]}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-accent-line bg-canvas p-2.5">
                  {POS_PAYMENT_METHODS.map((m) => (
                    <TextField
                      key={m}
                      label={PAYMENT_LABELS[m]}
                      type="number"
                      min={0}
                      step="any"
                      placeholder="0.00"
                      value={splitAmounts[m]}
                      onChange={(e) => setSplitAmounts((prev) => ({ ...prev, [m]: e.target.value }))}
                    />
                  ))}
                  <div className="col-span-2 flex items-center justify-between border-t border-line pt-1.5 text-xs">
                    <span className="text-ink-muted">
                      Paid: <strong className="text-ink tabular-nums">{taka(paidAmount)}</strong>
                    </span>
                    {splitRemaining > 0.005 ? (
                      <span className="font-semibold text-warning tabular-nums">Remaining: {taka(splitRemaining)}</span>
                    ) : (
                      <span className="font-semibold text-success tabular-nums">Change: {taka(change)}</span>
                    )}
                  </div>
                </div>
              )}
              {missingDueCustomer && (
                <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
                  Enter the customer&apos;s name or mobile number above to record a Due / Credit bill.
                </p>
              )}
            </div>

            {/* Received & Quick Cash Tender */}
            {!splitMode && (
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
                  <div className="rounded-lg border border-line bg-canvas px-3 py-1.5 text-right">
                    <div className="text-xs font-medium text-ink-faint">Change</div>
                    <div className="text-base font-semibold text-ink tabular-nums">{taka(change)}</div>
                  </div>
                </div>
                {paymentMethod === "CASH" && amountDue > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPaid(String(Math.round(amountDue * 100) / 100))}
                      className="h-8 rounded-lg border border-accent-line bg-accent-soft/70 px-2.5 text-xs font-semibold text-accent-strong hover:bg-accent-soft"
                    >
                      Exact
                    </button>
                    {quickCashNotes.map((note) => (
                      <button
                        key={note}
                        type="button"
                        onClick={() => setPaid(String((Number(paid) || 0) + note))}
                        className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink hover:border-line-strong hover:bg-control tabular-nums"
                      >
                        +৳{note}
                      </button>
                    ))}
                    {paid !== "" && (
                      <button
                        type="button"
                        onClick={() => setPaid("")}
                        className="ml-auto text-xs text-ink-faint hover:text-ink"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Restaurant Action Buttons: Clear / Pre-Bill / Hold / KOT + Single Primary Charge CTA */}
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-4 gap-1.5">
                <Button
                  variant="ghost"
                  className="h-10 text-ink-muted"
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
                    setOpenNoteItemId(null);
                    reset();
                  }}
                >
                  Clear
                </Button>
                <Button
                  variant="secondary"
                  className="h-10"
                  disabled={allBillLines.length === 0}
                  title="Print 80mm Guest Check (Pre-Bill) before payment"
                  onClick={() => {
                    const tableSummary =
                      orderType === "DINE_IN" && selectedTables.length > 0
                        ? selectedTables.map((t) => t.name).join(", ")
                        : activeOrder?.tableRef ?? null;
                    printPosPreBill({
                      counterName: counter.name,
                      orderNumber: activeOrder?.number,
                      orderType: ORDER_TYPE_LABELS[orderType],
                      tableRef: tableSummary,
                      customerName: customerName.trim() || null,
                      customerMobile: customerMobile.trim() || null,
                      subtotal: totals.subtotal,
                      discount: quote ? quote.manualDiscount + quote.specialDiscount : discountAmount,
                      vatPercent: quote ? quote.vatPercent : Number(vatPercent) || 0,
                      vatAmount: totals.vatAmount,
                      total: totals.total,
                      amountDue,
                      footer: counter.receiptMessage,
                      lines: [
                        ...sentOrderLines.map((l) => ({
                          itemName: l.itemName,
                          qty: l.qty,
                          rate: l.rate,
                          discount: 0,
                          amount: lineAmount(l.itemId, l.amount),
                        })),
                        ...cart.map((l) => ({
                          itemName: l.item.name,
                          qty: l.qty,
                          rate: lineRate(l.item.id, l.rate),
                          discount: l.discount,
                          amount: lineAmount(l.item.id, Math.max(0, l.qty * l.rate - l.discount)),
                        })),
                      ],
                    });
                  }}
                >
                  <Printer className="size-3.5" /> Pre-Bill
                </Button>
                <Button
                  variant="secondary"
                  className="h-10"
                  loading={holding}
                  disabled={saving || sendingKot || allBillLines.length === 0}
                  onClick={() => void saveOrder("hold")}
                >
                  <PauseCircle className="size-3.5" /> Hold
                </Button>
                <Button
                  variant="secondary"
                  className="h-10"
                  loading={sendingKot}
                  disabled={saving || holding || cart.length === 0}
                  onClick={() => void saveOrder("kot")}
                >
                  <ChefHat className="size-3.5" /> KOT
                </Button>
              </div>
              <Button
                variant="primary"
                className="h-11 w-full justify-between rounded-xl px-4 text-sm font-semibold"
                loading={saving}
                disabled={
                  allBillLines.length === 0 ||
                  cart.some((l) => l.qty <= 0) ||
                  pricing ||
                  !!quoteError ||
                  missingDueCustomer ||
                  paidAmount + 0.005 < amountDue
                }
                onClick={() => void complete()}
              >
                <span>{pricing ? "Calculating…" : activeOrder ? `Charge · ${activeOrder.number}` : "Charge Order"}</span>
                <span className="tabular-nums">{taka(amountDue)}</span>
              </Button>
            </div>

            {/* Last Sale Print Banner */}
            {lastSale && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-xs">
                <span className="text-ink">
                  Last bill <strong className="font-mono">{lastSale.number}</strong> · {taka(lastSale.total)} ({PAYMENT_LABELS[lastSale.paymentMethod]})
                  {lastSale.changeAmount > 0 ? ` · Change ${taka(lastSale.changeAmount)}` : ""}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    printPosReceipt(lastSale, {
                      counterName: counter.name,
                      footer: counter.receiptMessage,
                      mushakEnabled: runtimeConfig?.mushakEnabled,
                      binNumber: runtimeConfig?.binNumber,
                    })
                  }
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
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-ink">Today at {counter.name}</h2>
                {(sales.data ?? []).some((s) => s.status === "COMPLETED" && (s.paymentMethod === "DUE" || s.paymentSplits?.some((sp) => sp.method === "DUE"))) && (
                  <button
                    type="button"
                    onClick={() => setOnlyDueSales((v) => !v)}
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors",
                      onlyDueSales ? "border-warning bg-warning/15 text-warning" : "border-line bg-canvas text-ink-muted hover:text-ink",
                    )}
                  >
                    Due Only (
                    {
                      (sales.data ?? []).filter(
                        (s) => s.status === "COMPLETED" && (s.paymentMethod === "DUE" || s.paymentSplits?.some((sp) => sp.method === "DUE")),
                      ).length
                    }
                    )
                  </button>
                )}
              </div>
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
                    {sales.data
                      .filter(
                        (s) =>
                          !onlyDueSales ||
                          s.paymentMethod === "DUE" ||
                          !!s.paymentSplits?.some((sp) => sp.method === "DUE" && sp.amount > 0),
                      )
                      .map((s) => (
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
                          <td className="py-1.5 text-xs">
                            {s.paymentSplits && s.paymentSplits.length > 1
                              ? s.paymentSplits.map((sp) => PAYMENT_LABELS[sp.method]).join(" + ")
                              : PAYMENT_LABELS[s.paymentMethod]}
                          </td>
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
                                onClick={() =>
                                  printPosReceipt(s, {
                                    counterName: counter.name,
                                    footer: counter.receiptMessage,
                                    mushakEnabled: runtimeConfig?.mushakEnabled,
                                    binNumber: runtimeConfig?.binNumber,
                                  })
                                }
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
                                    setVoidPin("");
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

      {/* Move / Transfer Table Dialog */}
      <Dialog
        open={moveTableOpen && activeOrder !== null}
        onClose={() => !movingTable && setMoveTableOpen(false)}
        title={activeOrder ? `Move ${activeOrder.number} to another table` : "Move Table"}
        description="Select a free table to transfer this running order."
      >
        <div className="grid max-h-72 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
          {(floor.data ?? [])
            .filter((t) => t.state === "FREE" || selectedTables.some((s) => s.id === t.id))
            .map((t) => {
              const current = selectedTables.some((s) => s.id === t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  disabled={movingTable || current}
                  onClick={async () => {
                    if (!activeOrder) return;
                    setMovingTable(true);
                    try {
                      const updated = await posOrdersApi.updateOrder(
                        activeOrder.id,
                        { tables: [{ id: t.id, name: t.tableName }] },
                        secure ? deviceToken : null,
                      );
                      setActiveOrder(updated);
                      setSelectedTables(updated.tables ?? []);
                      toast.success(`${activeOrder.number} moved to ${t.tableName}.`);
                      setMoveTableOpen(false);
                      floor.reload();
                      runningOrders.reload();
                    } catch (err) {
                      toast.error(errorMessage(err));
                    } finally {
                      setMovingTable(false);
                    }
                  }}
                  className={cn(
                    "flex flex-col items-start rounded-lg border p-2.5 text-left text-xs transition-colors disabled:opacity-50",
                    current ? "border-primary bg-accent-soft" : "border-line bg-surface hover:border-line-strong",
                  )}
                >
                  <span className="font-bold text-ink">{t.tableName}</span>
                  <span className="text-[11px] text-ink-muted">{t.floorName} · {t.capacity} seats</span>
                </button>
              );
            })}
        </div>
      </Dialog>

      {/* Open / Close Shift Dialog */}
      <Dialog
        open={shiftModal !== null}
        onClose={() => !shiftBusy && setShiftModal(null)}
        title={shiftModal === "open" ? `Open Shift · ${counter.name}` : `Close Shift · ${activeSession?.number ?? ""}`}
        description={
          shiftModal === "open"
            ? "Count the opening cash float in the drawer before taking orders."
            : activeSession
              ? `Expected drawer cash: ${taka(expectedDrawerCash)} (Opening ${taka(activeSession.openingCash)} + Cash sales ${taka(activeSession.totals.byMethod.CASH)}${activeSession.totals.cashIn ? ` + In ${taka(activeSession.totals.cashIn)}` : ""}${activeSession.totals.cashOut ? ` − Out ${taka(activeSession.totals.cashOut)}` : ""}).`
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

      {/* Drawer Cash In / Cash Out Dialog */}
      <Dialog
        open={cashModal !== null}
        onClose={() => !cashBusy && setCashModal(null)}
        title="Drawer Cash Movement"
        description={
          activeSession
            ? `Shift ${activeSession.number} · Current expected cash: ${taka(expectedDrawerCash)}`
            : "Record petty cash added to or paid out of the drawer."
        }
        onSubmit={submitCashMovement}
        footer={
          <>
            <Button variant="secondary" disabled={cashBusy} onClick={() => setCashModal(null)}>
              Cancel
            </Button>
            <Button type="submit" variant={cashModal === "CASH_OUT" ? "danger" : "primary"} loading={cashBusy}>
              {cashModal === "CASH_OUT" ? "Record Cash Out" : "Record Cash In"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2">
            {(["CASH_IN", "CASH_OUT"] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => setCashModal(kind)}
                className={cn(
                  "rounded-lg border py-2 text-xs font-semibold transition-colors",
                  cashModal === kind
                    ? "border-accent bg-accent-soft text-accent-strong"
                    : "border-line bg-surface text-ink-muted hover:text-ink",
                )}
              >
                {kind === "CASH_IN" ? "+ Cash In (Float / Deposit)" : "− Cash Out (Expense / Drop)"}
              </button>
            ))}
          </div>
          <TextField
            label="Amount (৳)"
            type="number"
            min={0.01}
            step="any"
            required
            placeholder="0.00"
            value={cashAmount}
            onChange={(e) => setCashAmount(e.target.value)}
          />
          <TextField
            label="Reason"
            required
            maxLength={300}
            placeholder={cashModal === "CASH_OUT" ? "e.g. Ice purchase / Rider change" : "e.g. Extra small-change float"}
            value={cashReason}
            onChange={(e) => setCashReason(e.target.value)}
          />
          {(activeSession?.totals.cashMovements?.length ?? 0) > 0 && (
            <div className="max-h-32 overflow-y-auto rounded-lg border border-line bg-canvas p-2 text-xs">
              <div className="mb-1 text-[11px] font-semibold text-ink-muted">This shift&apos;s movements</div>
              <ul className="space-y-1">
                {activeSession!.totals.cashMovements!.map((mv) => (
                  <li key={mv.id} className="flex items-center justify-between gap-2">
                    <span className="truncate text-ink">
                      <strong className={mv.type === "CASH_IN" ? "text-success" : "text-danger"}>
                        {mv.type === "CASH_IN" ? "+" : "−"}
                        {taka(mv.amount)}
                      </strong>{" "}
                      · {mv.reason}
                    </span>
                    <span className="shrink-0 text-[10px] text-ink-faint">{mv.actor}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Dialog>

      {/* Customer Due Ledger & Collection Dialog */}
      <Dialog
        open={dueModalOpen}
        onClose={() => !dueCollectBusy && (setDueModalOpen(false), setDueTarget(null))}
        title={dueTarget ? `Collect Due · ${dueTarget.name}` : "Customer Due Ledger"}
        description={
          dueTarget
            ? `Mobile: ${dueTarget.mobile} · Balance Due: ${taka(dueTarget.balance)}`
            : "Customers with Credit / Due POS balances. Click Collect to receive Cash, Card or bKash."
        }
        onSubmit={dueTarget ? submitDueCollect : undefined}
        footer={
          dueTarget ? (
            <>
              <Button variant="secondary" disabled={dueCollectBusy} onClick={() => setDueTarget(null)}>
                Back
              </Button>
              <Button type="submit" variant="primary" loading={dueCollectBusy}>
                Confirm Collection
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={() => setDueModalOpen(false)}>
              Close
            </Button>
          )
        }
      >
        {dueTarget ? (
          <div className="flex flex-col gap-3">
            <TextField
              label="Collection Amount (৳)"
              type="number"
              min={0.01}
              step="any"
              required
              value={dueCollectAmount}
              onChange={(e) => setDueCollectAmount(e.target.value)}
            />
            <div className="grid grid-cols-3 gap-2">
              {(["CASH", "CARD", "MFS"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setDueCollectMethod(m)}
                  className={cn(
                    "rounded-lg border py-1.5 text-xs font-semibold transition-colors",
                    dueCollectMethod === m ? "border-accent bg-accent-soft text-accent-strong" : "border-line bg-surface text-ink-muted",
                  )}
                >
                  {PAYMENT_LABELS[m]}
                </button>
              ))}
            </div>
            <TextField
              label="Note (optional)"
              maxLength={200}
              placeholder="e.g. Partial settlement"
              value={dueCollectNote}
              onChange={(e) => setDueCollectNote(e.target.value)}
            />
          </div>
        ) : dueCustomers.filter((c) => c.balance > 0.004).length === 0 ? (
          <p className="text-xs text-ink-muted">All Due / Credit bills have been settled.</p>
        ) : (
          <div className="max-h-72 divide-y divide-line overflow-y-auto text-xs">
            {dueCustomers
              .filter((c) => c.balance > 0.004)
              .map((c) => (
                <div key={c.mobile} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <div className="font-bold text-ink">{c.name}</div>
                    <div className="text-ink-muted">
                      {c.mobile} · {c.billCount} bill(s) · Collected {taka(c.collectedTotal)}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <strong className="text-sm text-warning tabular-nums">{taka(c.balance)}</strong>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        setDueTarget(c);
                        setDueCollectAmount(String(c.balance));
                        setDueCollectMethod("CASH");
                        setDueCollectNote("");
                      }}
                    >
                      Collect
                    </Button>
                  </div>
                </div>
              ))}
          </div>
        )}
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
            <Button
              type="submit"
              variant="danger"
              loading={voidBusy}
              disabled={!voidReason.trim() || (!!runtimeConfig?.hasManagerPin && !voidPin.trim())}
            >
              Confirm Void
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <TextField
            label="Reason for voiding"
            required
            maxLength={300}
            placeholder="e.g. Wrong item billed / Customer cancelled"
            value={voidReason}
            onChange={(e) => setVoidReason(e.target.value)}
          />
          {runtimeConfig?.hasManagerPin && (
            <TextField
              label="Manager PIN (Required)"
              type="password"
              required
              maxLength={20}
              placeholder="Enter manager approval PIN"
              value={voidPin}
              onChange={(e) => setVoidPin(e.target.value)}
            />
          )}
        </div>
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
