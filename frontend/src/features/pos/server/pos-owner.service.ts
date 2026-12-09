import { dhakaDayStart, dhakaToday } from "../lib/dhaka-date";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { ownerQuerySchema, type OwnerAlert, type OwnerOverview, type OwnerSession } from "../schemas/pos-owner.schema";
import { PAYMENT_LABELS, POS_PAYMENT_METHODS, type PosPaymentMethod } from "../schemas/pos.schema";
import { saleMethodBreakdown } from "../lib/payment-splits";

/**
 * Owner App figures. A business day runs midnight to midnight in Bangladesh time (UTC+6,
 * no daylight saving), taken from when each bill was made (soldAt).
 */

const num = (value: unknown) => Number(value ?? 0);
const r2 = (n: number) => Math.round(n * 100) / 100;
const OFFSET_MS = 6 * 3_600_000;
const DAY_MS = 86_400_000;
/** A discount this large (share of the bill before discount) is worth a look. */
const BIG_DISCOUNT_SHARE = 0.15;

/** Today's date in Bangladesh. */
export { dhakaToday };
/** Midnight of a Bangladesh business day, as an instant. */
const dayStart = dhakaDayStart;
const dhakaHour = (at: Date) => new Date(at.getTime() + OFFSET_MS).getUTCHours();

/** What the guest paid for a bill: a voucher can lower the amount due below the bill total. */
function amountDue(s: { total: unknown; promotions: unknown }) {
  const promo = (s.promotions && typeof s.promotions === "object" && !Array.isArray(s.promotions) ? s.promotions : {}) as { amountDue?: number };
  return promo.amountDue === undefined ? num(s.total) : num(promo.amountDue);
}

async function totalsBetween(unitIds: string[], from: Date, to: Date) {
  const rows = await db().posSale.findMany({
    where: { businessUnitId: { in: unitIds }, status: "COMPLETED", soldAt: { gte: from, lt: to } },
    select: { total: true, promotions: true },
  });
  return { net: r2(rows.reduce((s, r) => s + amountDue(r), 0)), bills: rows.length };
}

export async function ownerOverview(actor: Actor, raw: unknown): Promise<OwnerOverview> {
  const q = ownerQuerySchema.parse(raw);
  const today = dhakaToday();
  const date = q.date ?? today;
  if (date > today) throw badRequest("Pick today or an earlier day.");
  const isToday = date === today;
  const now = new Date();

  const allUnits = await scopedBusinessUnitIds(actor);
  const counterUnits = await db().posCounter.findMany({
    where: { businessUnitId: { in: allUnits } },
    select: { businessUnitId: true, businessUnit: { select: { name: true } } },
    distinct: ["businessUnitId"],
  });
  const units = counterUnits.map((c) => ({ id: c.businessUnitId, name: c.businessUnit.name })).sort((a, b) => a.name.localeCompare(b.name));
  if (q.businessUnitId && !units.some((u) => u.id === q.businessUnitId)) throw badRequest("That business unit has no POS counter you can see.");
  const unitIds = q.businessUnitId ? [q.businessUnitId] : units.map((u) => u.id);

  const start = dayStart(date);
  const end = new Date(start.getTime() + DAY_MS);
  // Compare like with like: today so far against the same hours of the other days.
  const span = isToday ? now.getTime() - start.getTime() : DAY_MS;
  const yStart = new Date(start.getTime() - DAY_MS);
  const wStart = new Date(start.getTime() - 7 * DAY_MS);

  const [sales, yesterday, lastWeek, counters, sessions, cancelled] = await Promise.all([
    db().posSale.findMany({
      where: { businessUnitId: { in: unitIds }, soldAt: { gte: start, lt: end } },
      select: {
        number: true,
        counterId: true,
        soldAt: true,
        status: true,
        subtotal: true,
        discount: true,
        vatAmount: true,
        total: true,
        paidAmount: true,
        changeAmount: true,
        promotions: true,
        paymentMethod: true,
        createdBy: true,
        voidReason: true,
        voidedBy: true,
        voidedAt: true,
        tableRef: true,
        lines: { select: { itemId: true, qty: true, amount: true, item: { select: { name: true, category: { select: { name: true } } } } } },
      },
      orderBy: { soldAt: "asc" },
    }),
    totalsBetween(unitIds, yStart, new Date(yStart.getTime() + span)),
    totalsBetween(unitIds, wStart, new Date(wStart.getTime() + span)),
    db().posCounter.findMany({ where: { businessUnitId: { in: unitIds } }, select: { id: true, code: true, name: true, isActive: true }, orderBy: { code: "asc" } }),
    db().posSession.findMany({
      where: {
        businessUnitId: { in: unitIds },
        OR: [...(isToday ? [{ status: "OPEN" }] : []), { openedAt: { gte: start, lt: end } }, { closedAt: { gte: start, lt: end } }],
      },
      select: { id: true, counterId: true, number: true, status: true, openingCash: true, openedBy: true, openedAt: true, closedAt: true, expectedCash: true, closingCash: true },
      orderBy: { openedAt: "desc" },
    }),
    db().posOrder.findMany({
      where: { businessUnitId: { in: unitIds }, status: "CANCELLED", cancelledAt: { gte: start, lt: end }, tickets: { some: {} } },
      select: { number: true, tableRef: true, cancelReason: true, cancelledAt: true, updatedBy: true, lines: { select: { qty: true, rate: true } } },
    }),
  ]);

  // ── Sales ──
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, net: 0, bills: 0 }));
  const methods = new Map<PosPaymentMethod, { amount: number; bills: number }>(POS_PAYMENT_METHODS.map((m) => [m, { amount: 0, bills: 0 }]));
  const byCounter = new Map<string, { net: number; bills: number }>();
  const items = new Map<string, { name: string; category: string; qty: number; amount: number }>();
  const totals = { net: 0, bills: 0, discount: 0, vat: 0, voids: 0, voidTotal: 0 };
  const alerts: OwnerAlert[] = [];
  const counterName = new Map(counters.map((c) => [c.id, c.name]));

  for (const s of sales) {
    const due = amountDue(s);
    if (s.status === "VOIDED") {
      totals.voids += 1;
      totals.voidTotal += due;
      alerts.push({
        kind: "VOID",
        at: (s.voidedAt ?? s.soldAt).toISOString(),
        title: `Bill ${s.number} voided`,
        detail: `${s.voidedBy ?? "Someone"} · ${counterName.get(s.counterId) ?? ""}${s.voidReason ? ` · “${s.voidReason}”` : ""}`,
        amount: r2(due),
      });
      continue;
    }
    totals.net += due;
    totals.bills += 1;
    totals.discount += num(s.discount);
    totals.vat += num(s.vatAmount);
    const h = hours[dhakaHour(s.soldAt)];
    h.net += due;
    h.bills += 1;
    const b = saleMethodBreakdown(s);
    for (const method of POS_PAYMENT_METHODS) {
      if (b[method] > 0.004) {
        const m = methods.get(method)!;
        m.amount += b[method];
        m.bills += 1;
      }
    }
    const c = byCounter.get(s.counterId) ?? { net: 0, bills: 0 };
    c.net += due;
    c.bills += 1;
    byCounter.set(s.counterId, c);
    for (const l of s.lines) {
      const it = items.get(l.itemId) ?? { name: l.item.name, category: l.item.category?.name ?? "Uncategorised", qty: 0, amount: 0 };
      it.qty += num(l.qty);
      it.amount += num(l.amount);
      items.set(l.itemId, it);
    }
    const before = num(s.subtotal);
    if (num(s.discount) > 0 && before > 0 && num(s.discount) / before >= BIG_DISCOUNT_SHARE) {
      alerts.push({
        kind: "DISCOUNT",
        at: s.soldAt.toISOString(),
        title: `${Math.round((num(s.discount) / before) * 100)}% discount on ${s.number}`,
        detail: `${s.createdBy} · ${counterName.get(s.counterId) ?? ""}${s.tableRef ? ` · ${s.tableRef}` : ""}`,
        amount: r2(num(s.discount)),
      });
    }
  }

  for (const o of cancelled) {
    alerts.push({
      kind: "CANCELLED",
      at: (o.cancelledAt ?? new Date()).toISOString(),
      title: `Order ${o.number} cancelled after the kitchen got it`,
      detail: `${o.updatedBy ?? ""}${o.tableRef ? ` · ${o.tableRef}` : ""}${o.cancelReason ? ` · “${o.cancelReason}”` : ""}`,
      amount: r2(o.lines.reduce((s, l) => s + num(l.qty) * num(l.rate), 0)),
    });
  }

  // ── Cash sessions: the latest one per counter ──
  const latest = new Map<string, (typeof sessions)[number]>();
  for (const s of sessions) if (!latest.has(s.counterId)) latest.set(s.counterId, s);
  const openIds = [...latest.values()].filter((s) => s.status === "OPEN").map((s) => s.id);
  const cashBySession = new Map<string, number>();
  if (openIds.length) {
    const cash = await db().posSale.findMany({
      where: { sessionId: { in: openIds }, status: "COMPLETED", paymentMethod: "CASH" },
      select: { sessionId: true, paidAmount: true, changeAmount: true },
    });
    for (const c of cash) cashBySession.set(c.sessionId!, (cashBySession.get(c.sessionId!) ?? 0) + num(c.paidAmount) - num(c.changeAmount));
  }
  const sessionOf = (counterId: string): OwnerSession => {
    const s = latest.get(counterId);
    if (!s) return { status: "NONE", number: null, openedBy: null, openedAt: null, closedAt: null, expectedCash: null, closingCash: null, variance: null };
    const open = s.status === "OPEN";
    const expected = open ? r2(num(s.openingCash) + (cashBySession.get(s.id) ?? 0)) : s.expectedCash === null ? null : num(s.expectedCash);
    const closing = s.closingCash === null ? null : num(s.closingCash);
    return {
      status: open ? "OPEN" : "CLOSED",
      number: s.number,
      openedBy: s.openedBy,
      openedAt: s.openedAt.toISOString(),
      closedAt: s.closedAt?.toISOString() ?? null,
      expectedCash: expected,
      closingCash: closing,
      variance: !open && closing !== null && expected !== null ? r2(closing - expected) : null,
    };
  };
  for (const s of latest.values()) {
    if (s.status !== "CLOSED" || s.closingCash === null || s.expectedCash === null) continue;
    const variance = r2(num(s.closingCash) - num(s.expectedCash));
    if (Math.abs(variance) < 1) continue;
    alerts.push({
      kind: "VARIANCE",
      at: (s.closedAt ?? s.openedAt).toISOString(),
      title: `${counterName.get(s.counterId) ?? "Counter"}: cash ${variance < 0 ? "short" : "over"}`,
      detail: `${s.number} · counted Tk ${num(s.closingCash).toLocaleString("en-IN")} of Tk ${num(s.expectedCash).toLocaleString("en-IN")} expected`,
      amount: Math.abs(variance),
    });
  }

  // ── Now (today only) ──
  let live: OwnerOverview["live"] = null;
  if (isToday) {
    const [running, tickets, readyToday] = await Promise.all([
      db().posOrder.findMany({ where: { businessUnitId: { in: unitIds }, status: { in: ["OPEN", "HELD", "BILLING"] } }, select: { lines: { select: { qty: true, rate: true } } } }),
      db().posKitchenTicket.findMany({
        where: { businessUnitId: { in: unitIds }, status: { in: ["QUEUED", "PREPARING", "READY"] }, createdAt: { gte: new Date(now.getTime() - 12 * 3_600_000) } },
        select: { status: true, createdAt: true },
      }),
      db().posKitchenTicket.findMany({ where: { businessUnitId: { in: unitIds }, readyAt: { gte: start, lt: end } }, select: { createdAt: true, readyAt: true } }),
    ]);
    const waiting = tickets.filter((t) => t.status !== "READY");
    const oldest = waiting.reduce<Date | null>((min, t) => (!min || t.createdAt < min ? t.createdAt : min), null);
    const prep = readyToday.map((t) => (t.readyAt!.getTime() - t.createdAt.getTime()) / 60_000).filter((m) => m >= 0 && m < 240);
    live = {
      runningOrders: running.length,
      runningValue: r2(running.reduce((s, o) => s + o.lines.reduce((t, l) => t + num(l.qty) * num(l.rate), 0), 0)),
      queued: tickets.filter((t) => t.status === "QUEUED").length,
      preparing: tickets.filter((t) => t.status === "PREPARING").length,
      ready: tickets.filter((t) => t.status === "READY").length,
      oldestWaitMin: oldest ? Math.floor((now.getTime() - oldest.getTime()) / 60_000) : null,
      avgPrepMin: prep.length ? Math.round(prep.reduce((a, b) => a + b, 0) / prep.length) : null,
    };
  }

  const shownCounters = counters.filter((c) => c.isActive || byCounter.has(c.id) || latest.has(c.id));
  return {
    date,
    isToday,
    asOf: now.toISOString(),
    units,
    businessUnitId: q.businessUnitId ?? null,
    sales: {
      net: r2(totals.net),
      bills: totals.bills,
      avgBill: totals.bills ? r2(totals.net / totals.bills) : 0,
      discount: r2(totals.discount),
      vat: r2(totals.vat),
      voids: totals.voids,
      voidTotal: r2(totals.voidTotal),
    },
    compare: { yesterday, lastWeek, upToNow: isToday },
    hours: hours.map((h) => ({ ...h, net: r2(h.net) })),
    methods: POS_PAYMENT_METHODS.map((m) => ({ method: m, label: PAYMENT_LABELS[m], amount: r2(methods.get(m)!.amount), bills: methods.get(m)!.bills })),
    counters: shownCounters
      .map((c) => ({ id: c.id, code: c.code, name: c.name, net: r2(byCounter.get(c.id)?.net ?? 0), bills: byCounter.get(c.id)?.bills ?? 0, session: sessionOf(c.id) }))
      .sort((a, b) => b.net - a.net || a.code.localeCompare(b.code)),
    topItems: [...items.values()]
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 8)
      .map((i) => ({ ...i, qty: r2(i.qty), amount: r2(i.amount) })),
    alerts: alerts.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50),
    live,
  };
}
