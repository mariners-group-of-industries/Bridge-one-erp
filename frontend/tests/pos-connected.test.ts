import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
vi.mock("@/lib/prisma/client", async () => ({ db: (await import("./helpers/test-db")).testPrisma }));
import { createSale, voidSale } from "@/features/pos/server/pos.service";
import { acknowledgeKitchenPrint, billOrder, claimKitchenPrints, closeSession, collectCustomerDue, createOrder, currentSession, openSession, terminalBootstrap } from "@/features/pos/server/pos-orders.service";
import { syncOfflineSales } from "@/features/pos/server/pos-offline.service";
import { dueLedgerForUnit } from "@/features/pos/server/pos-config.service";
import { postPendingDocuments } from "@/lib/accounting/posting.service";
import { runPosReport } from "@/features/pos/server/pos-report-engine";
import { dhakaDate } from "@/features/pos/lib/dhaka-date";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { startTestDb, stopTestDb } from "./helpers/test-db";

describe("ERP and desktop POS shared contract", () => {
  let prisma: PrismaClient;
  let unit: string, warehouse: string, counter: string, other: string, tea: string, dish: string, ingredient: string;
  const sale = (extra: Record<string, unknown> = {}) => createSale(adminActor, {
    counterId: counter, paymentMethod: "CASH", paidAmount: 50,
    lines: [{ itemId: tea, qty: 1, rate: 50 }], ...extra,
  });
  beforeAll(async () => {
    prisma = await startTestDb();
    const company = await prisma.company.create({ data: companyInput });
    unit = (await prisma.businessUnit.create({ data: { ...businessUnitInput, companyId: company.id } })).id;
    const office = await prisma.office.create({ data: { ...officeInput, businessUnitId: unit } });
    warehouse = (await prisma.warehouse.create({ data: { officeId: office.id, name: "Shared kitchen" } })).id;
    counter = (await prisma.posCounter.create({ data: { businessUnitId: unit, warehouseId: warehouse, code: "11", name: "Desktop" } })).id;
    other = (await prisma.posCounter.create({ data: { businessUnitId: unit, warehouseId: warehouse, code: "12", name: "ERP" } })).id;
    tea = (await prisma.item.create({ data: { businessUnitId: unit, code: "TEA", name: "Tea", uom: "Cup", itemType: "Service", salesRate: 50 } })).id;
    dish = (await prisma.item.create({ data: { businessUnitId: unit, code: "DISH", name: "Dish", uom: "Plate", itemType: "Service", salesRate: 200 } })).id;
    ingredient = (await prisma.item.create({ data: { businessUnitId: unit, code: "ING", name: "Ingredient", uom: "Pcs", purchasePrice: 10 } })).id;
    await prisma.posSetupRecord.create({ data: { businessUnitId: unit, kind: "RECIPE", recordKey: "dish", data: { dishItemId: dish, ingredients: [{ itemId: ingredient, qty: 2 }] }, createdBy: "test", updatedBy: "test" } });
    await prisma.stockEntry.create({ data: { businessUnitId: unit, warehouseId: warehouse, itemId: ingredient, qty: 100, source: "ADJUSTMENT", postingDate: new Date(), createdBy: "test" } });
    await openSession(adminActor, { counterId: counter, openingCash: 100 });
    await openSession(adminActor, { counterId: other, openingCash: 0 });
  });
  afterAll(stopTestDb);

  it("advertises the same retry contract to desktop and browser terminals", async () => {
    const boot = await terminalBootstrap(adminActor, counter);
    expect(boot.protocol.version).toBe(2);
    expect(boot.protocol.capabilities).toContain("idempotent-billing");
  });

  it("saves online retries once and recognizes their offline recovery", async () => {
    const clientRef = randomUUID();
    const first = await sale({ clientRef });
    expect((await sale({ clientRef })).id).toBe(first.id);
    const [recovered] = await syncOfflineSales(adminActor, { counterId: counter, sales: [{ clientRef, offlineNumber: "OFF-RECOVER", soldAt: new Date().toISOString(), paymentMethod: "CASH", paidAmount: 50, lines: [{ itemId: tea, qty: 1, rate: 50 }] }] });
    expect(recovered).toMatchObject({ status: "DUPLICATE", saleId: first.id });
    expect(await prisma.posSale.count({ where: { clientRef } })).toBe(1);
    await expect(sale({ counterId: other, clientRef })).rejects.toThrow(/another counter/);
  });

  it("deduplicates concurrent direct sale requests", async () => {
    const clientRef = randomUUID();
    const results = await Promise.all([sale({ clientRef }), sale({ clientRef })]);
    expect(results[0].id).toBe(results[1].id);
    expect(await prisma.posSale.count({ where: { clientRef } })).toBe(1);
  });

  it("recovers order creation and partial bill responses without charging remaining items twice", async () => {
    const clientRef = randomUUID();
    const payload = { clientRef, counterId: counter, orderType: "PICKUP", sendToKitchen: true, lines: [{ itemId: tea, qty: 2 }] };
    const order = await createOrder(adminActor, payload);
    expect((await createOrder(adminActor, payload)).id).toBe(order.id);
    expect(await prisma.posKitchenTicket.count({ where: { orderId: order.id } })).toBe(1);
    const payment = { clientRef: randomUUID(), paymentMethod: "CASH", paidAmount: 50, splitLines: [{ lineId: order.lines[0].id, qty: 1 }] };
    const first = await billOrder(adminActor, order.id, payment);
    const retry = await billOrder(adminActor, order.id, payment);
    expect(retry.sale.id).toBe(first.sale.id);
    expect(retry.order.lines[0].qty).toBe(1);
    expect(await prisma.posSale.count({ where: { orderId: order.id } })).toBe(1);
    const final = await billOrder(adminActor, order.id, { clientRef: randomUUID(), paymentMethod: "CASH", paidAmount: 50 });
    expect(final.order.status).toBe("BILLED");
  });

  it("records discounted VAT-exempt offline figures exactly and rejects an underpaid bill", async () => {
    const offline = { clientRef: randomUUID(), offlineNumber: "OFF-DISCOUNT", soldAt: new Date().toISOString(), paymentMethod: "CASH", paidAmount: 40, discount: 5, vatPercent: 15, exemptItemIds: [tea], lines: [{ itemId: tea, qty: 1, rate: 50, discount: 5 }] };
    const [result] = await syncOfflineSales(adminActor, { counterId: counter, sales: [offline] });
    expect(result.status).toBe("SYNCED");
    const saved = await prisma.posSale.findUniqueOrThrow({ where: { id: result.saleId } });
    expect(Number(saved.total)).toBe(40);
    expect(Number(saved.vatAmount)).toBe(0);
    const [bad] = await syncOfflineSales(adminActor, { counterId: counter, sales: [{ ...offline, clientRef: randomUUID(), paidAmount: 1 }] });
    expect(bad).toMatchObject({ status: "FAILED" });
  });

  it("serializes Due collection across ERP and desktop counters", async () => {
    const customerMobile = "01712345678";
    await sale({ paymentMethod: "DUE", customerMobile });
    const results = await Promise.allSettled([
      collectCustomerDue(adminActor, { counterId: counter, customerMobile, amount: 40, method: "CASH" }),
      collectCustomerDue(adminActor, { counterId: other, customerMobile, amount: 40, method: "CASH" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await dueLedgerForUnit(unit)).find((c) => c.mobile === customerMobile)?.balance).toBe(10);
  });

  it("protects Due collections when voiding a credit bill", async () => {
    const customerMobile = "01799999999";
    const bill = await sale({ paymentMethod: "DUE", customerMobile });
    await collectCustomerDue(adminActor, { counterId: counter, customerMobile, amount: 30, method: "CASH" });
    await expect(voidSale(adminActor, bill.id, { reason: "Test" })).rejects.toThrow(/collections/);
  });

  it("posts recipe inventory cost frozen at sale time and balanced voucher split payments", async () => {
    const dishBill = await sale({ paidAmount: 200, lines: [{ itemId: dish, qty: 1, rate: 200 }] });
    await prisma.item.update({ where: { id: ingredient }, data: { purchasePrice: 99 } });
    await prisma.posSetupRecord.create({ data: { businessUnitId: unit, kind: "VOUCHER", recordKey: "gift", data: { voucherCode: "GIFT10", status: "Active", amount: 10, pendingAmount: 10, count: 1 }, createdBy: "test", updatedBy: "test" } });
    const voucherBill = await sale({ voucherCode: "GIFT10", paidAmount: 40, paymentSplits: [{ method: "CASH", amount: 20 }, { method: "CARD", amount: 20 }] });
    const roles = ["CASH", "BANK", "RECEIVABLE", "SALES_REVENUE", "VAT_PAYABLE", "COGS", "INVENTORY", "POS_VOUCHER_LIABILITY", "POS_LOYALTY_EXPENSE"];
    const accounts = new Map<string, string>();
    for (const [index, key] of roles.entries()) {
      const accountType = key === "SALES_REVENUE" ? "REVENUE" : ["COGS", "POS_LOYALTY_EXPENSE"].includes(key) ? "EXPENSE" : ["VAT_PAYABLE", "POS_VOUCHER_LIABILITY"].includes(key) ? "LIABILITY" : "ASSET";
      const account = await prisma.account.create({ data: { code: `POS-${index}`, name: key, accountType, accountSubtype: key, normalBalance: ["REVENUE", "LIABILITY"].includes(accountType) ? "CREDIT" : "DEBIT" } });
      accounts.set(key, account.id);
      await prisma.postingAccount.create({ data: { key, accountId: account.id } });
    }
    await postPendingDocuments("test");
    const recipe = await prisma.journalVoucher.findFirstOrThrow({ where: { sourceType: "POS_SALE", sourceId: dishBill.id }, include: { lines: true } });
    expect(recipe.lines.find((l) => l.accountId === accounts.get("COGS"))?.debit.toNumber()).toBe(20);
    const redeemed = await prisma.journalVoucher.findFirstOrThrow({ where: { sourceType: "POS_SALE", sourceId: voucherBill.id }, include: { lines: true } });
    expect(redeemed.lines.find((l) => l.accountId === accounts.get("POS_VOUCHER_LIABILITY"))?.debit.toNumber()).toBe(10);
    expect(redeemed.lines.reduce((sum, l) => sum + Number(l.debit) - Number(l.credit), 0)).toBe(0);
    const report = await runPosReport(adminActor, { tab: "POS_SALES_REPORT", type: "FOOD_COST_MARGIN", from: dhakaDate(), to: dhakaDate(), businessUnitId: unit });
    expect(report.rows.find((row) => row.code === "DISH")?.cost).toBe(20);
  });

  it("includes the last committed sale when freezing a shift", async () => {
    await sale();
    const before = await currentSession(adminActor, counter);
    const closed = await closeSession(adminActor, { counterId: counter, closingCash: before!.expectedCash ?? 0 });
    expect(closed.totals.saleCount).toBe(before!.totals.saleCount);
    expect(closed.totals.byMethod).toEqual(before!.totals.byMethod);
  });

  it("retries a failed kitchen print and only marks it printed after acknowledgement", async () => {
    const order = await createOrder(adminActor, { counterId: other, orderType: "PICKUP", lines: [{ itemId: tea, qty: 1 }], sendToKitchen: true }, null, { waiter: true });
    const [claimed] = await claimKitchenPrints(adminActor, other, null, true);
    expect(claimed.orderId).toBe(order.id);
    expect((await prisma.posKitchenTicket.findUniqueOrThrow({ where: { id: claimed.id } })).printedAt).toBeNull();
    expect(await claimKitchenPrints(adminActor, other, null, true)).toEqual([]);
    expect(await claimKitchenPrints(adminActor, other)).toEqual([]);
    await acknowledgeKitchenPrint(adminActor, { counterId: other, ticketId: claimed.id, claimId: claimed.printClaimId!, printed: false });
    const [retried] = await claimKitchenPrints(adminActor, other, null, true);
    expect(retried.id).toBe(claimed.id);
    await acknowledgeKitchenPrint(adminActor, { counterId: other, ticketId: retried.id, claimId: retried.printClaimId!, printed: true });
    await acknowledgeKitchenPrint(adminActor, { counterId: other, ticketId: retried.id, claimId: retried.printClaimId!, printed: true });
    expect(await claimKitchenPrints(adminActor, other, null, true)).toEqual([]);
  });
});
