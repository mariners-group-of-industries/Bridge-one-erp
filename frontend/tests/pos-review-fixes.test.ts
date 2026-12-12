import { hash as argon2Hash } from "argon2";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";

// Route database access to the per-file PGlite test database.
vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});

import { createItem } from "@/features/sales/masters/services/masters.service";
import { checkApiAccess } from "@/lib/permissions/api-rules";
import { grantsFromList } from "@/lib/permissions/registry";
import { hashManagerPin, managerPinMatches, resetPinAttempts } from "@/features/pos/server/manager-pin";
import { getPosRuntimeConfig } from "@/features/pos/server/pos-config.service";
import { closeSession, currentSession, openSession } from "@/features/pos/server/pos-orders.service";
import { listSetupRecords, replaceSetupRecords } from "@/features/pos/server/pos-setup.service";
import { createSale, needsDiscountApproval, voidSale } from "@/features/pos/server/pos.service";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { startTestDb, stopTestDb } from "./helpers/test-db";

/** Fixes from the POS review: hidden manager PIN, line discounts need the PIN, closed-shift void refunds. */
describe("POS review fixes", () => {
  let prisma: PrismaClient;
  let businessUnitId: string;
  let counterId: string;
  let teaId: string;

  beforeAll(async () => {
    prisma = await startTestDb();
    const companyId = (await prisma.company.create({ data: companyInput })).id;
    businessUnitId = (await prisma.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
    const officeId = (await prisma.office.create({ data: { ...officeInput, businessUnitId } })).id;
    const warehouseId = (await prisma.warehouse.create({ data: { officeId, name: "Kitchen Store" } })).id;
    teaId = (await createItem(adminActor, { businessUnitId, name: "Milk Tea", uom: "Cup", salesRate: 100 })).id;
    await prisma.item.update({ where: { id: teaId }, data: { itemType: "Service" } });
    counterId = (await prisma.posCounter.create({ data: { businessUnitId, warehouseId, code: "C1", name: "Front Counter" } })).id;
  });

  afterAll(async () => {
    await stopTestDb();
  });

  beforeEach(() => resetPinAttempts());

  const sell = (extra: Record<string, unknown> = {}, lines = [{ itemId: teaId, qty: 1, rate: 100, discount: 0 }]) =>
    createSale(adminActor, { counterId, paymentMethod: "CASH", paidAmount: 10_000, lines, ...extra });

  it("lets a cashier read the till's setup lists but nothing else of POS Setup", () => {
    const cashier = grantsFromList(["pos.terminal.view", "pos.terminal.create"]);
    expect(checkApiAccess(cashier, "GET", "/api/pos/setup").allowed).toBe(true);
    for (const path of ["/api/pos/setup/records/POS_CONFIG", "/api/pos/setup/records/REDEEM_OTP", "/api/pos/setup/activation-keys", "/api/pos/setup/counters"]) {
      expect(checkApiAccess(cashier, "GET", path).allowed, path).toBe(false);
    }
    const manager = grantsFromList(["pos.setup.view", "pos.setup.edit"]);
    expect(checkApiAccess(manager, "GET", "/api/pos/setup").allowed).toBe(true);
    expect(checkApiAccess(manager, "PUT", "/api/pos/setup/records/POS_CONFIG").allowed).toBe(true);
  });

  it("hashes the manager PIN and still accepts PINs stored by older versions", async () => {
    const stored = hashManagerPin("4321");
    expect(stored).toMatch(/^scrypt\$/);
    expect(stored).not.toContain("4321");
    expect(await managerPinMatches("4321", { hash: stored, legacy: "" })).toBe(true);
    expect(await managerPinMatches("1234", { hash: stored, legacy: "" })).toBe(false);
    // Old setups kept the PIN in managerPin, plain or argon2-hashed: both still work.
    expect(await managerPinMatches("9999", { hash: "", legacy: "9999" })).toBe(true);
    const argon = await argon2Hash("5555");
    expect(await managerPinMatches("5555", { hash: "", legacy: argon })).toBe(true);
    expect(await managerPinMatches("5556", { hash: "", legacy: argon })).toBe(false);
  });

  it("never sends the PIN to the setup screen, keeps it when the form leaves it blank, and turns it off on request", async () => {
    await replaceSetupRecords(adminActor, "POS_CONFIG", { items: [{ id: "DEFAULT", managerPin: "4321", mushakEnabled: true }] }, businessUnitId);
    const stored = await prisma.posSetupRecord.findFirstOrThrow({ where: { businessUnitId, kind: "POS_CONFIG" } });
    expect(JSON.stringify(stored.data)).not.toContain("4321");

    const [shown] = await listSetupRecords(adminActor, "POS_CONFIG", businessUnitId);
    expect(shown).toMatchObject({ id: "DEFAULT", hasManagerPin: true, mushakEnabled: true });
    expect(shown).not.toHaveProperty("managerPin");
    expect(shown).not.toHaveProperty("managerPinHash");

    // Saving other settings without typing a PIN keeps the PIN.
    await replaceSetupRecords(adminActor, "POS_CONFIG", { items: [{ ...shown, mushakEnabled: false }] }, businessUnitId);
    expect((await getPosRuntimeConfig(businessUnitId)).hasManagerPin).toBe(true);

    await replaceSetupRecords(adminActor, "POS_CONFIG", { items: [{ id: "DEFAULT", clearManagerPin: true }] }, businessUnitId);
    expect((await getPosRuntimeConfig(businessUnitId)).hasManagerPin).toBe(false);
  });

  it("counts line discounts toward the 15% that needs the manager PIN", async () => {
    expect(needsDiscountApproval({ subtotal: 100, manualDiscount: 0, lines: [{ discount: 0, productDiscount: 0 }] })).toBe(false);
    // A 100% line discount with no bill discount: the old check (bill discount only) let it through.
    expect(needsDiscountApproval({ subtotal: 0, manualDiscount: 0, lines: [{ discount: 100, productDiscount: 0 }] })).toBe(true);
    // Offers from POS setup are not the cashier's discount.
    expect(needsDiscountApproval({ subtotal: 50, manualDiscount: 0, lines: [{ discount: 50, productDiscount: 50 }] })).toBe(false);

    await replaceSetupRecords(adminActor, "POS_CONFIG", { items: [{ id: "DEFAULT", managerPin: "4321" }] }, businessUnitId);
    const free = [{ itemId: teaId, qty: 1, rate: 100, discount: 100 }];
    await expect(sell({}, free)).rejects.toThrow(/Manager PIN required/);
    const sale = await sell({ managerPin: "4321" }, free);
    expect(sale.total).toBe(0);
    await replaceSetupRecords(adminActor, "POS_CONFIG", { items: [{ id: "DEFAULT", clearManagerPin: true }] }, businessUnitId);
  });

  it("locks the PIN for a while after five wrong tries", async () => {
    await replaceSetupRecords(adminActor, "POS_CONFIG", { items: [{ id: "DEFAULT", managerPin: "4321" }] }, businessUnitId);
    const sale = await sell();
    for (let i = 0; i < 5; i++) {
      await expect(voidSale(adminActor, sale.id, { reason: "test", managerPin: "0000" })).rejects.toThrow(/Manager PIN required/);
    }
    // Even the right PIN is refused during the lockout.
    await expect(voidSale(adminActor, sale.id, { reason: "test", managerPin: "4321" })).rejects.toThrow(/Too many wrong Manager PINs/);
    resetPinAttempts();
    await expect(voidSale(adminActor, sale.id, { reason: "test", managerPin: "4321" })).resolves.toMatchObject({ status: "VOIDED" });
    await replaceSetupRecords(adminActor, "POS_CONFIG", { items: [{ id: "DEFAULT", clearManagerPin: true }] }, businessUnitId);
  });

  it("takes the cash refund of a closed shift's sale out of the shift open now", async () => {
    await openSession(adminActor, { counterId, openingCash: 500 });
    const sale = await sell({ paidAmount: 100 });
    await closeSession(adminActor, { counterId, closingCash: 600 });

    // No shift open: the refund would reach no drawer, so the void waits for one.
    await expect(voidSale(adminActor, sale.id, { reason: "wrong item" })).rejects.toThrow(/Open a shift/);

    await openSession(adminActor, { counterId, openingCash: 300 });
    await voidSale(adminActor, sale.id, { reason: "wrong item" });
    const now = await currentSession(adminActor, counterId);
    expect(now?.totals.cashOut).toBe(100);
    expect(now?.totals.cashMovements?.[0]).toMatchObject({ type: "CASH_OUT", amount: 100, reason: `Refund for void ${sale.number}` });
    await closeSession(adminActor, { counterId, closingCash: 200 });
  });
});
