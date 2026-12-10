import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, dateRange, distributorInOffice, num, r2, r3, selectedOffice, unitIds } from "./common";
import { inSerialOrder } from "./item-serial-order";
import { primarySecondaryReport, type PrimarySecondaryRow } from "./primary-secondary.service";
import { areaUnder } from "./retail-order.service";
import { outletInScope } from "./sr-scope";
import { territoryFilters } from "./territory.service";

/**
 * Division Wise Report (as on Managerium's RTM Sales Reports): From – To, one row per
 * Territory (the Sales Setup layer above the Base Point) with its places above it, adding up
 * its distributors (by their Base Point) from the Primary Vs Secondary figures:
 *
 *  - PRI. Target: no lifting target is kept yet: 0; Order %: Order ÷ PRI. Target.
 *  - Order: Sales Orders Approved / Completed; Delivery: submitted Sales Deliveries;
 *    Delivery %: Delivery ÷ Order.
 *  - Collection: submitted Sales Collections = Bill Collection (against invoices) + Advance.
 *  - IMS Target / IMS / IMS %: Distributor Wise Value targets against net secondary sales.
 *  - Market Coll.: outlet collections; Market Coll. %: Market Coll. ÷ IMS.
 *  - As of Due: the distributors' balance on To Date.
 *  - Month 1 – 3: IMS of the three months before From Date's month (oldest first).
 *
 * Details (divisionWiseDetail): a territory's distributors, its IMS by item (PG Report) and by
 * item category (PG Summary, built on screen), and its sales force (SO/TO Details).
 */

const opt = (v: unknown) => (v === "" || v === null ? undefined : v);
const optUuid = z.preprocess(opt, z.guid().optional());

const base = {
  from: z.string().regex(DATE, "Pick the From Date."),
  to: z.string().regex(DATE, "Pick the To Date."),
  aboveId: optUuid,
  basePointId: optUuid,
  routeId: optUuid,
  marketId: optUuid,
};
const reportSchema = z.object(base).refine((f) => f.from <= f.to, { message: "To Date must be on or after From Date.", path: ["to"] });
const detailSchema = z
  .object({ ...base, territoryId: z.string().min(1), kind: z.enum(["DISTRIBUTOR", "PG", "SOTO"]) })
  .refine((f) => f.from <= f.to, { message: "To Date must be on or after From Date.", path: ["to"] });

const UNASSIGNED = "unassigned";

interface Figures {
  priTarget: number;
  order: number;
  orderPct: number | null;
  delivery: number;
  deliveryPct: number | null;
  collection: number;
  billCollection: number;
  advance: number;
  imsTarget: number;
  ims: number;
  imsPct: number | null;
  marketColl: number;
  marketCollPct: number | null;
  asOfDue: number;
  months: [number, number, number];
}
export interface DivisionRow extends Figures {
  /** The Territory node (or "unassigned": distributors without a Base Point in Sales Setup). */
  territoryId: string;
  geo: string[];
  distributors: number;
}
export interface DivisionReport {
  layers: string[];
  /** Labels of Month 1 – 3 ("Sep 2026"). */
  monthLabels: [string, string, string];
  rows: DivisionRow[];
}

const pct = (part: number, whole: number) => (whole > 0 ? r2((part / whole) * 100) : null);
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The three months before `from`'s month, oldest first: [YYYY-MM-01, YYYY-MM-last]. */
function priorMonths(from: string) {
  const y = Number(from.slice(0, 4));
  const m = Number(from.slice(5, 7));
  return [3, 2, 1].map((back) => {
    const d = new Date(Date.UTC(y, m - 1 - back, 1));
    const yy = d.getUTCFullYear();
    const mm = d.getUTCMonth() + 1;
    const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    const p = `${yy}-${String(mm).padStart(2, "0")}`;
    return { from: `${p}-01`, to: `${p}-${String(last).padStart(2, "0")}`, label: `${MONTH_SHORT[mm - 1]} ${yy}` };
  });
}

/** Sales Setup layers above the Base Point and where each distributor's Base Point sits. */
async function territoryOf(actor: Actor, ids: string[]) {
  const territory = await territoryFilters(actor);
  const nodes = new Map(territory.layers.flatMap((l) => l.nodes.map((n) => [n.id, n] as const)));
  const bpIds = new Set(territory.basePoints.map((b) => b.id));
  const bpLayer = territory.layers.find((l) => l.nodes.some((n) => bpIds.has(n.id)));
  const geoLayers = territory.layers.filter((l) => !bpLayer || l.level < bpLayer.level);
  const rowLayer = geoLayers[geoLayers.length - 1];
  const rowNodes = new Set(rowLayer?.nodes.map((n) => n.id) ?? []);
  const customers = ids.length ? await db().customer.findMany({ where: { id: { in: ids } }, select: { id: true, basePointId: true } }) : [];
  const of = new Map(customers.map((c) => [c.id, (c.basePointId && nodes.get(c.basePointId)?.path.find((id) => rowNodes.has(id))) || UNASSIGNED]));
  const geo = (territoryId: string) => {
    const out = geoLayers.map(() => "");
    if (territoryId === UNASSIGNED) {
      out[out.length - 1] = "No Base Point";
      return out;
    }
    for (const id of nodes.get(territoryId)?.path ?? []) {
      const i = geoLayers.findIndex((l) => l.nodes.some((n) => n.id === id));
      if (i >= 0) out[i] = nodes.get(id)?.name ?? "";
    }
    return out;
  };
  return { territory, nodes, layers: geoLayers.map((l) => l.name), of, geo };
}

/** IMS (deliveries − posted returns) per distributor in a period, in the area. */
async function imsBy(units: string[], ids: string[], where: object, from: string, to: string) {
  const period = dateRange(from, to);
  const scoped = { businessUnitId: { in: units }, distributorId: { in: ids }, ...where };
  const [out, back] = await Promise.all([
    db().rtmDelivery.groupBy({ by: ["distributorId"], where: { ...scoped, status: { not: "CANCELLED" }, deliveryDate: period } as Prisma.RtmDeliveryWhereInput, _sum: { total: true } }),
    db().rtmReturn.groupBy({ by: ["distributorId"], where: { ...scoped, status: "COMPLETED", returnDate: period } as Prisma.RtmReturnWhereInput, _sum: { total: true } }),
  ]);
  const ims = new Map<string, number>();
  for (const r of out) ims.set(r.distributorId, (ims.get(r.distributorId) ?? 0) + num(r._sum.total));
  for (const r of back) ims.set(r.distributorId, (ims.get(r.distributorId) ?? 0) - num(r._sum.total));
  return ims;
}

async function secondaryWhere(actor: Actor, f: z.infer<typeof reportSchema>) {
  const picked = f.marketId || f.routeId || f.basePointId || f.aboveId;
  const under = picked ? (await areaUnder(actor, f)).under : undefined;
  return { AND: [under ? { outlet: { areas: { some: { nodeId: { in: under } } } } } : {}, await outletInScope(actor)] };
}

function total(list: (PrimarySecondaryRow & { bill: number; advance: number; months: number[] })[]): Figures {
  const s = (k: keyof PrimarySecondaryRow | "bill" | "advance") => list.reduce((t, r) => t + (r[k] as number), 0);
  const order = s("order");
  const delivery = s("delivery");
  const ims = s("ims");
  const imsTarget = s("imsTarget");
  const marketColl = s("outletCollection");
  const bill = s("bill");
  const advance = s("advance");
  return {
    priTarget: 0,
    order: r2(order),
    orderPct: null,
    delivery: r2(delivery),
    deliveryPct: pct(delivery, order),
    collection: r2(bill + advance),
    billCollection: r2(bill),
    advance: r2(advance),
    imsTarget: r2(imsTarget),
    ims: r2(ims),
    imsPct: pct(ims, imsTarget),
    marketColl: r2(marketColl),
    marketCollPct: pct(marketColl, ims),
    asOfDue: r2(s("asOfDue")),
    months: [0, 1, 2].map((i) => r2(list.reduce((t, r) => t + r.months[i], 0))) as [number, number, number],
  };
}

/** Per distributor: the Primary Vs Secondary row, collections by kind and the three prior months' IMS. */
async function distributorFigures(actor: Actor, f: z.infer<typeof reportSchema>) {
  const rows = await primarySecondaryReport(actor, f);
  const units = await unitIds(actor);
  const ids = rows.map((r) => r.distributorId);
  const months = priorMonths(f.from);
  const where = await secondaryWhere(actor, f);
  const [kinds, ...monthIms] = await Promise.all([
    ids.length
      ? db().salesCollection.groupBy({ by: ["customerId", "kind"], where: { businessUnitId: { in: units }, customerId: { in: ids }, status: "SUBMITTED", collectionDate: dateRange(f.from, f.to) }, _sum: { amount: true } })
      : Promise.resolve([]),
    ...months.map((m) => (ids.length ? imsBy(units, ids, where, m.from, m.to) : Promise.resolve(new Map<string, number>()))),
  ]);
  const bill = new Map<string, number>();
  const advance = new Map<string, number>();
  for (const k of kinds) {
    const target = k.kind === "ADVANCE" ? advance : bill;
    target.set(k.customerId, (target.get(k.customerId) ?? 0) + num(k._sum.amount));
  }
  return {
    units,
    where,
    monthLabels: months.map((m) => m.label) as [string, string, string],
    rows: rows.map((r) => ({ ...r, bill: bill.get(r.distributorId) ?? 0, advance: advance.get(r.distributorId) ?? 0, months: monthIms.map((m) => m.get(r.distributorId) ?? 0) })),
  };
}

export async function divisionWiseReport(actor: Actor, raw: unknown): Promise<DivisionReport> {
  const f = reportSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  const { rows, monthLabels } = await distributorFigures(actor, f);
  const { layers, of, geo } = await territoryOf(actor, rows.map((r) => r.distributorId));
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const t = of.get(r.distributorId) ?? UNASSIGNED;
    groups.set(t, [...(groups.get(t) ?? []), r]);
  }
  const out = [...groups].map(([territoryId, list]) => ({ territoryId, geo: geo(territoryId), distributors: list.length, ...total(list) }));
  out.sort((a, b) => (a.territoryId === UNASSIGNED ? 1 : 0) - (b.territoryId === UNASSIGNED ? 1 : 0) || a.geo.join("\u0000").localeCompare(b.geo.join("\u0000")));
  return { layers, monthLabels, rows: out };
}

// ── Details ──────────────────────────────────────────────────────────────────

export interface DivisionDistributorRow extends Figures { distributorId: string; code: string; name: string }
export interface DivisionItemRow { itemId: string; category: string; itemCode: string; itemName: string; uom: string; qty: number; value: number }
export interface DivisionPersonRow { id: string; code: string; name: string; designation: string | null; target: number; order: number; ims: number; percent: number | null; collection: number }
export type DivisionDetail =
  | { kind: "DISTRIBUTOR"; rows: DivisionDistributorRow[] }
  | { kind: "PG"; rows: DivisionItemRow[] }
  | { kind: "SOTO"; rows: DivisionPersonRow[] };

export async function divisionWiseDetail(actor: Actor, raw: unknown): Promise<DivisionDetail> {
  const f = detailSchema.parse(raw);
  if (!selectedOffice()) throw badRequest("Select the office.");
  const units = await unitIds(actor);
  const period = dateRange(f.from, f.to);

  if (f.kind === "SOTO") {
    // The sales force placed in the territory (on it or below it), with their own documents.
    if (f.territoryId === UNASSIGNED) return { kind: "SOTO", rows: [] };
    const territory = await territoryFilters(actor);
    const path = new Map(territory.layers.flatMap((l) => l.nodes.map((n) => [n.id, n.path] as const)));
    const people = territory.salesForce.filter((s) => s.nodeIds.some((id) => path.get(id)?.includes(f.territoryId)));
    const ids = people.map((p) => p.id);
    if (!ids.length) return { kind: "SOTO", rows: [] };
    const months = [...new Set([f.from.slice(0, 7), f.to.slice(0, 7)])];
    for (let d = new Date(`${f.from.slice(0, 7)}-01T00:00:00Z`); d.toISOString().slice(0, 7) < f.to.slice(0, 7); d.setUTCMonth(d.getUTCMonth() + 1)) months.push(d.toISOString().slice(0, 7));
    const docs = { businessUnitId: { in: units }, srId: { in: ids }, ...distributorInOffice() };
    const [targets, out, back, orders, collections] = await Promise.all([
      db().rtmTarget.groupBy({ by: ["employeeId"], where: { businessUnitId: { in: units }, employeeId: { in: ids }, distributorId: null, routeNodeId: null, itemId: null, month: { in: [...new Set(months)] } }, _sum: { targetValue: true } }),
      db().rtmDelivery.groupBy({ by: ["srId"], where: { ...docs, status: { not: "CANCELLED" }, deliveryDate: period } as Prisma.RtmDeliveryWhereInput, _sum: { total: true } }),
      db().rtmReturn.findMany({ where: { businessUnitId: { in: units }, delivery: { srId: { in: ids } }, ...distributorInOffice(), status: "COMPLETED", returnDate: period } as Prisma.RtmReturnWhereInput, select: { total: true, delivery: { select: { srId: true } } } }),
      db().rtmOrder.groupBy({ by: ["srId"], where: { ...docs, status: { notIn: ["CANCELLED", "REJECTED"] }, orderDate: period } as Prisma.RtmOrderWhereInput, _sum: { total: true } }),
      db().rtmCollection.groupBy({ by: ["srId"], where: { ...docs, status: { not: "CANCELLED" }, collectionDate: period } as Prisma.RtmCollectionWhereInput, _sum: { amount: true } }),
    ]);
    const target = new Map(targets.map((t) => [t.employeeId!, num(t._sum.targetValue)]));
    const ims = new Map(out.map((d) => [d.srId!, num(d._sum.total)]));
    for (const r of back) if (r.delivery?.srId) ims.set(r.delivery.srId, (ims.get(r.delivery.srId) ?? 0) - num(r.total));
    const ordered = new Map(orders.map((o) => [o.srId!, num(o._sum.total)]));
    const collected = new Map(collections.map((c) => [c.srId!, num(c._sum.amount)]));
    const rows = people
      .map((p) => {
        const t = r2(target.get(p.id) ?? 0);
        const i = r2(ims.get(p.id) ?? 0);
        return { id: p.id, code: p.code, name: p.name, designation: p.designation, target: t, order: r2(ordered.get(p.id) ?? 0), ims: i, percent: pct(i, t), collection: r2(collected.get(p.id) ?? 0) };
      })
      .sort((a, b) => b.ims - a.ims || a.name.localeCompare(b.name));
    return { kind: "SOTO", rows };
  }

  const { rows } = await distributorFigures(actor, f);
  const { of } = await territoryOf(actor, rows.map((r) => r.distributorId));
  const mine = rows.filter((r) => (of.get(r.distributorId) ?? UNASSIGNED) === f.territoryId);

  if (f.kind === "DISTRIBUTOR")
    return { kind: "DISTRIBUTOR", rows: mine.map((r) => ({ distributorId: r.distributorId, code: r.code, name: r.name, ...total([r]) })).sort((a, b) => b.ims - a.ims || a.name.localeCompare(b.name)) };

  // PG: the territory's IMS by item (paid lines, after discounts, less posted returns).
  const ids = mine.map((r) => r.distributorId);
  if (!ids.length) return { kind: "PG", rows: [] };
  const where = { businessUnitId: { in: units }, distributorId: { in: ids }, ...(await secondaryWhere(actor, f)) };
  const [deliveries, returns] = await Promise.all([
    db().rtmDelivery.findMany({ where: { ...where, status: { not: "CANCELLED" }, deliveryDate: period } as Prisma.RtmDeliveryWhereInput, select: { subtotal: true, total: true, lines: { select: { itemId: true, qty: true, rate: true, amount: true } } } }),
    db().rtmReturn.findMany({ where: { ...where, status: "COMPLETED", returnDate: period } as Prisma.RtmReturnWhereInput, select: { lines: { select: { itemId: true, qty: true, amount: true } } } }),
  ]);
  const acc = new Map<string, { qty: number; value: number }>();
  const at = (id: string) => acc.get(id) ?? acc.set(id, { qty: 0, value: 0 }).get(id)!;
  for (const d of deliveries)
    for (const l of d.lines) {
      if (num(l.rate) <= 0) continue;
      const a = at(l.itemId);
      a.qty += num(l.qty);
      a.value += num(d.subtotal) > 0 ? (num(l.amount) * num(d.total)) / num(d.subtotal) : num(l.amount);
    }
  for (const r of returns)
    for (const l of r.lines) {
      const a = at(l.itemId);
      a.qty -= num(l.qty);
      a.value -= num(l.amount);
    }
  if (!acc.size) return { kind: "PG", rows: [] };
  const items = await inSerialOrder(await db().item.findMany({ where: { id: { in: [...acc.keys()] } }, select: { id: true, code: true, name: true, uom: true, category: { select: { name: true } } } }), units);
  return {
    kind: "PG",
    rows: items.map((i) => ({ itemId: i.id, category: i.category?.name ?? "Uncategorised", itemCode: i.code, itemName: i.name, uom: i.uom, qty: r3(acc.get(i.id)!.qty), value: r2(acc.get(i.id)!.value) })),
  };
}
