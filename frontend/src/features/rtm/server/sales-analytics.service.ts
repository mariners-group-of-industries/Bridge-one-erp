import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { DATE, DISTRIBUTOR, dateRange, num, r2, r3, selectedOffice, unitIds } from "./common";
import { distributorStockReport, type DistributorStockRow } from "./distributor-stock.service";
import { areaUnder } from "./retail-order.service";
import { territoryFilters } from "./territory.service";
import { outletInScope } from "./sr-scope";

/**
 * RTM Sales Reports (as on Managerium's RTM Sales Analytics): secondary sales, i.e.
 * what distributors delivered to outlets, for one office and period.
 *
 * Filters: Report Type and Office (required), From – To (Year / Month fill them on
 * screen), Customer Group and Customer Name (the distributor), Item, and the Sales
 * Setup area (National › Region › Territory › Base Point: outlets placed there in
 * Outlet Setup). A signed-in SR only sees the outlets of their own Base Points.
 *
 * Sales = deliveries (net of discount), Returns = posted returns, Net = Sales − Returns,
 * Collection = outlet collections. Item-wise amounts are net too (a delivery's discount
 * is spread over its lines by value). With an Item picked, Sales and Returns are that
 * item's lines only, and Collection is left out (a collection is not per item).
 */

/**
 * DISTRIBUTOR_STOCK: Managerium's Distributor Stock Report (see distributor-stock.service).
 * GEO: GEO Achievement, Route Wise targets against net sales by route (see geoAchievement).
 */
export const REPORT_TYPES = ["DISTRIBUTOR_STOCK", "DISTRIBUTOR", "GEO", "ITEM", "OUTLET", "SR"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

const optUuid = z.preprocess((v) => (v === "" || v === null ? undefined : v), z.guid().optional());

const reportSchema = z
  .object({
    reportType: z.enum(REPORT_TYPES, "Select the report type."),
    from: z.string().regex(DATE, "Pick the From Date."),
    to: z.string().regex(DATE, "Pick the To Date."),
    customerGroupId: optUuid,
    distributorId: optUuid,
    itemId: optUuid,
    basePointId: optUuid,
    aboveId: optUuid,
  })
  .refine((f) => f.from <= f.to, { message: "From Date is after To Date.", path: ["to"] });

/** The filters every document (delivery, return, collection) of the report must match. */
async function documentWhere(actor: Actor, f: z.infer<typeof reportSchema>) {
  const office = selectedOffice();
  if (!office) throw badRequest("Select the office.");
  const and: Prisma.RtmDeliveryWhereInput[] = [
    { businessUnitId: { in: await unitIds(actor) } },
    { distributor: { officeId: office, ...(f.customerGroupId ? { customerGroupId: f.customerGroupId } : {}) } },
    await outletInScope(actor),
  ];
  if (f.distributorId) and.push({ distributorId: f.distributorId });
  if (f.basePointId || f.aboveId) and.push({ outlet: { areas: { some: { nodeId: { in: (await areaUnder(actor, f)).under } } } } });
  // Shared by deliveries, returns and collections: they have the same fields here.
  return and as unknown as Prisma.RtmReturnWhereInput[] & Prisma.RtmCollectionWhereInput[] & Prisma.RtmDeliveryWhereInput[];
}

const party = { select: { code: true, name: true } } as const;

interface Row {
  key: string;
  code: string;
  name: string;
  extra: string | null;
  salesQty: number;
  sales: number;
  returnQty: number;
  returns: number;
  collection: number;
  deliveries: number;
  outlets: Set<string>;
}

export async function rtmSalesReport(actor: Actor, raw: unknown) {
  const f = reportSchema.parse(raw);
  // Distributor Stock Report: per distributor and item, opening, movements and balance.
  if (f.reportType === "DISTRIBUTOR_STOCK") {
    if (!selectedOffice()) throw badRequest("Select the office.");
    return { reportType: f.reportType, withCollection: false, rows: [], stock: await distributorStockReport(actor, f), geo: EMPTY_GEO };
  }
  if (f.reportType === "GEO") return { reportType: f.reportType, withCollection: false, rows: [], stock: [] as DistributorStockRow[], geo: await geoAchievement(actor, f) };
  const where = await documentWhere(actor, f);
  const lineWhere = f.itemId ? { itemId: f.itemId } : {};
  const withItem = f.itemId ? [{ lines: { some: { itemId: f.itemId } } }] : [];

  const [deliveries, returns, collections] = await Promise.all([
    db().rtmDelivery.findMany({
      where: { AND: [...where, ...withItem, { status: { not: "CANCELLED" }, deliveryDate: dateRange(f.from, f.to) }] },
      select: {
        id: true, subtotal: true, total: true, outletId: true, distributorId: true, srId: true,
        outlet: party, sr: { select: { employeeCode: true, name: true } },
        distributor: { select: { code: true, name: true, customerGroup: { select: { name: true } } } },
        lines: { where: lineWhere, select: { itemId: true, qty: true, amount: true, item: { select: { code: true, name: true, uom: true } } } },
      },
    }),
    // A return's sales force is its delivery's.
    db().rtmReturn
      .findMany({
        where: { AND: [...where, ...withItem, { status: "COMPLETED", returnDate: dateRange(f.from, f.to) }] },
        select: {
          total: true, outletId: true, distributorId: true,
          outlet: party, delivery: { select: { srId: true, sr: { select: { employeeCode: true, name: true } } } },
          distributor: { select: { code: true, name: true, customerGroup: { select: { name: true } } } },
          lines: { where: lineWhere, select: { itemId: true, qty: true, amount: true, item: { select: { code: true, name: true, uom: true } } } },
        },
      })
      .then((rows) => rows.map(({ delivery, ...r }) => ({ ...r, srId: delivery?.srId ?? null, sr: delivery?.sr ?? null }))),
    f.itemId
      ? Promise.resolve([])
      : db().rtmCollection.findMany({
          where: { AND: [...where, { status: { not: "CANCELLED" }, collectionDate: dateRange(f.from, f.to) }] },
          select: {
            amount: true, outletId: true, distributorId: true, srId: true,
            outlet: party, sr: { select: { employeeCode: true, name: true } },
            distributor: { select: { code: true, name: true, customerGroup: { select: { name: true } } } },
          },
        }),
  ]);

  const rows = new Map<string, Row>();
  const row = (key: string, code: string, name: string, extra: string | null = null) =>
    rows.get(key) ?? rows.set(key, { key, code, name, extra, salesQty: 0, sales: 0, returnQty: 0, returns: 0, collection: 0, deliveries: 0, outlets: new Set() }).get(key)!;

  type Doc = (typeof deliveries)[number] | (typeof returns)[number] | (typeof collections)[number];
  /** The row a document counts in (Outlet, SR and Distributor reports). */
  const rowOf = (d: Doc) => {
    if (f.reportType === "OUTLET") return row(d.outletId, d.outlet.code, d.outlet.name, d.distributor.name);
    if (f.reportType === "SR") return d.srId && d.sr ? row(d.srId, d.sr.employeeCode, d.sr.name) : row("", "—", "No sales force");
    return row(d.distributorId, d.distributor.code, d.distributor.name, d.distributor.customerGroup?.name ?? null);
  };

  // Delivery lines are at the list rate; the delivery's discounts (offers, special
  // discount) are spread over its lines by value, so item sales are net like its total.
  // Return lines are already at the price paid after discount.
  const netLine = (d: { subtotal: unknown; total: unknown }, amount: unknown) => (num(d.subtotal) > 0 ? (num(amount) * num(d.total)) / num(d.subtotal) : num(amount));

  if (f.reportType === "ITEM") {
    for (const d of deliveries) for (const l of d.lines) {
      const r = row(l.itemId, l.item.code, l.item.name, l.item.uom);
      r.salesQty += num(l.qty);
      r.sales += netLine(d, l.amount);
      r.outlets.add(d.outletId);
    }
    for (const d of returns) for (const l of d.lines) {
      const r = row(l.itemId, l.item.code, l.item.name, l.item.uom);
      r.returnQty += num(l.qty);
      r.returns += num(l.amount);
    }
  } else {
    // Without an Item: the document totals (after discounts); with one: that item's lines.
    for (const d of deliveries) {
      const r = rowOf(d);
      r.sales += f.itemId ? d.lines.reduce((t, l) => t + netLine(d, l.amount), 0) : num(d.total);
      r.deliveries += 1;
      r.outlets.add(d.outletId);
    }
    for (const d of returns) rowOf(d).returns += f.itemId ? d.lines.reduce((t, l) => t + num(l.amount), 0) : num(d.total);
    for (const c of collections) rowOf(c).collection += num(c.amount);
  }

  return {
    reportType: f.reportType,
    withCollection: !f.itemId,
    stock: [] as DistributorStockRow[],
    geo: EMPTY_GEO,
    rows: [...rows.values()]
      .map((r) => ({
        key: r.key,
        code: r.code,
        name: r.name,
        extra: r.extra,
        salesQty: r3(r.salesQty),
        sales: r2(r.sales),
        returnQty: r3(r.returnQty),
        returns: r2(r.returns),
        netQty: r3(r.salesQty - r.returnQty),
        net: r2(r.sales - r.returns),
        collection: r2(r.collection),
        deliveries: r.deliveries,
        outlets: r.outlets.size,
      }))
      .sort((a, b) => b.net - a.net || a.name.localeCompare(b.name)),
  };
}

// ── GEO Achievement ──────────────────────────────────────────────────────────

export interface GeoRow {
  routeId: string;
  /** Names of the route's places, top first (National, Region, Territory, Base Point, Route). */
  geo: string[];
  target: number;
  achievement: number;
  /** Achievement ÷ Target × 100; null without a target. */
  percent: number | null;
  deviation: number;
}
export interface GeoReport {
  /** Sales Setup layer names, top first, down to the Route layer (the GEO columns). */
  layers: string[];
  rows: GeoRow[];
  /** Months whose targets count (every month From – To touches). */
  months: string[];
}
const EMPTY_GEO: GeoReport = { layers: [], rows: [], months: [] };

/** Every YYYY-MM From – To touches. */
const monthsOf = (from: string, to: string) => {
  const out: string[] = [];
  for (let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7)); `${y}-${String(m).padStart(2, "0")}` <= to.slice(0, 7); m === 12 ? (y++, (m = 1)) : m++) out.push(`${y}-${String(m).padStart(2, "0")}`);
  return out;
};

/**
 * GEO Achievement: per Route of Sales Setup, the Route Wise value targets (Configuration ›
 * Target Setup) of the months From – To touches, against Achievement: the route's net
 * secondary sales in From – To (deliveries − posted returns, after discounts) to outlets
 * whose Outlet Setup area is the route or a market under it. The Sales Setup area,
 * Customer Group / Name and the SR's own Base Points narrow it; Item is not used (route
 * targets are taka targets for all items). Routes with neither target nor sales are left out.
 */
async function geoAchievement(actor: Actor, f: z.infer<typeof reportSchema>): Promise<GeoReport> {
  const where = await documentWhere(actor, f);
  const territory = await territoryFilters(actor);
  const nodes = new Map(territory.layers.flatMap((l) => l.nodes.map((n) => [n.id, n] as const)));
  const under = f.basePointId || f.aboveId ? new Set((await areaUnder(actor, f)).under) : undefined;
  const routes = territory.routes.filter((r) => !under || under.has(r.id));
  const routeIds = new Set(routes.map((r) => r.id));
  const routeLevel = territory.layers.find((l) => l.nodes.some((n) => routeIds.has(n.id)));
  const geoLayers = territory.layers.filter((l) => !routeLevel || l.level <= routeLevel.level);
  const layers = geoLayers.map((l) => l.name);
  /** The GEO column a node fills: its layer's position. */
  const layerOf = new Map(geoLayers.flatMap((l, i) => l.nodes.map((n) => [n.id, i] as const)));
  if (!routes.length) return { layers, rows: [], months: monthsOf(f.from, f.to) };

  /** The route an outlet counts under: its first area (Outlet Setup order) on or below a route. */
  const routeOf = (areas: { nodeId: string }[]) => {
    for (const a of areas) {
      const hit = nodes.get(a.nodeId)?.path.find((id) => routeIds.has(id));
      if (hit) return hit;
    }
  };
  const months = monthsOf(f.from, f.to);
  const outletAreas = { areas: { orderBy: { lineNo: "asc" as const }, select: { nodeId: true } } };
  const [targets, deliveries, returns] = await Promise.all([
    db().rtmTarget.groupBy({ by: ["routeNodeId"], where: { routeNodeId: { in: [...routeIds] }, month: { in: months }, itemId: null }, _sum: { targetValue: true } }),
    db().rtmDelivery.findMany({ where: { AND: [...where, { status: { not: "CANCELLED" }, deliveryDate: dateRange(f.from, f.to) }] }, select: { total: true, outlet: { select: outletAreas } } }),
    db().rtmReturn.findMany({ where: { AND: [...where, { status: "COMPLETED", returnDate: dateRange(f.from, f.to) }] }, select: { total: true, outlet: { select: outletAreas } } }),
  ]);
  const achieved = new Map<string, number>();
  const add = (areas: { nodeId: string }[], amount: number) => {
    const route = routeOf(areas);
    if (route) achieved.set(route, (achieved.get(route) ?? 0) + amount);
  };
  for (const d of deliveries) add(d.outlet.areas, num(d.total));
  for (const r of returns) add(r.outlet.areas, -num(r.total));
  const target = new Map(targets.map((t) => [t.routeNodeId!, num(t._sum.targetValue)]));

  const rows = routes
    .filter((r) => target.has(r.id) || achieved.has(r.id))
    .map((r) => {
      const t = r2(target.get(r.id) ?? 0);
      const a = r2(achieved.get(r.id) ?? 0);
      const geo = layers.map(() => "");
      for (const id of nodes.get(r.id)?.path ?? [r.id]) {
        const i = layerOf.get(id);
        if (i !== undefined) geo[i] = nodes.get(id)?.name ?? "";
      }
      return { routeId: r.id, geo, target: t, achievement: a, percent: t > 0 ? r2((a / t) * 100) : null, deviation: r2(a - t) };
    })
    .sort((x, y) => x.geo.join("\u0000").localeCompare(y.geo.join("\u0000")));
  return { layers, rows, months };
}

/**
 * The report's Customer Group, Customer Name and Item lists for the picked office:
 * its distributors (with their Customer Group) and the business unit's items.
 */
export async function rtmSalesReportOptions(actor: Actor) {
  const office = selectedOffice();
  if (!office) return { customerGroups: [], distributors: [], items: [], categories: [] };
  const units = await unitIds(actor);
  const [distributors, items, categories] = await Promise.all([
    db().customer.findMany({
      where: { businessUnitId: { in: units }, AND: [DISTRIBUTOR], officeId: office },
      select: { id: true, code: true, name: true, customerGroup: { select: { id: true, name: true } } },
      orderBy: { name: "asc" },
    }),
    db().item.findMany({ where: { businessUnitId: { in: units }, isActive: true }, select: { id: true, code: true, name: true, uom: true }, orderBy: { name: "asc" } }),
    db().itemCategory.findMany({ where: { businessUnitId: { in: units } }, select: { id: true, name: true, level: true, parentId: true }, orderBy: [{ level: "asc" }, { name: "asc" }] }),
  ]);
  const groups = new Map(distributors.flatMap((d) => (d.customerGroup ? [[d.customerGroup.id, d.customerGroup] as const] : [])));
  return {
    customerGroups: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name)),
    distributors: distributors.map((d) => ({ id: d.id, code: d.code, name: d.name, customerGroupId: d.customerGroup?.id ?? null })),
    items,
    categories,
  };
}
