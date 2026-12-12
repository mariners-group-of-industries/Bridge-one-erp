import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
vi.mock("@/lib/prisma/client", async () => ({ db: (await import("./helpers/test-db")).testPrisma }));
import { createSale, voidSale } from "@/features/pos/server/pos.service";
import { createOrder, currentSession, floorStatus, getOrder, listTickets, mergeOrders, openSession } from "@/features/pos/server/pos-orders.service";
import { createReservation, setReservationStatus } from "@/features/pos/server/pos-reservations.service";
import { createSaleReturn, saleReturnable } from "@/features/pos/server/pos-returns.service";
import { giftCardByCode, issueGiftCard } from "@/features/pos/server/pos-giftcards.service";
import { postPendingDocuments } from "@/lib/accounting/posting.service";
import { runPosReport } from "@/features/pos/server/pos-report-engine";
import { dhakaDate } from "@/features/pos/lib/dhaka-date";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { startTestDb, stopTestDb } from "./helpers/test-db";

describe("POS part returns, gift cards and kitchen reports", () => {
  let prisma: PrismaClient;
  let unit: string, warehouse: string, counter: string, cola: string, burger: string;
  const onHand = async (itemId: string) =>
    Number((await prisma.stockEntry.aggregate({ where: { warehouseId: warehouse, itemId }, _sum: { qty: true } }))._sum.qty ?? 0);
  const cashTaken = async () => (await currentSession(adminActor, counter))!.totals.byMethod.CASH;

  beforeAll(async () => {
    prisma = await startTestDb();
    const company = await prisma.company.create({ data: companyInput });
    unit = (await prisma.businessUnit.create({ data: { ...businessUnitInput, companyId: company.id } })).id;
    const office = await prisma.office.create({ data: { ...officeInput, businessUnitId: unit } });
    warehouse = (await prisma.warehouse.create({ data: { officeId: office.id, name: "Shop" } })).id;
    counter = (await prisma.posCounter.create({ data: { businessUnitId: unit, warehouseId: warehouse, code: "11", name: "Till" } })).id;
    cola = (await prisma.item.create({ data: { businessUnitId: unit, code: "COLA", name: "Cola", uom: "Pcs", salesRate: 50, purchasePrice: 20 } })).id;
    burger = (await prisma.item.create({ data: { businessUnitId: unit, code: "BRG", name: "Burger", uom: "Pcs", itemType: "Service", salesRate: 200 } })).id;
    await prisma.stockEntry.create({ data: { businessUnitId: unit, warehouseId: warehouse, itemId: cola, qty: 100, source: "ADJUSTMENT", postingDate: new Date(), createdBy: "test" } });
    await openSession(adminActor, { counterId: counter, openingCash: 0 });
  });
  afterAll(stopTestDb);

  it("refunds the returned share of a discounted bill with VAT and puts shelf goods back", async () => {
    // 4 cola (200) + 1 burger (200) = 400, 10% off = 360, VAT 5% = 18 → 378
    const bill = await createSale(adminActor, {
      counterId: counter, paymentMethod: "CASH", paidAmount: 378, discount: 40, vatPercent: 5,
      lines: [{ itemId: cola, qty: 4, rate: 50 }, { itemId: burger, qty: 1, rate: 200 }],
    });
    expect(bill.total).toBe(378);
    const before = await cashTaken();
    const colaLine = bill.lines.find((l) => l.itemId === cola)!;
    const credit = await createSaleReturn(adminActor, bill.id, { counterId: counter, reason: "Flat drinks", lines: [{ lineId: colaLine.lineId, qty: 2 }] });
    // 2 cola = 100 of 400 line value = a quarter of the bill
    expect(credit.refundAmount).toBe(94.5);
    expect(credit.vatAmount).toBe(4.5);
    expect(credit.number).toMatch(/CN-/);
    expect(await onHand(cola)).toBe(98);
    expect(await cashTaken()).toBe(before - 94.5);
    const left = await saleReturnable(adminActor, bill.id);
    expect(left.lines.find((l) => l.lineId === colaLine.lineId)?.remainingQty).toBe(2);
    await expect(createSaleReturn(adminActor, bill.id, { counterId: counter, reason: "Again", lines: [{ lineId: colaLine.lineId, qty: 3 }] })).rejects.toThrow(/Only 2/);
  });

  it("never restocks cooked food, and the last return refunds exactly what is left", async () => {
    const bill = await createSale(adminActor, {
      counterId: counter, paymentMethod: "CASH", paidAmount: 149.99, discount: 0.01,
      lines: [{ itemId: cola, qty: 3, rate: 50 }],
    });
    const line = bill.lines[0];
    const first = await createSaleReturn(adminActor, bill.id, { counterId: counter, reason: "One back", lines: [{ lineId: line.lineId, qty: 1 }] });
    const rest = await createSaleReturn(adminActor, bill.id, { counterId: counter, reason: "Rest back", lines: [{ lineId: line.lineId, qty: 2 }] });
    expect(Math.round((first.refundAmount + rest.refundAmount) * 100) / 100).toBe(bill.amountDue);
    await expect(voidSale(adminActor, bill.id, { reason: "Too late" })).rejects.toThrow(/has a return/);

    const dish = await createSale(adminActor, { counterId: counter, paymentMethod: "CASH", paidAmount: 200, lines: [{ itemId: burger, qty: 1, rate: 200 }] });
    const back = await createSaleReturn(adminActor, dish.id, { counterId: counter, reason: "Cold", lines: [{ lineId: dish.lines[0].lineId, qty: 1, restock: true }] });
    expect(back.lines[0].restocked).toBe(false);
  });

  it("does not part-return a Due bill", async () => {
    const bill = await createSale(adminActor, { counterId: counter, paymentMethod: "DUE", paidAmount: 50, customerMobile: "01700000001", lines: [{ itemId: cola, qty: 1, rate: 50 }] });
    await expect(createSaleReturn(adminActor, bill.id, { counterId: counter, reason: "Not wanted", lines: [{ lineId: bill.lines[0].lineId, qty: 1 }] })).rejects.toThrow(/Due/);
  });

  it("sells, spends and restores gift cards, and refunds a return as store credit", async () => {
    const before = await cashTaken();
    const card = await issueGiftCard(adminActor, { counterId: counter, amount: 500, paymentMethod: "CASH", code: "gift-500", customerName: "Rina" });
    expect(card.code).toBe("GIFT-500");
    expect(await cashTaken()).toBe(before + 500);
    await expect(issueGiftCard(adminActor, { counterId: counter, amount: 10, code: "GIFT-500" })).rejects.toThrow(/already exists/);

    // 300 bill: 250 from the card, 50 cash
    const bill = await createSale(adminActor, {
      counterId: counter, paymentMethod: "VOUCHER", paidAmount: 300, giftCardCode: "gift-500",
      paymentSplits: [{ method: "VOUCHER", amount: 250 }, { method: "CASH", amount: 50 }],
      lines: [{ itemId: cola, qty: 6, rate: 50 }],
    });
    expect((await giftCardByCode(adminActor, counter, "GIFT-500")).balance).toBe(250);
    await expect(createSale(adminActor, {
      counterId: counter, paymentMethod: "VOUCHER", paidAmount: 300, giftCardCode: "GIFT-500", lines: [{ itemId: cola, qty: 6, rate: 50 }],
    })).rejects.toThrow(/only 250/);
    await expect(createSale(adminActor, {
      counterId: counter, paymentMethod: "CASH", paidAmount: 50, giftCardCode: "GIFT-500", lines: [{ itemId: cola, qty: 1, rate: 50 }],
    })).rejects.toThrow(/Voucher/);
    await voidSale(adminActor, bill.id, { reason: "Wrong table" });
    expect((await giftCardByCode(adminActor, counter, "GIFT-500")).balance).toBe(500);

    const cashBill = await createSale(adminActor, { counterId: counter, paymentMethod: "CASH", paidAmount: 100, customerMobile: "01711111111", lines: [{ itemId: cola, qty: 2, rate: 50 }] });
    const credit = await createSaleReturn(adminActor, cashBill.id, { counterId: counter, reason: "Exchange later", refundMethod: "VOUCHER", lines: [{ lineId: cashBill.lines[0].lineId, qty: 2 }] });
    expect(credit.giftCardCode).toMatch(/^\d{12}$/);
    const storeCredit = await giftCardByCode(adminActor, counter, credit.giftCardCode!);
    expect(storeCredit.balance).toBe(100);
    expect(storeCredit.customerMobile).toBe("01711111111");
    const session = (await currentSession(adminActor, counter))!;
    expect(session.totals.giftCardTotal).toBe(500);
    expect(session.totals.returnCount).toBeGreaterThanOrEqual(4);
  });

  it("posts balanced journals for returns and gift card sales", async () => {
    const roles = ["CASH", "BANK", "RECEIVABLE", "SALES_REVENUE", "VAT_PAYABLE", "COGS", "INVENTORY", "POS_VOUCHER_LIABILITY", "POS_LOYALTY_EXPENSE"];
    const accounts = new Map<string, string>();
    for (const [index, key] of roles.entries()) {
      const accountType = key === "SALES_REVENUE" ? "REVENUE" : ["COGS", "POS_LOYALTY_EXPENSE"].includes(key) ? "EXPENSE" : ["VAT_PAYABLE", "POS_VOUCHER_LIABILITY"].includes(key) ? "LIABILITY" : "ASSET";
      const account = await prisma.account.create({ data: { code: `RT-${index}`, name: key, accountType, accountSubtype: key, normalBalance: ["REVENUE", "LIABILITY"].includes(accountType) ? "CREDIT" : "DEBIT" } });
      accounts.set(key, account.id);
      await prisma.postingAccount.create({ data: { key, accountId: account.id } });
    }
    await postPendingDocuments("test");
    const returns = await prisma.journalVoucher.findMany({ where: { sourceType: "POS_SALE_RETURN" }, include: { lines: true } });
    expect(returns.length).toBeGreaterThanOrEqual(4);
    for (const j of returns) expect(Math.round(j.lines.reduce((t, l) => t + Number(l.debit) - Number(l.credit), 0) * 100)).toBe(0);
    const first = returns.find((j) => j.lines.some((l) => l.accountId === accounts.get("VAT_PAYABLE") && Number(l.debit) === 4.5))!;
    expect(first.lines.find((l) => l.accountId === accounts.get("CASH"))?.credit.toNumber()).toBe(94.5);
    expect(first.lines.find((l) => l.accountId === accounts.get("INVENTORY"))?.debit.toNumber()).toBe(40);
    const storeCredit = returns.find((j) => j.lines.some((l) => l.accountId === accounts.get("POS_VOUCHER_LIABILITY")));
    expect(storeCredit?.lines.find((l) => l.accountId === accounts.get("POS_VOUCHER_LIABILITY"))?.credit.toNumber()).toBe(100);
    const sold = await prisma.journalVoucher.findFirstOrThrow({ where: { sourceType: "POS_GIFT_CARD" }, include: { lines: true } });
    expect(sold.lines.find((l) => l.accountId === accounts.get("POS_VOUCHER_LIABILITY"))?.credit.toNumber()).toBe(500);
  });

  it("merges two tables' orders into one bill, kitchen tokens included", async () => {
    await prisma.posSetupRecord.createMany({
      data: ["T1", "T2", "T3"].map((name) => ({ businessUnitId: unit, kind: "TABLE", recordKey: name, data: { tableName: name, floorName: "Main", capacity: 4, status: "Available", isActive: true }, createdBy: "test", updatedBy: "test" })),
    });
    const [t1, t2] = (await floorStatus(adminActor, counter)).filter((t) => t.tableName !== "T3");
    const a = await createOrder(adminActor, { counterId: counter, tables: [{ id: t1.id, name: t1.tableName }], guestCount: 2, lines: [{ itemId: burger, qty: 1 }], sendToKitchen: true });
    const b = await createOrder(adminActor, { counterId: counter, tables: [{ id: t2.id, name: t2.tableName }], guestCount: 3, lines: [{ itemId: burger, qty: 2 }], sendToKitchen: true });
    const merged = await mergeOrders(adminActor, a.id, { sourceOrderId: b.id });
    expect(merged.lines.reduce((t, l) => t + l.qty, 0)).toBe(3);
    expect(merged.tableRef).toBe("T1, T2");
    expect(merged.guestCount).toBe(5);
    expect((await getOrder(adminActor, b.id)).status).toBe("MERGED");
    const tokens = (await listTickets(adminActor, { counterId: counter })).filter((t) => t.orderNumber === merged.number);
    expect(tokens.length).toBe(2);
    const floor = await floorStatus(adminActor, counter);
    expect(floor.filter((t) => t.orderId === a.id).map((t) => t.tableName)).toEqual(["T1", "T2"]);
    await expect(mergeOrders(adminActor, a.id, { sourceOrderId: b.id })).rejects.toThrow(/merged/);
  });

  it("books tables, refuses overlaps and shows the booking on the floor within the hour", async () => {
    const t3 = (await floorStatus(adminActor, counter)).find((t) => t.tableName === "T3")!;
    const soon = new Date(Date.now() + 30 * 60000).toISOString();
    const later = new Date(Date.now() + 5 * 3600_000).toISOString();
    const booking = await createReservation(adminActor, { counterId: counter, tableId: t3.id, guestName: "Karim", guests: 4, reservedFor: soon, durationMin: 90 });
    await expect(createReservation(adminActor, { counterId: counter, tableId: t3.id, guestName: "Late", reservedFor: new Date(Date.now() + 60 * 60000).toISOString() })).rejects.toThrow(/already booked for Karim/);
    await createReservation(adminActor, { counterId: counter, tableId: t3.id, guestName: "Evening", reservedFor: later });
    let floorT3 = (await floorStatus(adminActor, counter)).find((t) => t.id === t3.id)!;
    expect(floorT3.state).toBe("RESERVED");
    expect(floorT3.reservation?.guestName).toBe("Karim");
    await setReservationStatus(adminActor, booking.id, { status: "SEATED" });
    floorT3 = (await floorStatus(adminActor, counter)).find((t) => t.id === t3.id)!;
    expect(floorT3.state).toBe("FREE");
  });

  it("reports part returns, gift cards and kitchen times", async () => {
    const q = { from: dhakaDate(), to: dhakaDate(), businessUnitId: unit };
    const returns = await runPosReport(adminActor, { ...q, tab: "POS_SALES_REPORT", type: "EXCHANGE_RETURN" });
    expect(returns.rows.filter((r) => r.kind === "Part return").length).toBeGreaterThanOrEqual(4);
    const cards = await runPosReport(adminActor, { ...q, tab: "POS_SALES_REPORT", type: "GIFT_CARDS" });
    expect(cards.rows.find((r) => r.code === "GIFT-500")?.balance).toBe(500);

    const order = await prisma.posOrder.create({ data: { businessUnitId: unit, counterId: counter, number: "ORD-1", orderType: "DINE_IN", status: "OPEN", createdBy: "test", updatedBy: "test" } });
    const t0 = new Date(Date.now() - 40 * 60000);
    const ticket = await prisma.posKitchenTicket.create({
      data: { businessUnitId: unit, counterId: counter, orderId: order.id, number: "K-1", status: "READY", createdBy: "test", createdAt: t0, startedAt: new Date(t0.getTime() + 5 * 60000), readyAt: new Date(t0.getTime() + 30 * 60000) },
    });
    await prisma.posOrderLine.create({ data: { orderId: order.id, lineNo: 1, itemId: burger, qty: 2, rate: 200, ticketId: ticket.id } });
    const perf = await runPosReport(adminActor, { ...q, tab: "POS_SALES_REPORT", type: "KITCHEN_PERFORMANCE" });
    // The two tokens of the merge test are fresh and not timed yet.
    expect(perf.rows[0]).toMatchObject({ tokens: 3, avgWait: 5, avgCook: 25, avgReady: 30, late: 1 });
    const dishes = await runPosReport(adminActor, { ...q, tab: "POS_SALES_REPORT", type: "KITCHEN_DISH_TIMES" });
    expect(dishes.rows[0]).toMatchObject({ item: "Burger", qty: 5, tokens: 3, avgReady: 30, late: 1 });
  });
});
