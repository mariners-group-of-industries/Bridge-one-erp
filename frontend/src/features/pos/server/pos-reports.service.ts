import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { toDbDate } from "@/features/sales/lib/dates";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { PAYMENT_LABELS, POS_PAYMENT_METHODS, type PosPaymentMethod } from "../schemas/pos.schema";
import { saleMethodBreakdown } from "../lib/payment-splits";

const num = (value: unknown) => Number(value ?? 0);
const r2 = (n: number) => Math.round(n * 100) / 100;

const COUNTER_COLORS = ["bg-blue-600", "bg-emerald-600", "bg-amber-600", "bg-purple-600", "bg-rose-600", "bg-cyan-600"];
const PAYMENT_STYLE: Record<PosPaymentMethod, { color: string; badge: string }> = {
  CASH: { color: "bg-emerald-500", badge: "text-emerald-700 bg-emerald-50 border-emerald-200" },
  CARD: { color: "bg-blue-500", badge: "text-blue-700 bg-blue-50 border-blue-200" },
  MFS: { color: "bg-pink-500", badge: "text-pink-700 bg-pink-50 border-pink-200" },
  VOUCHER: { color: "bg-purple-500", badge: "text-purple-700 bg-purple-50 border-purple-200" },
  DUE: { color: "bg-amber-500", badge: "text-amber-700 bg-amber-50 border-amber-200" },
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface PosDashboard {
  counters: { code: string; name: string; floor: string; freq: number; val: number; color: string }[];
  payments: { name: string; freq: number; val: number; color: string; badge: string }[];
  topItems: { rank: number; name: string; category: string; freq: number; val: number }[];
  topCustomers: { rank: number; name: string; mobile: string; freq: number; val: number; tier: "Platinum" | "Gold" | "Silver" }[];
  summary: { invoices: number; gross: number; vat: number; discount: number; net: number };
  monthly: { month: string; sales: number; orders: number }[];
  quarterly: { month: string; sales: number; orders: number }[];
}

const saleSelect = {
  saleDate: true,
  subtotal: true,
  discount: true,
  vatAmount: true,
  total: true,
  paidAmount: true,
  changeAmount: true,
  promotions: true,
  paymentMethod: true,
  customerName: true,
  customerMobile: true,
  counter: { select: { code: true, name: true, floorName: true } },
  lines: { select: { itemId: true, qty: true, amount: true, item: { select: { name: true, category: { select: { name: true } } } } } },
} as const;

/** Counter, payment, item and customer figures of a period, and the sales trend of a year. */
export async function posDashboard(actor: Actor, q: { from: string; to: string; year: number }): Promise<PosDashboard> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const base = { businessUnitId: { in: unitIds }, status: "COMPLETED" as const };
  const [sales, yearSales] = await Promise.all([
    db().posSale.findMany({ where: { ...base, saleDate: { gte: toDbDate(q.from), lte: toDbDate(q.to) } }, select: saleSelect }),
    db().posSale.findMany({
      where: { ...base, saleDate: { gte: toDbDate(`${q.year}-01-01`), lte: toDbDate(`${q.year}-12-31`) } },
      select: { saleDate: true, total: true },
    }),
  ]);

  const counters = new Map<string, PosDashboard["counters"][number]>();
  const payments = new Map<PosPaymentMethod, { freq: number; val: number }>(POS_PAYMENT_METHODS.map((m) => [m, { freq: 0, val: 0 }]));
  const items = new Map<string, { name: string; category: string; freq: number; val: number }>();
  const customers = new Map<string, { name: string; mobile: string; freq: number; val: number }>();
  const summary = { invoices: 0, gross: 0, vat: 0, discount: 0, net: 0 };

  for (const s of sales) {
    const total = num(s.total);
    const c = counters.get(s.counter.code) ?? { code: s.counter.code, name: s.counter.name, floor: s.counter.floorName ?? "", freq: 0, val: 0, color: "" };
    c.freq += 1;
    c.val += total;
    counters.set(s.counter.code, c);
    const b = saleMethodBreakdown(s);
    for (const method of POS_PAYMENT_METHODS) {
      if (b[method] > 0.004) {
        const p = payments.get(method)!;
        p.freq += 1;
        p.val += b[method];
      }
    }
    for (const l of s.lines) {
      const it = items.get(l.itemId) ?? { name: l.item.name, category: l.item.category?.name ?? "Uncategorised", freq: 0, val: 0 };
      it.freq += num(l.qty);
      it.val += num(l.amount);
      items.set(l.itemId, it);
    }
    if (s.customerName || s.customerMobile) {
      const key = s.customerMobile || s.customerName!;
      const cu = customers.get(key) ?? { name: s.customerName ?? "", mobile: s.customerMobile ?? "", freq: 0, val: 0 };
      cu.freq += 1;
      cu.val += total;
      customers.set(key, cu);
    }
    summary.invoices += 1;
    summary.gross += num(s.subtotal);
    summary.vat += num(s.vatAmount);
    summary.discount += num(s.discount);
    summary.net += total;
  }

  const monthly = MONTHS.map((m) => ({ month: `${m} ${String(q.year).slice(-2)}`, sales: 0, orders: 0 }));
  for (const s of yearSales) {
    const m = monthly[s.saleDate.getUTCMonth()];
    m.sales += num(s.total);
    m.orders += 1;
  }
  const quarterly = [0, 1, 2, 3].map((qi) => ({
    month: `Q${qi + 1} ${q.year}`,
    sales: r2(monthly.slice(qi * 3, qi * 3 + 3).reduce((t, m) => t + m.sales, 0)),
    orders: monthly.slice(qi * 3, qi * 3 + 3).reduce((t, m) => t + m.orders, 0),
  }));

  return {
    counters: [...counters.values()].sort((a, b) => b.val - a.val).map((c, i) => ({ ...c, val: r2(c.val), color: COUNTER_COLORS[i % COUNTER_COLORS.length] })),
    payments: POS_PAYMENT_METHODS.map((m) => ({ name: PAYMENT_LABELS[m], freq: payments.get(m)!.freq, val: r2(payments.get(m)!.val), ...PAYMENT_STYLE[m] })),
    topItems: [...items.values()].sort((a, b) => b.val - a.val).slice(0, 10).map((it, i) => ({ rank: i + 1, ...it, freq: r2(it.freq), val: r2(it.val) })),
    // Tiers by rank among the period's best customers.
    topCustomers: [...customers.values()]
      .sort((a, b) => b.val - a.val)
      .slice(0, 10)
      .map((cu, i) => ({ rank: i + 1, ...cu, val: r2(cu.val), tier: i < 2 ? "Platinum" : i < 5 ? "Gold" : "Silver" })),
    summary: { invoices: summary.invoices, gross: r2(summary.gross), vat: r2(summary.vat), discount: r2(summary.discount), net: r2(summary.net) },
    monthly: monthly.map((m) => ({ ...m, sales: r2(m.sales) })),
    quarterly,
  };
}
