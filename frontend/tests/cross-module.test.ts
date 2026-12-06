import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";

// Route database access to the per-file PGlite test database.
vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});

import { createItem } from "@/features/sales/masters/services/masters.service";
import { createDocument } from "@/features/inventory/server/inventory.service";
import { inventoryReport } from "@/features/inventory/server/overview.service";
import { postPendingDocuments } from "@/lib/accounting/posting.service";
import { purchaseStore } from "@/lib/purchase-store/store";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { startTestDb, stopTestDb } from "./helpers/test-db";

/**
 * Purchase → Inventory → Accounts in one flow: goods received from a supplier
 * enter stock and the ledger; a store issue takes them out again and is charged
 * to the expense account chosen as its "Issue For".
 */
describe("purchase, inventory and accounts stay connected", () => {
  let prisma: PrismaClient;
  let warehouseId: string;
  let flourId: string;
  let supplierId: string;
  const acc: Record<string, string> = {};

  const stock = async () => Number((await prisma.stockEntry.aggregate({ where: { warehouseId, itemId: flourId }, _sum: { qty: true } }))._sum.qty ?? 0);
  const ledger = async (accountId: string) => {
    const lines = await prisma.journalVoucherLine.findMany({ where: { accountId, voucher: { status: "POSTED" } } });
    return lines.reduce((t, l) => t + Number(l.debit) - Number(l.credit), 0);
  };

  beforeAll(async () => {
    prisma = await startTestDb();
    const companyId = (await prisma.company.create({ data: companyInput })).id;
    const businessUnitId = (await prisma.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
    const officeId = (await prisma.office.create({ data: { ...officeInput, businessUnitId } })).id;
    warehouseId = (await prisma.warehouse.create({ data: { officeId, name: "Material WH" } })).id;
    supplierId = (await prisma.supplier.create({ data: { businessUnitId, code: "SUP-X1", name: "Link Traders" } })).id;
    flourId = (await createItem(adminActor, { businessUnitId, name: "Wheat Flour", uom: "KG", salesRate: 60 })).id;

    const make = async (key: string, code: string, name: string, accountType: string, normalBalance: "DEBIT" | "CREDIT") => {
      acc[key] = (await prisma.account.create({ data: { code, name, accountType, accountSubtype: "Test", normalBalance } })).id;
    };
    await make("INVENTORY", "1300", "Inventory", "ASSET", "DEBIT");
    await make("PAYABLE", "2100", "Accounts Payable", "LIABILITY", "CREDIT");
    await make("STOCK_ADJUSTMENT", "5900", "Stock Adjustment", "EXPENSE", "DEBIT");
    await make("CANTEEN", "6200", "Canteen Expense", "EXPENSE", "DEBIT");
    await prisma.postingAccount.createMany({
      data: ["INVENTORY", "PAYABLE", "STOCK_ADJUSTMENT"].map((key) => ({ key, accountId: acc[key] })),
    });
  });

  afterAll(async () => {
    await stopTestDb();
  });

  it("a goods receipt adds stock, owes the supplier and posts Inventory against Payable", async () => {
    const grn = await purchaseStore.createGoodsReceipt(
      {
        purchaseOrderId: "DIRECT",
        receiptDate: "2026-11-02",
        supplierId,
        warehouseId,
        items: [{ itemId: flourId, itemCode: "", itemName: "Wheat Flour", uom: "KG", currentReceivedQuantity: 100, rejectedDamagedQuantity: 0, unitPrice: 50 }],
      },
      "Store Officer",
    );
    expect(await stock()).toBe(100);
    expect(Number((await prisma.supplier.findUniqueOrThrow({ where: { id: supplierId } })).balance)).toBe(5000);

    const run = await postPendingDocuments("test");
    expect(run.failed).toBe(0);
    expect(await prisma.journalVoucher.count({ where: { sourceType: "PURCHASE_RECEIPT", sourceId: grn.id } })).toBe(1);
    expect(await ledger(acc.INVENTORY)).toBe(5000);
    expect(await ledger(acc.PAYABLE)).toBe(-5000);

    // The inventory report values the received stock at the price paid.
    const row = (await inventoryReport(adminActor, { from: "2026-11-01", to: "2026-11-30" })).find((r) => r.itemId === flourId)!;
    expect(row).toMatchObject({ inQty: 100, closingQty: 100, rate: 50, value: 5000 });
  });

  it("a store issue takes stock out and is charged to its Issue For expense account", async () => {
    const issue = await createDocument(adminActor, "STORE_ISSUE", {
      docDate: "2026-11-05",
      warehouseId,
      subtype: "Employee",
      partyName: "Md. Usuf Ali",
      meta: { issueFor: "6200 - Canteen Expense", issueForId: acc.CANTEEN },
      lines: [{ itemId: flourId, qty: 30 }],
    });
    expect(await stock()).toBe(70);

    const run = await postPendingDocuments("test");
    expect(run.failed).toBe(0);
    const voucher = await prisma.journalVoucher.findFirstOrThrow({ where: { sourceType: "INVENTORY", sourceId: issue.id }, include: { lines: true } });
    expect(voucher.lines.find((l) => l.accountId === acc.CANTEEN)).toMatchObject({ debit: expect.anything() });
    expect(Number(voucher.lines.find((l) => l.accountId === acc.CANTEEN)!.debit)).toBe(1500);
    expect(Number(voucher.lines.find((l) => l.accountId === acc.INVENTORY)!.credit)).toBe(1500);
    // Not the general stock adjustment account.
    expect(voucher.lines.some((l) => l.accountId === acc.STOCK_ADJUSTMENT)).toBe(false);

    // The ledger's inventory equals the value of what is left in the store.
    expect(await ledger(acc.INVENTORY)).toBe(70 * 50);
  });

  it("an issue without a usable Issue For still posts, to stock adjustment", async () => {
    const issue = await createDocument(adminActor, "STORE_ISSUE", {
      docDate: "2026-11-06",
      warehouseId,
      subtype: "Employee",
      partyName: "Md. Usuf Ali",
      meta: { issueForId: "not-an-account" },
      lines: [{ itemId: flourId, qty: 10 }],
    });
    const run = await postPendingDocuments("test");
    expect(run.failed).toBe(0);
    const voucher = await prisma.journalVoucher.findFirstOrThrow({ where: { sourceType: "INVENTORY", sourceId: issue.id }, include: { lines: true } });
    expect(Number(voucher.lines.find((l) => l.accountId === acc.STOCK_ADJUSTMENT)!.debit)).toBe(500);
  });

  it("an asset purchase order takes its supplier from the Purchase supplier master", async () => {
    const { preparePurchaseOrder } = await import("@/features/assets/server/purchase-order");
    const unitIds = [(await prisma.supplier.findUniqueOrThrow({ where: { id: supplierId } })).businessUnitId];
    const line = { itemName: "Laptop", quantity: 1, unitPrice: 80000 };

    const order = await preparePurchaseOrder(prisma, unitIds, { supplierId, supplierName: "typed name", lines: [line] });
    expect(order.header).toMatchObject({ supplierId, supplierName: "Link Traders" });

    // A supplier of another business unit (or a made-up id) is refused.
    const otherCompany = (await prisma.company.create({ data: { ...companyInput, name: "Other Co" } })).id;
    const otherUnit = (await prisma.businessUnit.create({ data: { ...businessUnitInput, name: "Other BU", companyId: otherCompany } })).id;
    const foreign = (await prisma.supplier.create({ data: { businessUnitId: otherUnit, code: "SUP-O1", name: "Foreign Traders" } })).id;
    await expect(preparePurchaseOrder(prisma, unitIds, { supplierId: foreign, supplierName: "x", lines: [line] })).rejects.toThrow(/Supplier not found/);
  });

  it("every posted voucher balances and posting again adds nothing", async () => {
    const vouchers = await prisma.journalVoucher.findMany({ include: { lines: true } });
    for (const v of vouchers) {
      const dr = v.lines.reduce((t, l) => t + Number(l.debit), 0);
      const cr = v.lines.reduce((t, l) => t + Number(l.credit), 0);
      expect(Math.round(dr * 100)).toBe(Math.round(cr * 100));
    }
    const before = vouchers.length;
    await postPendingDocuments("test");
    expect(await prisma.journalVoucher.count()).toBe(before);
  });
});
