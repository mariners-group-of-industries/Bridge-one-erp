import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";

// Route database access to the per-file PGlite test database.
vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});

import { createItem } from "@/features/sales/masters/services/masters.service";
import { dhakaToday, ownerOverview } from "@/features/pos/server/pos-owner.service";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { startTestDb, stopTestDb } from "./helpers/test-db";

/** Owner App: the day's sales, comparison, cash at the counter and alerts. */
describe("POS Owner App figures", () => {
  let prisma: PrismaClient;
  let businessUnitId: string;
  let counterId: string;
  let warehouseId: string;
  let teaId: string;
  let sessionId: string;
  let seq = 0;

  // Bills are made an hour ago, so they fall inside "today so far" (and yesterday's inside the same span).
  const sale = async (o: { at: Date; total: number; subtotal?: number; discount?: number; method?: "CASH" | "CARD"; paid?: number; change?: number; voided?: boolean; session?: boolean }) =>
    prisma.posSale.create({
      data: {
        businessUnitId,
        counterId,
        warehouseId,
        number: `POS-${++seq}`,
        saleDate: o.at,
        soldAt: o.at,
        subtotal: o.subtotal ?? o.total,
        discount: o.discount ?? 0,
        total: o.total,
        paidAmount: o.paid ?? o.total,
        changeAmount: o.change ?? 0,
        paymentMethod: o.method ?? "CASH",
        status: o.voided ? "VOIDED" : "COMPLETED",
        voidReason: o.voided ? "wrong table" : null,
        voidedBy: o.voided ? "Manager" : null,
        voidedAt: o.voided ? o.at : null,
        createdBy: "Cashier",
        sessionId: o.session ? sessionId : null,
        lines: { create: [{ lineNo: 1, itemId: teaId, qty: 2, rate: o.total / 2, amount: o.total }] },
      },
    });

  beforeAll(async () => {
    prisma = await startTestDb();
    const companyId = (await prisma.company.create({ data: companyInput })).id;
    businessUnitId = (await prisma.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
    const officeId = (await prisma.office.create({ data: { ...officeInput, businessUnitId } })).id;
    warehouseId = (await prisma.warehouse.create({ data: { officeId, name: "Kitchen Store" } })).id;
    teaId = (await createItem(adminActor, { businessUnitId, name: "Milk Tea", uom: "Cup", salesRate: 50 })).id;
    counterId = (await prisma.posCounter.create({ data: { businessUnitId, warehouseId, code: "C1", name: "Front Counter" } })).id;
    sessionId = (await prisma.posSession.create({ data: { businessUnitId, counterId, number: "SES-1", status: "OPEN", openingCash: 1000, openedBy: "Cashier" } })).id;

    // Halfway between the start of today (Bangladesh) and now: always inside "today so far",
    // and its time yesterday is inside yesterday's same span — even just after midnight.
    const startOfToday = Date.parse(`${dhakaToday()}T00:00:00Z`) - 6 * 3_600_000;
    const hourAgo = new Date(startOfToday + Math.floor((Date.now() - startOfToday) / 2));
    await sale({ at: hourAgo, total: 500, method: "CASH", paid: 600, change: 100, session: true });
    await sale({ at: hourAgo, total: 300, subtotal: 400, discount: 100, method: "CARD" });
    await sale({ at: hourAgo, total: 200, voided: true });
    await sale({ at: new Date(hourAgo.getTime() - 86_400_000), total: 400 });
  });

  afterAll(async () => {
    await stopTestDb();
  });

  it("adds up today's bills, leaves voids out and compares with yesterday at the same time", async () => {
    const day = await ownerOverview(adminActor, {});
    expect(day.isToday).toBe(true);
    expect(day.date).toBe(dhakaToday());
    expect(day.sales).toMatchObject({ net: 800, bills: 2, avgBill: 400, discount: 100, voids: 1, voidTotal: 200 });
    expect(day.compare.yesterday).toEqual({ net: 400, bills: 1 });
    expect(day.compare.upToNow).toBe(true);
    expect(day.methods.find((m) => m.method === "CASH")).toMatchObject({ amount: 500, bills: 1 });
    expect(day.methods.find((m) => m.method === "CARD")).toMatchObject({ amount: 300, bills: 1 });
    expect(day.hours.reduce((t, h) => t + h.net, 0)).toBe(800);
    expect(day.topItems[0]).toMatchObject({ name: "Milk Tea", qty: 4, amount: 800 });
    expect(day.live).not.toBeNull();
  });

  it("shows the cash the open drawer should hold and flags voids and big discounts", async () => {
    const day = await ownerOverview(adminActor, {});
    const counter = day.counters.find((c) => c.id === counterId)!;
    // Opening float 1,000 + cash taken 600 − change 100.
    expect(counter.session).toMatchObject({ status: "OPEN", number: "SES-1", expectedCash: 1500 });
    expect(day.alerts.map((a) => a.kind).sort()).toEqual(["DISCOUNT", "VOID"]);
    expect(day.alerts.find((a) => a.kind === "DISCOUNT")!.title).toMatch(/25% discount/);
  });

  it("flags cash short when a closed session counted less than expected", async () => {
    await prisma.posSession.update({ where: { id: sessionId }, data: { status: "CLOSED", closedAt: new Date(), expectedCash: 1500, closingCash: 1450, closedBy: "Cashier" } });
    const day = await ownerOverview(adminActor, {});
    expect(day.counters.find((c) => c.id === counterId)!.session).toMatchObject({ status: "CLOSED", variance: -50 });
    expect(day.alerts.find((a) => a.kind === "VARIANCE")).toMatchObject({ amount: 50, title: expect.stringMatching(/short/) });
  });

  it("refuses a day in the future and a business unit without counters", async () => {
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    await expect(ownerOverview(adminActor, { date: tomorrow })).rejects.toThrow(/today or an earlier day/);
    await expect(ownerOverview(adminActor, { businessUnitId: "00000000-0000-4000-8000-000000000000" })).rejects.toThrow(/no POS counter/);
  });
});
