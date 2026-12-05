import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: () => testPrisma() };
});

import { getRtmOffer, listRtmOffers, saveRtmOffer, searchOfferOutlets, setRtmOfferActive } from "@/features/rtm/server/offer.service";
import { previewRetailOrder, retailOrderForm } from "@/features/rtm/server/retail-order.service";
import { createOrder } from "@/features/rtm/server/sales.service";
import { adminActor, businessUnitInput, companyInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

const DATE = "2026-12-10";
const day = (v: string) => new Date(`${v}T00:00:00.000Z`);
const when = { startAt: "2026-12-01T09:00", endAt: "2026-12-31T21:00" };

let layer: Record<string, string>;
const node: Record<string, string> = {};
const item: Record<string, string> = {};
const outlet: Record<string, string> = {};

beforeAll(startTestDb);
afterAll(stopTestDb);

beforeEach(async () => {
  await resetTestDb();
  const db = testPrisma();
  const companyId = (await db.company.create({ data: companyInput })).id;
  const bu = (await db.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
  const distributorId = (await db.customer.create({ data: { businessUnitId: bu, code: "D-1", name: "Rahman Distribution", customerType: "DISTRIBUTOR" } })).id;
  // Division › Territory › Market: Dhaka has Badda; Khulna has Sonadanga.
  layer = {};
  for (const [i, name] of ["Division", "Territory", "Market"].entries()) layer[name] = (await db.salesTerritoryLayer.create({ data: { businessUnitId: bu, level: i + 1, code: name.slice(0, 3).toUpperCase(), name } })).id;
  const add = async (code: string, l: string, parent: string | null) => (node[code] = (await db.salesTerritoryNode.create({ data: { businessUnitId: bu, layerId: layer[l], parentId: parent, code, name: code } })).id);
  await add("DHAKA", "Division", null);
  await add("KHULNA", "Division", null);
  await add("T-DHAKA", "Territory", node.DHAKA);
  await add("T-KHULNA", "Territory", node.KHULNA);
  await add("BADDA", "Market", node["T-DHAKA"]);
  await add("SONADANGA", "Market", node["T-KHULNA"]);
  const newItem = async (code: string, tp: number) => {
    item[code] = (await db.item.create({ data: { businessUnitId: bu, code, name: `Item ${code}`, uom: "PCS" } })).id;
    if (tp) await db.standardPrice.create({ data: { businessUnitId: bu, itemId: item[code], effectiveFrom: day("2026-01-01"), tradingPrice: tp, mrp: tp * 1.2 } });
  };
  await newItem("ATTA", 50);
  await newItem("NOODLE", 20);
  await newItem("GIFT", 0); // a giveaway with no price
  const channel = (await db.rtmChannel.create({ data: { businessUnitId: bu, code: "CH-001", name: "Grocery" } })).id;
  const newOutlet = async (code: string, market: string, channelId: string | null = null) =>
    (outlet[code] = (await db.rtmOutlet.create({ data: { businessUnitId: bu, code, name: `Outlet ${code}`, distributorId, channelId, approvalStatus: "APPROVED", createdBy: "test", areas: { create: [{ nodeId: node[market], lineNo: 1 }] } } })).id);
  await newOutlet("DH-1", "BADDA", channel);
  await newOutlet("DH-2", "BADDA");
  await newOutlet("KH-1", "SONADANGA");
});

const order = (code: string, lines: [string, number][], specialOfferId?: string) =>
  previewRetailOrder(adminActor, { outletId: outlet[code], orderDate: DATE, specialOfferId, lines: lines.map(([c, qty]) => ({ itemId: item[c], qty })) });

describe("Offer & Discount setup", () => {
  it("saves each tab with a code, lists it by tab and filters, and switches it off", async () => {
    const special = await saveRtmOffer(adminActor, { kind: "SPECIAL", name: "Winter 5%", layerId: layer.Division, nodeId: node.DHAKA, ...when, minAmount: 1000, maxAmount: 5000, discountBy: "PERCENT", discountValue: 5, outletIds: [outlet["DH-1"]] });
    await saveRtmOffer(adminActor, { kind: "PRODUCT", name: "Atta push", ...when, paymentType: "ALL", items: [{ itemId: item.ATTA, discountBy: "AMOUNT", discountValue: 2, internalPercent: 60, supplierPercent: 40, maxQty: 20 }] });
    await saveRtmOffer(adminActor, { kind: "OFFER", name: "Trade Offer", ...when, items: [{ itemId: item.NOODLE, buyQty: 10, freeQty: 1 }] });

    const specials = await listRtmOffers(adminActor, { kind: "SPECIAL" });
    expect(specials).toHaveLength(1);
    expect(specials[0]).toMatchObject({ code: "SD-26120001", layer: "Division", layerWise: "DHAKA", discountBy: "PERCENT", discountValue: 5, minAmount: 1000, maxAmount: 5000, startAt: when.startAt, endAt: when.endAt, outlets: 1 });
    expect((await listRtmOffers(adminActor, { kind: "PRODUCT" }))[0]).toMatchObject({ code: "PD-26120001", items: 1, paymentType: "ALL" });
    expect((await listRtmOffers(adminActor, { kind: "OFFER" }))[0]).toMatchObject({ code: "OF-26120001", channel: "All" });
    // Filters: another layer, or a range outside the offer's dates, list nothing.
    expect(await listRtmOffers(adminActor, { kind: "SPECIAL", nodeId: node.KHULNA })).toEqual([]);
    expect(await listRtmOffers(adminActor, { kind: "SPECIAL", from: "2027-01-01", to: "2027-01-31" })).toEqual([]);

    const detail = await getRtmOffer(adminActor, special.id);
    expect(detail.outlets.map((o) => o.code)).toEqual(["DH-1"]);
    await setRtmOfferActive(adminActor, special.id, { isActive: false });
    expect(await listRtmOffers(adminActor, { kind: "SPECIAL", status: "active" })).toEqual([]);
  });

  it("refuses a bad offer", async () => {
    const base = { kind: "SPECIAL", name: "X", ...when, minAmount: 100, maxAmount: 50, discountBy: "PERCENT", discountValue: 5, isOpen: true };
    await expect(saveRtmOffer(adminActor, base)).rejects.toThrow(/To Amount/);
    await expect(saveRtmOffer(adminActor, { ...base, maxAmount: 500, isOpen: false })).rejects.toThrow(/Outlet Setup/);
    await expect(saveRtmOffer(adminActor, { ...base, maxAmount: 500, endAt: "2026-11-01T00:00" })).rejects.toThrow(/end must be after/);
    await expect(saveRtmOffer(adminActor, { ...base, maxAmount: 500, layerId: layer.Division })).rejects.toThrow(/Layer Wise/);
    await expect(saveRtmOffer(adminActor, { kind: "PRODUCT", name: "P", ...when, paymentType: "ALL", items: [] })).rejects.toThrow(/at least one item/);
    await expect(saveRtmOffer(adminActor, { kind: "PRODUCT", name: "P", ...when, paymentType: "ALL", items: [{ itemId: item.ATTA, discountBy: "PERCENT", discountValue: 5, internalPercent: 50, supplierPercent: 20 }] })).rejects.toThrow(/add up to 100/);
  });

  it("finds outlets by 3+ letters or by outlet group", async () => {
    expect(await searchOfferOutlets(adminActor, { q: "DH" })).toEqual([]);
    expect((await searchOfferOutlets(adminActor, { q: "DH-" })).map((o) => o.code)).toEqual(["DH-1", "DH-2"]);
    const grocery = await testPrisma().rtmChannel.findFirstOrThrow();
    expect((await searchOfferOutlets(adminActor, { channelId: grocery.id })).map((o) => o.code)).toEqual(["DH-1"]);
  });
});

describe("Offer & Discount on retail orders", () => {
  it("gives a Product Discount per unit up to Max Quantity, only inside its Layer Wise", async () => {
    await saveRtmOffer(adminActor, { kind: "PRODUCT", name: "Atta 10%", layerId: layer.Division, nodeId: node.DHAKA, ...when, paymentType: "ALL", items: [{ itemId: item.ATTA, discountBy: "PERCENT", discountValue: 10, maxQty: 5 }] });
    const dhaka = await order("DH-2", [["ATTA", 8]]);
    expect(dhaka.lines[0]).toMatchObject({ amount: 400, discount: 25 }); // 10% of 50 on 5 of the 8 units
    expect((await order("KH-1", [["ATTA", 8]])).discount).toBe(0); // Khulna is outside Dhaka
    const form = await retailOrderForm(adminActor, { outletId: outlet["DH-2"], date: DATE });
    expect(form.items.find((i) => i.code === "ATTA")?.offer).toMatch(/Atta 10%: 10% \(up to 5\)/);
  });

  it("adds an Offer's free goods as rate-0 lines and saves them on the order", async () => {
    await saveRtmOffer(adminActor, { kind: "OFFER", name: "Noodle 10+1", ...when, items: [{ itemId: item.NOODLE, buyQty: 10, freeItemId: item.GIFT, freeQty: 1, maxQty: 2 }] });
    const priced = await order("DH-1", [["NOODLE", 35]]);
    expect(priced.lines.filter((l) => l.isFree)).toEqual([expect.objectContaining({ itemId: item.GIFT, qty: 2, rate: 0, amount: 0, name: "Item GIFT" })]); // 3 × 1, at most 2
    expect(priced.total).toBe(700);
    await createOrder(adminActor, { outletId: outlet["DH-1"], orderDate: DATE, lines: [{ itemId: item.NOODLE, qty: 35 }] });
    const lines = await testPrisma().rtmOrderLine.findMany({ orderBy: { lineNo: "asc" } });
    expect(lines.map((l) => [l.itemId, Number(l.qty), Number(l.rate), l.isFree])).toEqual([
      [item.NOODLE, 35, 20, false],
      [item.GIFT, 2, 0, true],
    ]);
  });

  it("gives a Special Discount to its outlets within From–To; auto applied, and only-discount drops item discounts", async () => {
    await saveRtmOffer(adminActor, { kind: "PRODUCT", name: "Atta 2 Tk", ...when, paymentType: "ALL", items: [{ itemId: item.ATTA, discountBy: "AMOUNT", discountValue: 2 }] });
    const picked = await saveRtmOffer(adminActor, { kind: "SPECIAL", name: "Pick 50", ...when, minAmount: 500, maxAmount: 2000, discountBy: "AMOUNT", discountValue: 50, outletIds: [outlet["DH-1"]] });
    // Only DH-1 is in its Outlet Setup.
    expect((await retailOrderForm(adminActor, { outletId: outlet["DH-1"], date: DATE })).specialDiscounts.map((s) => s.id)).toEqual([picked.id]);
    expect((await retailOrderForm(adminActor, { outletId: outlet["DH-2"], date: DATE })).specialDiscounts).toEqual([]);
    // 20 × 50 = 1000 less 40 item discount = 960, in range: 50 off.
    expect(await order("DH-1", [["ATTA", 20]], picked.id)).toMatchObject({ subtotal: 1000, itemDiscount: 40, special: { discount: 50 }, total: 910 });
    await expect(order("DH-1", [["ATTA", 50]], picked.id)).rejects.toThrow(/orders of 500 to 2000/);
    // Not picked and not auto: nothing.
    expect((await order("DH-1", [["ATTA", 20]])).special).toBeNull();

    // An open, auto-applied, only-discount 10%: the item discounts go, 10% of the full amount.
    await saveRtmOffer(adminActor, { kind: "SPECIAL", name: "Auto 10%", ...when, isOpen: true, isAutoApplied: true, isOnlyDiscount: true, minAmount: 0, maxAmount: 100000, discountBy: "PERCENT", discountValue: 10 });
    const auto = await order("DH-2", [["ATTA", 20]]);
    expect(auto).toMatchObject({ itemDiscount: 0, special: { name: "Auto 10%", discount: 100, auto: true }, total: 900 });
    expect(auto.lines[0].discount).toBe(0);
  });
});
