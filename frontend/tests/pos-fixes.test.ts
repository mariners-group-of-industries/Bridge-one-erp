import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";

// Route database access to the per-file PGlite test database.
vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});

import { createItem } from "@/features/sales/masters/services/masters.service";
import { dueLedgerForUnit } from "@/features/pos/server/pos-config.service";
import { billOrder, collectCustomerDue, createOrder, openSession, recordSessionCash, setTicketStatus } from "@/features/pos/server/pos-orders.service";
import { createSale } from "@/features/pos/server/pos.service";
import { dhakaDate, dhakaDayEnd, dhakaDayStart } from "@/features/pos/lib/dhaka-date";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { startTestDb, stopTestDb } from "./helpers/test-db";

/** Regression tests for the POS audit fixes: Due ledger, billing, kitchen flow, drawer cash, recipe stock, Dhaka dates. */
describe("POS audit fixes", () => {
  let prisma: PrismaClient;
  let businessUnitId: string;
  let warehouseId: string;
  let counterId: string;
  let teaId: string;
  let burgerId: string;
  let bunId: string;

  beforeAll(async () => {
    prisma = await startTestDb();
    const companyId = (await prisma.company.create({ data: companyInput })).id;
    businessUnitId = (await prisma.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
    const officeId = (await prisma.office.create({ data: { ...officeInput, businessUnitId } })).id;
    warehouseId = (await prisma.warehouse.create({ data: { officeId, name: "Kitchen Store" } })).id;
    teaId = (await createItem(adminActor, { businessUnitId, name: "Milk Tea", uom: "Cup", salesRate: 50, itemType: "Service" })).id;
    burgerId = (await createItem(adminActor, { businessUnitId, name: "Burger", uom: "Pcs", salesRate: 200, itemType: "Service" })).id;
    bunId = (await createItem(adminActor, { businessUnitId, name: "Bun", uom: "Pcs", salesRate: 0 })).id;
    // The item form keeps itemType out of its input; dishes are Service items (sold without stock).
    await prisma.item.updateMany({ where: { id: { in: [teaId, burgerId] } }, data: { itemType: "Service" } });
    counterId = (await prisma.posCounter.create({ data: { businessUnitId, warehouseId, code: "C1", name: "Front Counter" } })).id;
    await prisma.posSetupRecord.create({
      data: {
        businessUnitId,
        kind: "RECIPE",
        recordKey: "r1",
        sortOrder: 0,
        data: { dishItemId: burgerId, status: "Active", ingredients: [{ itemId: bunId, qty: 1 }] },
        createdBy: "t",
        updatedBy: "t",
      },
    });
    await openSession(adminActor, { counterId, openingCash: 100 });
  });

  afterAll(async () => {
    await stopTestDb();
  });

  const sell = (lines: { itemId: string; qty: number; rate: number }[], extra: Record<string, unknown> = {}) =>
    createSale(adminActor, { counterId, paymentMethod: "CASH", paidAmount: 10_000, lines, ...extra });

  it("dates by Bangladesh calendar day", () => {
    // 01:00 in Dhaka on 10 Dec is still 9 Dec in UTC.
    expect(dhakaDate(new Date("2026-12-09T19:00:00Z"))).toBe("2026-12-10");
    expect(dhakaDayStart("2026-12-10").toISOString()).toBe("2026-12-09T18:00:00.000Z");
    expect(dhakaDayEnd("2026-12-10").toISOString()).toBe("2026-12-10T18:00:00.000Z");
  });

  it("matches Due collections for a name-only customer and refuses over-collection", async () => {
    await sell([{ itemId: teaId, qty: 4, rate: 50 }], { paymentMethod: "DUE", paidAmount: 200, customerName: "Rahim Uddin" });
    let [row] = await dueLedgerForUnit(businessUnitId);
    expect(row).toMatchObject({ name: "Rahim Uddin", dueTotal: 200, balance: 200 });

    await expect(collectCustomerDue(adminActor, { counterId, customerMobile: row.mobile, amount: 500, method: "CASH" })).rejects.toThrow(/owes only 200/);
    await collectCustomerDue(adminActor, { counterId, customerMobile: row.mobile, amount: 150, method: "CASH" });
    [row] = await dueLedgerForUnit(businessUnitId);
    expect(row).toMatchObject({ collectedTotal: 150, balance: 50 });
  });

  it("counts Due paid as part of a split payment", async () => {
    await sell([{ itemId: teaId, qty: 2, rate: 50 }], {
      paidAmount: 100,
      customerMobile: "01700000000",
      paymentSplits: [
        { method: "CASH", amount: 40 },
        { method: "DUE", amount: 60 },
      ],
    });
    const row = (await dueLedgerForUnit(businessUnitId)).find((c) => c.mobile === "01700000000");
    expect(row).toMatchObject({ dueTotal: 60, balance: 60 });
  });

  it("refuses a Cash Out larger than the cash in the drawer", async () => {
    await expect(recordSessionCash(adminActor, { counterId, type: "CASH_OUT", amount: 1_000_000, reason: "test" })).rejects.toThrow(/cash is in the drawer/);
    const session = await recordSessionCash(adminActor, { counterId, type: "CASH_OUT", amount: 10, reason: "Ice" });
    expect(session.totals.cashOut).toBe(10);
  });

  it("checks recipe ingredient stock and deducts it with the sale", async () => {
    await expect(sell([{ itemId: burgerId, qty: 1, rate: 200 }])).rejects.toThrow(/Not enough stock.*Bun/);
    await prisma.stockEntry.create({
      data: { businessUnitId, warehouseId, itemId: bunId, qty: 2, source: "ADJUSTMENT", postingDate: new Date("2026-12-01"), createdBy: "t" },
    });
    await sell([{ itemId: burgerId, qty: 2, rate: 200 }]);
    const left = await prisma.stockEntry.aggregate({ where: { warehouseId, itemId: bunId }, _sum: { qty: true } });
    expect(Number(left._sum.qty)).toBe(0);
  });

  it("bills an order and closes it in the same step; a stale BILLING claim can be taken over", async () => {
    const order = await createOrder(adminActor, { counterId, orderType: "PICKUP", lines: [{ itemId: teaId, qty: 1 }] });
    // A terminal crashed mid-billing three minutes ago.
    await prisma.$executeRaw`UPDATE pos_orders SET status = 'BILLING', "updatedAt" = ${new Date(Date.now() - 3 * 60_000)} WHERE id = ${order.id}::uuid`;
    const { order: billed, sale } = await billOrder(adminActor, order.id, { paymentMethod: "CASH", paidAmount: 50 });
    expect(billed).toMatchObject({ status: "BILLED", saleId: sale.id });

    // A failed sale hands the order back instead of leaving it in BILLING.
    const other = await createOrder(adminActor, { counterId, orderType: "PICKUP", lines: [{ itemId: teaId, qty: 1 }] });
    await expect(billOrder(adminActor, other.id, { paymentMethod: "CASH", paidAmount: 1 })).rejects.toThrow(/has to pay/);
    expect((await prisma.posOrder.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("OPEN");
  });

  it("moves kitchen tickets forward only", async () => {
    const order = await createOrder(adminActor, { counterId, orderType: "DINE_IN", sendToKitchen: true, lines: [{ itemId: teaId, qty: 1 }] });
    const ticketId = order.lines[0].ticketId!;
    expect((await setTicketStatus(adminActor, ticketId, { status: "READY" })).status).toBe("READY");
    await expect(setTicketStatus(adminActor, ticketId, { status: "QUEUED" })).rejects.toThrow(/already ready/);
    await expect(setTicketStatus(adminActor, ticketId, { status: "CANCELLED" })).rejects.toThrow(/Cancel the order/);
    expect((await setTicketStatus(adminActor, ticketId, { status: "SERVED" })).status).toBe("SERVED");
    // Pressing Served twice is harmless.
    expect((await setTicketStatus(adminActor, ticketId, { status: "SERVED" })).status).toBe("SERVED");
  });
});
