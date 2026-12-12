import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";

// Route database access to the per-file PGlite test database.
vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});

import { createItem } from "@/features/sales/masters/services/masters.service";
import { closeSession, openSession } from "@/features/pos/server/pos-orders.service";
import { assertOfflineBillAllowed, OFFLINE_MAX_AGE_MS, offlineTotals, syncOfflineSales } from "@/features/pos/server/pos-offline.service";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { startTestDb, stopTestDb } from "./helpers/test-db";

/** A bill made offline an hour ago (bills older than a week are refused). */
const SOLD_AT = new Date(Math.floor((Date.now() - 3_600_000) / 1000) * 1000).toISOString();

/** Offline POS: bills the till made without the server are uploaded later, once each. */
describe("POS offline sync", () => {
  let prisma: PrismaClient;
  let counterId: string;
  let warehouseId: string;
  let teaId: string;
  let waterId: string;

  const bill = (over: Record<string, unknown> = {}) => ({
    clientRef: randomUUID(),
    offlineNumber: "OFF-11-0001",
    soldAt: SOLD_AT,
    orderType: "PICKUP",
    cashier: "Rahim",
    discount: 10,
    vatPercent: 5,
    paymentMethod: "CASH",
    paidAmount: 500,
    lines: [
      { itemId: teaId, qty: 2, rate: 50 },
      { itemId: waterId, qty: 3, rate: 20 },
    ],
    ...over,
  });

  beforeAll(async () => {
    prisma = await startTestDb();
    const companyId = (await prisma.company.create({ data: companyInput })).id;
    const businessUnitId = (await prisma.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
    const officeId = (await prisma.office.create({ data: { ...officeInput, businessUnitId } })).id;
    warehouseId = (await prisma.warehouse.create({ data: { officeId, name: "Kitchen Store" } })).id;
    teaId = (await createItem(adminActor, { businessUnitId, name: "Milk Tea", uom: "Cup", salesRate: 50 })).id;
    await prisma.item.update({ where: { id: teaId }, data: { itemType: "Service" } });
    // A stocked item with nothing on hand: the offline sale already happened, so stock goes negative.
    waterId = (await createItem(adminActor, { businessUnitId, name: "Water", uom: "Pcs", salesRate: 20 })).id;
    counterId = (await prisma.posCounter.create({ data: { businessUnitId, warehouseId, code: "11", name: "Front Counter" } })).id;
  });

  afterAll(async () => {
    await stopTestDb();
  });

  it("works out the bill the way the till does", () => {
    expect(offlineTotals({ lines: [{ itemId: "x", qty: 2, rate: 50 }, { itemId: "y", qty: 3, rate: 20 }], discount: 10, vatPercent: 5 })).toMatchObject({
      subtotal: 160,
      discount: 10,
      vatAmount: 7.5,
      total: 157.5,
    });
    // A discount bigger than the bill never makes it negative.
    expect(offlineTotals({ lines: [{ itemId: "x", qty: 1, rate: 30 }], discount: 99, vatPercent: 0 }).total).toBe(0);
  });

  it("refuses what a till could not have done offline: old bills, short payment, big discounts behind a PIN", () => {
    const now = Date.parse("2026-12-12T10:00:00.000Z");
    const figures = { subtotal: 1000, discount: 100, total: 900 };
    const ok = { soldAt: "2026-12-12T09:00:00.000Z", paidAmount: 900 };
    expect(() => assertOfflineBillAllowed(ok, figures, { hasManagerPin: true, now })).not.toThrow();
    const old = new Date(now - OFFLINE_MAX_AGE_MS - 60_000).toISOString();
    expect(() => assertOfflineBillAllowed({ ...ok, soldAt: old }, figures, { hasManagerPin: false, now })).toThrow(/more than 7 days old/);
    expect(() => assertOfflineBillAllowed({ ...ok, paidAmount: 500 }, figures, { hasManagerPin: false, now })).toThrow(/not paid in full/);
    const big = { subtotal: 1000, discount: 200, total: 800 };
    expect(() => assertOfflineBillAllowed({ ...ok, paidAmount: 800 }, big, { hasManagerPin: true, now })).toThrow(/above 15%/);
    // Line discounts count toward the 15% as well.
    expect(() => assertOfflineBillAllowed({ ...ok, paidAmount: 800 }, { subtotal: 800, discount: 0, lineDiscount: 200, total: 800 }, { hasManagerPin: true, now })).toThrow(/above 15%/);
    // Without a manager PIN the till allows any discount, and so does the server.
    expect(() => assertOfflineBillAllowed({ ...ok, paidAmount: 800 }, big, { hasManagerPin: false, now })).not.toThrow();
  });

  it("saves an offline bill as charged, in its session, with the time it was sold", async () => {
    const session = await openSession(adminActor, { counterId, openingCash: 1000 });
    const b = bill({ sessionId: session.id });
    const [res] = await syncOfflineSales(adminActor, { counterId, sales: [b] });
    expect(res.status).toBe("SYNCED");
    expect(res.number).toMatch(/POS-/);

    const sale = await prisma.posSale.findUniqueOrThrow({ where: { id: res.saleId! }, include: { lines: true } });
    expect(sale.clientRef).toBe(b.clientRef);
    expect(sale.sessionId).toBe(session.id);
    expect(sale.soldAt.toISOString()).toBe(SOLD_AT);
    expect(Number(sale.total)).toBe(157.5);
    expect(Number(sale.changeAmount)).toBe(342.5);
    expect(sale.createdBy).toBe("Rahim");
    expect(sale.tableRef).toBe("Pick up OFF-11-0001");
    expect(sale.lines).toHaveLength(2);
    expect((sale.promotions as { offline?: { number?: string } }).offline?.number).toBe("OFF-11-0001");

    // Only the stocked item leaves the warehouse, even below zero.
    const stock = await prisma.stockEntry.findMany({ where: { sourceId: sale.id } });
    expect(stock).toHaveLength(1);
    expect(stock[0]).toMatchObject({ itemId: waterId, warehouseId });
    expect(Number(stock[0].qty)).toBe(-3);

    // The bill counts in the session's cash.
    const closed = await closeSession(adminActor, { counterId, closingCash: 1157.5 });
    expect(closed.totals.saleCount).toBe(1);
    expect(closed.expectedCash).toBe(1157.5);
  });

  it("saves a bill uploaded twice only once", async () => {
    const b = bill();
    const [first] = await syncOfflineSales(adminActor, { counterId, sales: [b] });
    const [again] = await syncOfflineSales(adminActor, { counterId, sales: [b] });
    expect(first.status).toBe("SYNCED");
    expect(again).toMatchObject({ status: "DUPLICATE", saleId: first.saleId, number: first.number });
    expect(await prisma.posSale.count({ where: { clientRef: b.clientRef } })).toBe(1);
  });

  it("fails a bad bill on its own and still saves the others", async () => {
    const good = bill();
    const foreign = bill({ lines: [{ itemId: randomUUID(), qty: 1, rate: 10 }] });
    const broken = bill({ paymentMethod: "VOUCHER" });
    const results = await syncOfflineSales(adminActor, { counterId, sales: [foreign, good, broken] });
    expect(results.map((r) => r.status)).toEqual(["FAILED", "SYNCED", "FAILED"]);
    expect(results[0].error).toMatch(/not sold in this business unit/);
    expect(results[0].clientRef).toBe(foreign.clientRef);
  });

  it("files a bill whose session was closed under the counter's open session, or none", async () => {
    const old = await openSession(adminActor, { counterId, openingCash: 0 });
    await closeSession(adminActor, { counterId, closingCash: 0 });
    const [orphan] = await syncOfflineSales(adminActor, { counterId, sales: [bill({ sessionId: old.id })] });
    expect((await prisma.posSale.findUniqueOrThrow({ where: { id: orphan.saleId! } })).sessionId).toBeNull();

    const current = await openSession(adminActor, { counterId, openingCash: 0 });
    const [moved] = await syncOfflineSales(adminActor, { counterId, sales: [bill({ sessionId: old.id })] });
    expect((await prisma.posSale.findUniqueOrThrow({ where: { id: moved.saleId! } })).sessionId).toBe(current.id);
  });

  it("never dates a bill in the future", async () => {
    const [res] = await syncOfflineSales(adminActor, { counterId, sales: [bill({ soldAt: "2099-01-01T00:00:00.000Z" })] });
    const sale = await prisma.posSale.findUniqueOrThrow({ where: { id: res.saleId! } });
    expect(sale.soldAt.getTime()).toBeLessThan(Date.now() + 10 * 60_000);
  });
});
