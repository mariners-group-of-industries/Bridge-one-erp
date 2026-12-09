import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";

// Route database access to the per-file PGlite test database.
vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});

import { createItem } from "@/features/sales/masters/services/masters.service";
import { createOrder } from "@/features/pos/server/pos-orders.service";
import {
  acceptGuestOrder,
  declineGuestOrder,
  guestMenu,
  guestOrderStatus,
  listGuestOrders,
  placeGuestOrder,
  qrLinks,
  readTableToken,
  tableToken,
} from "@/features/pos/server/pos-qr.service";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { startTestDb, stopTestDb } from "./helpers/test-db";

/** QR menu: guests order from the table; nothing reaches the kitchen until staff accept it. */
describe("POS QR menu", () => {
  let prisma: PrismaClient;
  let businessUnitId: string;
  let counterId: string;
  let teaId: string;
  let cakeId: string;
  let t1: string;
  let t2: string;

  beforeAll(async () => {
    process.env.POS_QR_SECRET = "test-qr-secret";
    prisma = await startTestDb();
    const companyId = (await prisma.company.create({ data: companyInput })).id;
    businessUnitId = (await prisma.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
    const officeId = (await prisma.office.create({ data: { ...officeInput, businessUnitId } })).id;
    const warehouseId = (await prisma.warehouse.create({ data: { officeId, name: "Kitchen Store" } })).id;
    teaId = (await createItem(adminActor, { businessUnitId, name: "Milk Tea", uom: "Cup", salesRate: 50, itemType: "Service" })).id;
    cakeId = (await createItem(adminActor, { businessUnitId, name: "Cake", uom: "Pcs", salesRate: 120, itemType: "Service" })).id;
    await createItem(adminActor, { businessUnitId, name: "Staff Meal", uom: "Pcs", salesRate: 0 });
    counterId = (await prisma.posCounter.create({ data: { businessUnitId, warehouseId, code: "C1", name: "Front Counter" } })).id;
    for (const [i, name] of ["T-1", "T-2"].entries()) {
      await prisma.posSetupRecord.create({
        data: { businessUnitId, kind: "TABLE", recordKey: `tbl${i + 1}`, sortOrder: i, data: { tableName: name, floorName: "Ground", capacity: 4, isActive: true }, createdBy: "t", updatedBy: "t" },
      });
    }
    const links = await qrLinks(adminActor, { counterId });
    t1 = links.tables.find((t) => t.tableName === "T-1")!.token;
    t2 = links.tables.find((t) => t.tableName === "T-2")!.token;
  });

  afterAll(async () => {
    await stopTestDb();
  });

  it("signs a short token per table and refuses a tampered one", async () => {
    expect(t1.length).toBeLessThan(60);
    expect(readTableToken(t1)).toEqual({ counterId, tableKey: "tbl1" });
    const forged = tableToken(counterId, "tbl1").replace(/.$/, (c) => (c === "A" ? "B" : "A"));
    expect(() => readTableToken(forged)).toThrow(/not valid/);
    expect(() => readTableToken("abc")).toThrow(/not valid/);
  });

  it("shows the menu but takes no order while the counter is closed", async () => {
    const menu = await guestMenu(t1);
    expect(menu).toMatchObject({ counterName: "Front Counter", tableName: "T-1", ordering: false });
    // Items without a price are not offered to guests.
    expect(menu.items.map((i) => i.name)).toEqual(["Cake", "Milk Tea"]);
    await expect(placeGuestOrder(t1, { lines: [{ itemId: teaId, qty: 1 }] })).rejects.toThrow(/not taking orders/);
  });

  it("keeps a guest order waiting, then starts the table's order and sends it to the kitchen on accept", async () => {
    await prisma.posSession.create({ data: { businessUnitId, counterId, number: "SES-1", status: "OPEN", openingCash: 0, openedBy: "Cashier" } });
    expect((await guestMenu(t1)).ordering).toBe(true);

    const sent = await placeGuestOrder(t1, { lines: [{ itemId: teaId, qty: 2, note: "less sugar" }], customerName: "Rafi" });
    expect(sent).toMatchObject({ state: "WAITING", total: 100, kitchen: null });
    expect(await prisma.posKitchenTicket.count()).toBe(0);
    // Prices come from the item master, never from the guest.
    await expect(placeGuestOrder(t1, { lines: [{ itemId: teaId, qty: 50 }] })).rejects.toThrow();

    const waiting = await listGuestOrders(adminActor, counterId);
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ status: "PENDING", tableRef: "T-1", customerName: "Rafi", total: 100 });

    const { order, merged } = await acceptGuestOrder(adminActor, sent.id);
    expect(merged).toBe(false);
    expect(order).toMatchObject({ status: "OPEN", tableRef: "T-1", pendingCount: 0 });
    const ticket = await prisma.posKitchenTicket.findFirstOrThrow({ where: { orderId: order.id } });
    // Accepted from a phone or the ERP: a till prints the token.
    expect(ticket.printedAt).toBeNull();
    expect(await guestOrderStatus(t1, sent.id)).toMatchObject({ state: "ACCEPTED", kitchen: "QUEUED" });
    await expect(acceptGuestOrder(adminActor, sent.id)).rejects.toThrow(/already accepted/);
  });

  it("adds a second guest order to the table's running order (one bill per table)", async () => {
    const running = (await listGuestOrders(adminActor, counterId)).length;
    expect(running).toBe(0);
    const tableOrder = await prisma.posOrder.findFirstOrThrow({ where: { counterId, status: "OPEN" } });

    const more = await placeGuestOrder(t1, { lines: [{ itemId: cakeId, qty: 1 }], note: "birthday" });
    const { order, merged } = await acceptGuestOrder(adminActor, more.id);
    expect(merged).toBe(true);
    expect(order.id).toBe(tableOrder.id);
    expect(order.lines.map((l) => l.itemName)).toEqual(["Milk Tea", "Cake"]);
    expect(order.total).toBe(220);
    expect(order.note).toMatch(/Guest: birthday/);
    expect(await prisma.posKitchenTicket.count({ where: { orderId: tableOrder.id } })).toBe(2);

    const status = await guestOrderStatus(t1, more.id);
    expect(status).toMatchObject({ state: "ACCEPTED", kitchen: "QUEUED", total: 120 });
    expect(status.lines).toEqual([{ name: "Cake", qty: 1, rate: 120, note: null }]);
  });

  it("lets staff decline with a reason the guest sees, and keeps other tables out", async () => {
    const sent = await placeGuestOrder(t2, { lines: [{ itemId: cakeId, qty: 3 }] });
    await expect(declineGuestOrder(adminActor, sent.id, { reason: "" })).rejects.toThrow();
    const declined = await declineGuestOrder(adminActor, sent.id, { reason: "Cake is finished for today" });
    expect(declined.status).toBe("REJECTED");
    expect(await guestOrderStatus(t2, sent.id)).toMatchObject({ state: "DECLINED", declineReason: "Cake is finished for today" });
    // Table 1's phone cannot read table 2's order.
    await expect(guestOrderStatus(t1, sent.id)).rejects.toThrow(/not found/i);
    expect(await prisma.posKitchenTicket.count({ where: { order: { tableRef: "T-2" } } })).toBe(0);
  });

  it("limits how many orders one table can leave waiting", async () => {
    for (let i = 0; i < 3; i++) await placeGuestOrder(t2, { lines: [{ itemId: teaId, qty: 1 }] });
    await expect(placeGuestOrder(t2, { lines: [{ itemId: teaId, qty: 1 }] })).rejects.toThrow(/still waiting/);
  });

  it("joins a guest order to an order the till opened at the table", async () => {
    // A till order on table 2 does not block guests; their order still waits for staff.
    const till = await createOrder(adminActor, { counterId, orderType: "DINE_IN", tables: [{ id: "tbl2", name: "T-2" }], lines: [{ itemId: teaId, qty: 1 }] });
    const pending = await listGuestOrders(adminActor, counterId);
    const { order, merged } = await acceptGuestOrder(adminActor, pending[0].id);
    expect(merged).toBe(true);
    expect(order.id).toBe(till.id);
  });
});
