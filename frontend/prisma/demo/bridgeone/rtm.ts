/**
 * RTM (route-to-market) demo for "BridgeOne Demo": the sales territory tree
 * (National › Division › Territory › Base Point › Route › Market) with the sales
 * force placed on it, standard prices, an offer, retail outlets under the
 * distributors, distributor stock, and a week of SR orders, no-orders,
 * deliveries and collections. Orders, deliveries and collections go through the
 * RTM services, like the screens.
 */
import { markNoOrder } from "@/features/rtm/server/retail-order.service";
import { createCollection, createOrder, deliverOrders } from "@/features/rtm/server/sales.service";
import { ALL_PERMISSIONS, type Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import type { DemoMaster } from "./master";

const actor: Actor = { id: "demo-rtm", name: "Demo Sales Admin", role: "ADMINISTRATOR", isMaster: true, permissions: new Set(ALL_PERMISSIONS), companyScope: "ALL" };
const utc = (s: string) => new Date(`${s}T00:00:00Z`);
function day(today: string, offset: number) {
  const d = utc(today);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

/** Dhaka Division → Dhaka North / Dhaka South territories, each one base point with two routes of two markets. */
const TREE = {
  national: "Bangladesh",
  divisions: [
    {
      name: "Dhaka Division",
      territories: [
        { name: "Dhaka North", basePoint: "Mirpur", routes: [{ name: "Mirpur 1-2", markets: ["Mirpur 1 Bazar", "Shah Ali Market"] }, { name: "Pallabi", markets: ["Pallabi Bazar", "Kalshi Road"] }] },
        { name: "Dhaka South", basePoint: "Dhanmondi", routes: [{ name: "Jigatola", markets: ["Jigatola Bazar", "Hazaribagh"] }, { name: "Lalbagh", markets: ["Lalbagh Chowrasta", "Azimpur"] }] },
      ],
    },
    { name: "Chattogram Division", territories: [{ name: "Chattogram City", basePoint: "Agrabad", routes: [{ name: "Agrabad", markets: ["Agrabad Bazar", "Chowmuhani"] }] }] },
  ],
};
const SHOPS = ["Mayer Doa Store", "Bismillah Traders", "Hridoy Variety", "Rahman Store", "Nur Enterprise", "Sonali Departmental", "Babul Store", "Fatema Mudi Ghor", "Alif Store", "Joy Bangla Stores", "Medina Store", "Taj Store"];

export async function seedDemoRtm(master: DemoMaster, today: string, log: (line: string) => void) {
  const prisma = db();
  const bu = master.businessUnitId;

  // ── Layers & nodes ──
  const layerDefs = [["NAT", "National"], ["DIV", "Division"], ["TER", "Territory"], ["BP", "Base Point"], ["RTE", "Route"], ["MKT", "Market"]] as const;
  const layer: Record<string, string> = {};
  for (const [i, [code, name]] of layerDefs.entries()) {
    layer[code] = (await prisma.salesTerritoryLayer.create({ data: { businessUnitId: bu, level: i + 1, code, name, isTerritory: code === "TER" } })).id;
  }
  let n = 0;
  const node = async (code: keyof typeof layer, name: string, parentId: string | null) =>
    (await prisma.salesTerritoryNode.create({ data: { businessUnitId: bu, layerId: layer[code], parentId, code: `${code}-${String(++n).padStart(3, "0")}`, name } })).id;

  const national = await node("NAT", TREE.national, null);
  const divisions: string[] = [];
  const territories: string[] = [];
  const basePoints: string[] = [];
  const markets: { id: string; name: string; basePoint: number }[] = [];
  for (const d of TREE.divisions) {
    const div = await node("DIV", d.name, national);
    divisions.push(div);
    for (const t of d.territories) {
      const ter = await node("TER", t.name, div);
      territories.push(ter);
      const bp = await node("BP", t.basePoint, ter);
      basePoints.push(bp);
      for (const r of t.routes) {
        const rte = await node("RTE", r.name, bp);
        for (const m of r.markets) markets.push({ id: await node("MKT", m, rte), name: m, basePoint: basePoints.length - 1 });
      }
    }
  }

  // ── Sales force on the tree ──
  const staff = await prisma.employee.findMany({ where: { office: { businessUnitId: bu }, department: "Sales" }, select: { id: true, designation: true, departmentSection: true }, orderBy: { employeeCode: "asc" } });
  const place = (nodeId: string, employeeId: string) => prisma.salesTerritoryEmployee.create({ data: { nodeId, employeeId } });
  const srs = staff.filter((s) => s.designation === "Sales Representative");
  for (const s of staff) {
    if (s.designation === "National Sales Manager") await place(national, s.id);
    else if (s.designation === "Regional Sales Manager") await place(s.departmentSection?.includes("Chattogram") ? divisions[1] : divisions[0], s.id);
    else if (s.designation === "Territory Sales Manager") await place(s.departmentSection?.includes("South") ? territories[1] : territories[0], s.id);
  }
  const srOfBase: string[] = [];
  for (const [i, sr] of srs.entries()) {
    const bpIndex = i % basePoints.length;
    await place(basePoints[bpIndex], sr.id);
    srOfBase[bpIndex] ??= sr.id;
  }

  // ── Prices & offer ──
  const goods = await prisma.item.findMany({ where: { businessUnitId: bu, canBeSold: true }, select: { id: true, name: true, salesRate: true, mrp: true }, orderBy: { code: "asc" } });
  const priceFrom = utc(`${Number(today.slice(0, 4)) - 1}-01-01`);
  for (const g of goods) {
    await prisma.standardPrice.create({ data: { businessUnitId: bu, itemId: g.id, effectiveFrom: priceFrom, tradingPrice: Number(g.salesRate) * 0.95, mrp: Number(g.mrp ?? g.salesRate) } });
  }
  const monthStart = utc(`${today.slice(0, 7)}-01`);
  const monthEnd = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0));
  await prisma.rtmOffer.create({ data: { businessUnitId: bu, name: "Chips 5% on 24+", itemId: goods[0].id, minQty: 24, discountPercent: 5, validFrom: monthStart, validTo: monthEnd, createdBy: actor.name! } });
  await prisma.rtmOffer.create({ data: { businessUnitId: bu, name: "Tk 50 off on Tk 2,000+", minAmount: 2000, discountAmount: 50, validFrom: monthStart, validTo: monthEnd, createdBy: actor.name! } });

  // ── Outlets under the distributors, distributor stock ──
  const distributors = await prisma.customer.findMany({ where: { businessUnitId: bu, customerType: "DISTRIBUTOR" }, select: { id: true, name: true, officeId: true }, orderBy: { code: "asc" } });
  const ctgDistributor = distributors.find((d) => d.officeId === master.offices.chattogram.id) ?? distributors[0];
  const dhakaDistributors = distributors.filter((d) => d.id !== ctgDistributor.id);
  const outlets: { id: string; basePoint: number }[] = [];
  for (const [i, m] of markets.entries()) {
    const distributor = m.basePoint === 2 ? ctgDistributor : dhakaDistributors[m.basePoint % dhakaDistributors.length];
    for (let k = 0; k < 2; k++) {
      const idx = i * 2 + k;
      const o = await prisma.rtmOutlet.create({
        data: { businessUnitId: bu, code: `OUT-${String(1001 + idx)}`, name: `${SHOPS[idx % SHOPS.length]} - ${m.name}`, distributorId: distributor.id, createdBy: actor.name!, areas: { create: [{ nodeId: m.id, lineNo: 1 }] } },
      });
      outlets.push({ id: o.id, basePoint: m.basePoint });
    }
  }
  for (const d of distributors) {
    await prisma.rtmStockEntry.createMany({ data: goods.map((g) => ({ businessUnitId: bu, distributorId: d.id, itemId: g.id, qty: 3000, source: "OPENING", postingDate: utc(day(today, -10)), createdBy: actor.name! })) });
  }
  log(`Territory: ${markets.length} markets under ${basePoints.length} base points; ${outlets.length} outlets, ${distributors.length} distributors stocked.`);

  // ── A week of field activity ──
  let orders = 0, delivered = 0, noOrders = 0, collections = 0;
  for (let offset = -6; offset <= 0; offset++) {
    const date = day(today, offset);
    if (utc(date).getUTCDay() === 5) continue; // Friday off
    const placed: string[] = [];
    for (const [i, o] of outlets.entries()) {
      const srId = srOfBase[o.basePoint];
      if ((i + offset) % 5 === 0) {
        await markNoOrder(actor, { outletId: o.id, orderDate: date, srId, reason: (i + offset) % 2 ? "Shop closed" : "Enough stock" });
        noOrders++;
        continue;
      }
      const lines = [0, 1, 2].map((k) => goods[(i + k + offset + 10) % goods.length]).map((g, k) => ({ itemId: g.id, qty: 12 * (1 + ((i + k) % 3)) }));
      const order = await createOrder(actor, { outletId: o.id, orderDate: date, srId, lines });
      if (order) { placed.push(order.id); orders++; }
    }
    if (offset < 0 && placed.length) {
      const result = await deliverOrders(actor, { orderIds: placed, deliveryDate: date });
      delivered += result.delivered.length;
    }
  }
  for (const [i, o] of outlets.entries()) {
    if (i % 3 === 2) continue;
    try {
      await createCollection(actor, { outletId: o.id, collectionDate: day(today, -1), amount: 300 + (i % 4) * 150, srId: srOfBase[o.basePoint], method: i % 4 === 1 ? "MFS" : undefined, reference: i % 4 === 1 ? `BK-${7000 + i}` : undefined });
      collections++;
    } catch {
      // Nothing due at this outlet yet.
    }
  }
  log(`Field activity: ${orders} orders (${delivered} delivered), ${noOrders} no-orders, ${collections} collections.`);
}
