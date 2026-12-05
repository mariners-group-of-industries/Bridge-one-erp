/**
 * POS demo for "BridgeOne Demo": two counters at the Dhaka depot's factory
 * outlet and a day of walk-in sales (cash, card, mobile money), one voided.
 * Runs after the Sales demo, which stocks the depot. POS sales are always dated
 * today, as at a real till.
 */
import { createCounter, createSale, quoteSale, voidSale } from "@/features/pos/server/pos.service";
import { ALL_PERMISSIONS, type Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import type { DemoMaster } from "./master";

const actor: Actor = { id: "demo-pos", name: "Demo Cashier", role: "ADMINISTRATOR", isMaster: true, permissions: new Set(ALL_PERMISSIONS), companyScope: "ALL" };
const CUSTOMERS = [["Walk-in", null], ["Sabina Yasmin", "01811000101"], ["Walk-in", null], ["Rafiq Hasan", "01911000202"], ["Walk-in", null], ["Nasrin Akter", "01711000303"], ["Walk-in", null], ["Imtiaz Karim", "01611000404"]] as const;
const METHODS = ["CASH", "CASH", "CARD", "MFS", "CASH", "CARD", "CASH", "MFS"] as const;

export async function seedDemoPos(master: DemoMaster, log: (line: string) => void) {
  const warehouseId = master.warehouses["Dhaka Depot"];
  const counters = [
    await createCounter(actor, { name: "Factory Outlet - Counter 1", warehouseId, floorName: "Ground floor", userName: "Demo Cashier", receiptMessage: "Thank you for shopping with BridgeOne Foods!" }),
    await createCounter(actor, { name: "Factory Outlet - Counter 2", warehouseId, floorName: "Ground floor", userName: "Demo Cashier", receiptMessage: "Thank you for shopping with BridgeOne Foods!" }),
  ];
  const stocked = await db().stockEntry.groupBy({ by: ["itemId"], where: { warehouseId }, _sum: { qty: true } });
  const items = await db().item.findMany({ where: { id: { in: stocked.filter((s) => Number(s._sum.qty ?? 0) > 50).map((s) => s.itemId) } }, select: { id: true, salesRate: true }, orderBy: { code: "asc" } });
  if (items.length === 0) throw new Error("POS demo: the Dhaka Depot has no stock (run after the Sales demo).");

  const sales = [];
  for (const [i, [name, mobile]] of CUSTOMERS.entries()) {
    const lines = [0, 1, 2].slice(0, 1 + (i % 3)).map((k) => {
      const it = items[(i + k) % items.length];
      return { itemId: it.id, qty: 1 + ((i + k) % 4), rate: Number(it.salesRate), discount: 0 };
    });
    const cart = { counterId: counters[i % 2].id, customerName: name, customerMobile: mobile ?? undefined, discount: 0, vatPercent: 0, lines };
    const quote = await quoteSale(actor, cart);
    const due = quote.amountDue;
    const paid = METHODS[i] === "CASH" ? Math.ceil(due / 50) * 50 : due;
    sales.push(await createSale(actor, { ...cart, paymentMethod: METHODS[i], paidAmount: paid }));
  }
  await voidSale(actor, sales[sales.length - 1].id, { reason: "Customer changed mind before leaving the counter" });
  log(`POS: ${counters.length} counters, ${sales.length} sales today (1 voided).`);
}
