import type { Prisma } from "@/generated/prisma/client";
import { notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { scopedBusinessUnitIds } from "../../lib/scope";
import type { ItemDetails } from "../schemas/report.schema";

/**
 * Items for the Sales Analytics item filter and the Item Details dialog, across
 * every business unit the user may see (the report's Office can be "All").
 */

const num = (value: Prisma.Decimal | null) => (value === null ? null : value.toNumber());

/** Active items of the user's units, by name (the "Select Item" box). */
export async function reportItems(actor: Actor) {
  const unitIds = await scopedBusinessUnitIds(actor);
  return db().item.findMany({
    where: { businessUnitId: { in: unitIds }, isActive: true },
    select: { id: true, code: true, name: true },
    orderBy: [{ name: "asc" }, { code: "asc" }],
    take: 10_000,
  });
}

/** One item's profile for the Item Details dialog. */
export async function reportItemDetails(actor: Actor, id: string): Promise<ItemDetails> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const item = await db().item.findFirst({
    where: { id, businessUnitId: { in: unitIds } },
    include: { category: { select: { name: true, parentId: true } }, division: { select: { name: true } }, businessUnit: { select: { name: true } } },
  });
  if (!item) throw notFound("Item not found.");

  // Category = the parent of the item's category, Sub Category = the item's own (when it has a parent).
  let category: string | null = item.category?.name ?? null;
  let subCategory: string | null = null;
  if (item.category?.parentId) {
    const parent = await db().itemCategory.findUnique({ where: { id: item.category.parentId }, select: { name: true } });
    category = parent?.name ?? null;
    subCategory = item.category.name;
  }

  return {
    id: item.id,
    code: item.code,
    name: item.name,
    printedCode: item.printedCode,
    printedName: item.printedName,
    barcode: item.barcode,
    uom: item.uom,
    altUom: item.altUom,
    altUomFactor: num(item.altUomFactor),
    itemType: item.itemType,
    category,
    subCategory,
    brand: item.brand,
    division: item.division?.name ?? null,
    sellingPrice: item.salesRate.toNumber(),
    retailPrice: num(item.mrp),
    dealerPrice: num(item.dealerPrice),
    tradingPrice: num(item.tradingPrice),
    purchasePrice: num(item.purchasePrice),
    vatPercent: item.vatPercent.toNumber(),
    sdPercent: item.sdPercent.toNumber(),
    aitPercent: item.aitPercent.toNumber(),
    netWeight: num(item.netWeight),
    netWeightUnit: item.netWeightUnit,
    restrictedAge: item.restrictedAge,
    tracking: item.tracking,
    saleable: item.canBeSold,
    purchased: item.canBePurchased,
    producible: item.canBeProduced,
    rent: item.canBeRented,
    allowEbt: item.allowEbt,
    isDefault: item.isDefault,
    isActive: item.isActive,
    businessUnit: item.businessUnit.name,
    updatedAt: item.updatedAt.toISOString(),
  };
}
