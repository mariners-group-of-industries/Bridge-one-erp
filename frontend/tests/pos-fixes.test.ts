import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";

// Route database access to the per-file PGlite test database.
vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});

import { createItem } from "@/features/sales/masters/services/masters.service";
import { assertManagerPin, dueLedgerForUnit, getRawPosConfig } from "@/features/pos/server/pos-config.service";
import { listSetupRecords, replaceSetupRecords } from "@/features/pos/server/pos-setup.service";
import { runPosReport } from "@/features/pos/server/pos-report-engine";
import { syncOfflineSales } from "@/features/pos/server/pos-offline.service";
import { billOrder, collectCustomerDue, createOrder, openSession, recordSessionCash, setTicketStatus } from "@/features/pos/server/pos-orders.service";
import { createSale } from "@/features/pos/server/pos.service";
import { dhakaDate, dhakaDayEnd, dhakaDayStart } from "@/features/pos/lib/dhaka-date";
import { postPendingDocuments } from "@/lib/accounting/posting.service";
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

  it("asks for the manager PIN when line discounts pass 15%", async () => {
    await prisma.posSetupRecord.create({
      data: { businessUnitId, kind: "POS_CONFIG", recordKey: "DEFAULT", sortOrder: 0, data: { managerPin: "4321" }, createdBy: "t", updatedBy: "t" },
    });
    try {
      await expect(sell([{ itemId: teaId, qty: 2, rate: 50, discount: 30 } as never])).rejects.toThrow(/Manager PIN required/);
      const sale = await sell([{ itemId: teaId, qty: 2, rate: 50, discount: 30 } as never], { managerPin: "4321" });
      expect(sale.total).toBe(70);
    } finally {
      await prisma.posSetupRecord.deleteMany({ where: { businessUnitId, kind: "POS_CONFIG" } });
    }
  });

  it("never sends the manager PIN to the setup page and keeps it on a save without one", async () => {
    await replaceSetupRecords(adminActor, "POS_CONFIG", { items: [{ id: "DEFAULT", managerPin: "9999", mushakEnabled: false }] }, businessUnitId);
    const [cfg] = await listSetupRecords(adminActor, "POS_CONFIG", businessUnitId);
    expect(cfg).not.toHaveProperty("managerPin");
    expect(cfg.hasManagerPin).toBe(true);
    // The page saves its fields without the PIN: the stored PIN stays.
    await replaceSetupRecords(adminActor, "POS_CONFIG", { items: [{ ...cfg, mushakEnabled: true }] }, businessUnitId);
    expect((await getRawPosConfig(prisma, businessUnitId)).pin.hash).toMatch(/^scrypt\$/);
    await expect(assertManagerPin(prisma, businessUnitId, "9999", "test")).resolves.toBeUndefined();
    await expect(assertManagerPin(prisma, businessUnitId, "1234", "test")).rejects.toThrow(/Manager PIN/);
    await replaceSetupRecords(adminActor, "POS_CONFIG", { items: [{ id: "DEFAULT", clearManagerPin: true }] }, businessUnitId);
    expect((await getRawPosConfig(prisma, businessUnitId)).hasManagerPin).toBe(false);
  });

  it("reports Due in the daily collection and the customer credit report", async () => {
    const day = dhakaDate();
    const q = { tab: "POS_SALES_REPORT" as const, from: day, to: day, businessUnitId };
    const daily = await runPosReport(adminActor, { ...q, type: "DAILY_SALES_COLLECTION" });
    expect(daily.totals.due).toBe(260);
    const credit = await runPosReport(adminActor, { ...q, type: "CUSTOMER_CREDIT" });
    const rahim = credit.rows.find((r) => r.name === "Rahim Uddin");
    expect(rahim).toMatchObject({ bills: 1, periodDue: 200, collected: 150, balance: 50 });
  });

  it("takes recipe ingredients out of stock for offline bills too", async () => {
    const [res] = await syncOfflineSales(adminActor, {
      counterId,
      sales: [{ clientRef: "offline-bill-0001", offlineNumber: "OFF-1", soldAt: new Date().toISOString(), paymentMethod: "CASH", paidAmount: 200, lines: [{ itemId: burgerId, qty: 1, rate: 200 }] }],
    });
    expect(res.status).toBe("SYNCED");
    const left = await prisma.stockEntry.aggregate({ where: { warehouseId, itemId: bunId }, _sum: { qty: true } });
    // Sold offline with no bun left: stock goes below zero rather than refusing a sale already made.
    expect(Number(left._sum.qty)).toBe(-1);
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

  it("posts POS customer Due collections to Cash/Bank against Receivable", async () => {
    const [cashAcc, bankAcc, arAcc, revAcc, vatAcc] = await Promise.all([
      prisma.account.create({ data: { code: "1000-POS", name: "POS Cash", accountType: "ASSET", accountSubtype: "CASH_IN_HAND", normalBalance: "DEBIT" } }),
      prisma.account.create({ data: { code: "1012-POS", name: "POS Bank", accountType: "ASSET", accountSubtype: "CASH_AT_BANK", normalBalance: "DEBIT" } }),
      prisma.account.create({ data: { code: "1200-POS", name: "POS AR", accountType: "ASSET", accountSubtype: "ACCOUNTS_RECEIVABLE", normalBalance: "DEBIT" } }),
      prisma.account.create({ data: { code: "4000-POS", name: "POS Rev", accountType: "REVENUE", accountSubtype: "SALES_REVENUE", normalBalance: "CREDIT" } }),
      prisma.account.create({ data: { code: "2240-POS", name: "POS VAT", accountType: "LIABILITY", accountSubtype: "TAX_PAYABLE", normalBalance: "CREDIT" } }),
    ]);
    await prisma.postingAccount.createMany({
      data: [
        { key: "CASH", accountId: cashAcc.id },
        { key: "BANK", accountId: bankAcc.id },
        { key: "RECEIVABLE", accountId: arAcc.id },
        { key: "SALES_REVENUE", accountId: revAcc.id },
        { key: "VAT_PAYABLE", accountId: vatAcc.id },
      ],
      skipDuplicates: true,
    });
    const run = await postPendingDocuments("pos-due-test");
    expect(run.posted.POS_DUE_COLLECTION).toBeGreaterThanOrEqual(1);
    const jv = await prisma.journalVoucher.findFirst({
      where: { sourceType: "POS_DUE_COLLECTION" },
      include: { lines: true },
    });
    expect(jv).not.toBeNull();
    expect(jv!.lines.some((l) => l.accountId === cashAcc.id && Number(l.debit) === 150)).toBe(true);
    expect(jv!.lines.some((l) => l.accountId === arAcc.id && Number(l.credit) === 150)).toBe(true);
  });
});
