import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});

import { createItem } from "@/features/sales/masters/services/masters.service";
import { replaceSetupRecords } from "@/features/pos/server/pos-setup.service";
import { counterCatalog, createSale, quoteSale } from "@/features/pos/server/pos.service";
import { recordPosWastage, listPosWastage, getRecipeVariance, getReorderSuggestions } from "@/features/pos/server/pos-inventory-smart.service";
import { createPaymentIntent, updatePaymentIntentStatus, getSettlementReconciliation } from "@/features/pos/server/pos-payment-gateway.service";
import { getPosAiInsights } from "@/features/pos/server/pos-ai-bi.service";
import { runPosReport } from "@/features/pos/server/pos-report-engine";
import { dhakaToday } from "@/features/pos/lib/dhaka-date";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { startTestDb, stopTestDb } from "./helpers/test-db";

describe("World-class POS expansion features", () => {
  let prisma: PrismaClient;
  let businessUnitId: string;
  let warehouseId: string;
  let counterId: string;
  let burgerId: string;
  let bunId: string;
  let sodaId: string;

  beforeAll(async () => {
    prisma = await startTestDb();
    const companyId = (await prisma.company.create({ data: companyInput })).id;
    businessUnitId = (await prisma.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
    const officeId = (await prisma.office.create({ data: { ...officeInput, businessUnitId } })).id;
    warehouseId = (await prisma.warehouse.create({ data: { officeId, name: "Main Store" } })).id;

    burgerId = (await createItem(adminActor, { businessUnitId, name: "Classic Burger", uom: "Pcs", salesRate: 250 })).id;
    bunId = (await createItem(adminActor, { businessUnitId, name: "Burger Bun", uom: "Pcs", salesRate: 0 })).id;
    sodaId = (await createItem(adminActor, { businessUnitId, name: "Cola Can", uom: "Pcs", salesRate: 50 })).id;
    await prisma.item.update({ where: { id: burgerId }, data: { itemType: "Service" } });
    await prisma.item.update({ where: { id: bunId }, data: { purchasePrice: 15 } });
    await prisma.stockEntry.create({
      data: { businessUnitId, warehouseId, itemId: bunId, qty: 20, postingDate: new Date(), source: "OPENING", createdBy: "test" },
    });
    await prisma.stockEntry.create({
      data: { businessUnitId, warehouseId, itemId: sodaId, qty: 4, postingDate: new Date(), source: "OPENING", createdBy: "test" },
    });

    counterId = (await prisma.posCounter.create({ data: { businessUnitId, warehouseId, code: "C11", name: "Main Till" } })).id;

    await replaceSetupRecords(adminActor, "RECIPE", {
      items: [{
        id: `rec-${burgerId}`,
        dishItemId: burgerId,
        dishName: "Classic Burger",
        dishCode: "BG1",
        ingredients: [{ itemId: bunId, itemName: "Burger Bun", qty: 1, uom: "Pcs", unitCost: 15 }],
        status: "Active",
      }],
    }, businessUnitId);

    await replaceSetupRecords(adminActor, "MODIFIER_GROUP", {
      items: [{
        id: "mod-addons",
        name: "Add-ons",
        multiSelect: true,
        options: [
          { id: "opt-cheese", name: "Extra Cheese", price: 60 },
          { id: "opt-patty", name: "Double Patty", price: 140 },
        ],
        status: "Active",
      }],
    }, businessUnitId);
  });

  afterAll(async () => {
    await stopTestDb();
  });

  it("prices paid modifiers on the server and respects multi-outlet overrides", async () => {
    const quoted = await quoteSale(adminActor, {
      counterId,
      discount: 0,
      vatPercent: 0,
      lines: [{ itemId: burgerId, qty: 2, rate: 1, discount: 0, modifiers: [{ groupId: "mod-addons", optionId: "opt-cheese" }] }],
    });
    // Server ignores tampered client rate (1) and computes (250 + 60) * 2 = 620.
    expect(quoted.subtotal).toBe(620);

    await replaceSetupRecords(adminActor, "OUTLET_OVERRIDE", {
      items: [{ id: "ov-1", counterId, itemId: burgerId, overridePrice: 270, available: true, status: "Active" }],
    }, businessUnitId);

    const cat = await counterCatalog(adminActor, counterId);
    expect(cat.find((c) => c.id === burgerId)?.rate).toBe(270);

    const sale = await createSale(adminActor, {
      counterId,
      discount: 0,
      vatPercent: 0,
      paymentMethod: "MFS",
      paidAmount: 330,
      customerName: "VIP Guest",
      customerMobile: "01711111111",
      lines: [{ itemId: burgerId, qty: 1, rate: 0, discount: 0, modifiers: [{ groupId: "mod-addons", optionId: "opt-cheese" }] }],
    });
    expect(sale.total).toBe(330);
  });

  it("records daily POS wastage, deducts stock, and produces recipe variance & reorder suggestions", async () => {
    const w = await recordPosWastage(adminActor, { counterId, itemId: bunId, qty: 2, reason: "SPOILED", note: "Stale buns" });
    expect(w.totalCost).toBe(30);

    const list = await listPosWastage(adminActor, businessUnitId);
    expect(list.length).toBe(1);

    const today = dhakaToday();
    const variance = await getRecipeVariance(adminActor, businessUnitId, today, today);
    const bunRow = variance.find((r) => r.ingredientId === bunId);
    expect(bunRow?.theoreticalQty).toBe(1);
    expect(bunRow?.wastedQty).toBe(2);

    const reorders = await getReorderSuggestions(adminActor, businessUnitId);
    expect(reorders.some((r) => r.itemId === sodaId && r.onHand === 4)).toBe(true);

    const report = await runPosReport(adminActor, {
      tab: "INVENTORY_REPORT",
      type: "RECIPE_VARIANCE",
      from: today,
      to: today,
      businessUnitId,
    });
    expect(report.rows.length).toBeGreaterThan(0);
  });

  it("tracks gateway payment intents, fee settlement reconciliation, and advisory AI insights", async () => {
    const intent = await createPaymentIntent(adminActor, { counterId, provider: "BKASH", amount: 330, reference: "REF-1" });
    expect(intent.status).toBe("PENDING");

    const confirmed = await updatePaymentIntentStatus(adminActor, {
      businessUnitId,
      intentId: intent.id,
      action: "CONFIRM",
      providerTxnId: "BK-998877",
      fee: 5,
    });
    expect(confirmed.status).toBe("CONFIRMED");
    expect(confirmed.netAmount).toBe(325);

    const today = dhakaToday();
    const rec = await getSettlementReconciliation(adminActor, businessUnitId, today, today);
    expect(rec.recordedMfs).toBe(330);
    expect(rec.settledGross).toBe(330);
    expect(rec.settledFees).toBe(5);
    expect(rec.difference).toBe(0);

    const recReport = await runPosReport(adminActor, {
      tab: "POS_SALES_REPORT",
      type: "SETTLEMENT_RECONCILIATION",
      from: today,
      to: today,
      businessUnitId,
    });
    expect(recReport.rows.length).toBe(1);

    const ai = await getPosAiInsights(adminActor, businessUnitId, "stock");
    expect(ai.advisoryOnly).toBe(true);
    expect(ai.insights.length).toBeGreaterThan(0);
    expect(ai.answer).toBeTruthy();
  });
});
