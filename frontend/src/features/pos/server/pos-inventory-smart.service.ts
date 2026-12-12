import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { badRequest } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { toDbDate } from "@/features/sales/lib/dates";
import { lockWarehouse } from "@/features/sales/deliveries/services/stock.service";
import { dhakaDayEnd, dhakaDayStart, dhakaToday } from "../lib/dhaka-date";
import { requireCounter } from "./pos.service";
import { recipesForUnit } from "./pos-config.service";
import { resolveSetupUnit, setupRecordsForUnit } from "./pos-setup.service";

const num = (v: unknown) => Number(v ?? 0);
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const actorName = (actor: Actor) => (actor.name ?? actor.id).slice(0, 150);

export const wastageSchema = z.object({
  counterId: z.guid("Select a counter."),
  itemId: z.guid("Select an item."),
  qty: z.number().finite().positive("Quantity must be greater than 0.").max(100_000),
  reason: z.enum(["SPOILED", "EXPIRED", "BURNT", "DROPPED", "PREP_LOSS", "OTHER"]).default("SPOILED"),
  note: z.string().trim().max(300).optional(),
});

export interface PosWastageDto {
  id: string;
  date: string;
  counterId: string;
  counterName: string;
  warehouseId: string;
  itemId: string;
  itemName: string;
  uom: string;
  qty: number;
  unitCost: number;
  totalCost: number;
  reason: string;
  note: string | null;
  createdBy: string;
  createdAt: string;
}

/** Records daily kitchen/counter wastage, deducts warehouse stock, and stores an auditable POS_WASTAGE entry. */
export async function recordPosWastage(actor: Actor, raw: unknown): Promise<PosWastageDto> {
  const input = wastageSchema.parse(raw);
  const counter = await requireCounter(actor, input.counterId);
  const item = await db().item.findFirst({
    where: { id: input.itemId, businessUnitId: counter.businessUnitId, isActive: true },
    select: { id: true, name: true, uom: true, purchasePrice: true, itemType: true },
  });
  if (!item) throw badRequest("Selected item does not belong to this business unit.");

  const qty = r3(input.qty);
  const unitCost = r2(num(item.purchasePrice));
  const totalCost = r2(qty * unitCost);
  const id = randomUUID();
  const date = dhakaToday();
  const createdAt = new Date().toISOString();
  const by = actorName(actor);

  const entry: PosWastageDto = {
    id,
    date,
    counterId: counter.id,
    counterName: counter.name,
    warehouseId: counter.warehouseId,
    itemId: item.id,
    itemName: item.name,
    uom: item.uom,
    qty,
    unitCost,
    totalCost,
    reason: input.reason,
    note: input.note?.trim() || null,
    createdBy: by,
    createdAt,
  };

  await db().$transaction(async (tx) => {
    const isService = (item.itemType ?? "").trim().toLowerCase() === "service";
    if (!isService) {
      await lockWarehouse(tx, counter.warehouseId);
      await tx.stockEntry.create({
        data: {
          businessUnitId: counter.businessUnitId,
          warehouseId: counter.warehouseId,
          itemId: item.id,
          qty: -qty,
          postingDate: toDbDate(date),
          source: "ADJUSTMENT",
          sourceId: id,
          remarks: `POS Wastage (${input.reason})${entry.note ? `: ${entry.note}` : ""}`,
          createdBy: by,
        },
      });
    }
    await tx.posSetupRecord.create({
      data: {
        businessUnitId: counter.businessUnitId,
        kind: "POS_WASTAGE",
        recordKey: id,
        sortOrder: 0,
        data: entry as unknown as Prisma.InputJsonObject,
        createdBy: by,
        updatedBy: by,
      },
    });
  });

  return entry;
}

export async function listPosWastage(actor: Actor, businessUnitId?: string | null): Promise<PosWastageDto[]> {
  const unitId = await resolveSetupUnit(actor, businessUnitId);
  const rows = await setupRecordsForUnit(db(), unitId, "POS_WASTAGE");
  return rows
    .map((r) => r as unknown as PosWastageDto)
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
}

export interface RecipeVarianceRow {
  ingredientId: string;
  ingredientName: string;
  uom: string;
  theoreticalQty: number;
  wastedQty: number;
  varianceQty: number;
  estimatedCost: number;
}

/** Compares theoretical ingredient consumption (POS sales × recipe BOM) against recorded wastage. */
export async function getRecipeVariance(actor: Actor, businessUnitId: string | null, from: string, to: string): Promise<RecipeVarianceRow[]> {
  const unitId = await resolveSetupUnit(actor, businessUnitId);
  const [recipes, soldLines, wastageRows] = await Promise.all([
    recipesForUnit(db(), unitId),
    db().posSaleLine.findMany({
      where: {
        sale: {
          businessUnitId: unitId,
          status: "COMPLETED",
          soldAt: { gte: dhakaDayStart(from), lt: dhakaDayEnd(to) },
        },
      },
      select: { itemId: true, qty: true },
    }),
    setupRecordsForUnit(db(), unitId, "POS_WASTAGE"),
  ]);

  const byIng = new Map<string, RecipeVarianceRow>();
  for (const s of soldLines) {
    const recipe = recipes.get(s.itemId);
    if (!recipe) continue;
    const dishQty = num(s.qty);
    for (const ing of recipe) {
      const addQty = r3(ing.qty * dishQty);
      const cur = byIng.get(ing.itemId) ?? {
        ingredientId: ing.itemId,
        ingredientName: ing.itemName ?? "Ingredient",
        uom: ing.uom ?? "pcs",
        theoreticalQty: 0,
        wastedQty: 0,
        varianceQty: 0,
        estimatedCost: 0,
      };
      cur.theoreticalQty = r3(cur.theoreticalQty + addQty);
      cur.estimatedCost = r2(cur.estimatedCost + addQty * (ing.unitCost ?? 0));
      byIng.set(ing.itemId, cur);
    }
  }

  for (const w of wastageRows) {
    const d = String(w.date ?? "");
    if (d < from || d > to) continue;
    const itemId = String(w.itemId ?? "");
    if (!itemId) continue;
    const cur = byIng.get(itemId) ?? {
      ingredientId: itemId,
      ingredientName: String(w.itemName ?? "Item"),
      uom: String(w.uom ?? "pcs"),
      theoreticalQty: 0,
      wastedQty: 0,
      varianceQty: 0,
      estimatedCost: 0,
    };
    const wQty = r3(num(w.qty));
    cur.wastedQty = r3(cur.wastedQty + wQty);
    cur.estimatedCost = r2(cur.estimatedCost + num(w.totalCost));
    byIng.set(itemId, cur);
  }

  return [...byIng.values()]
    .map((r) => ({ ...r, varianceQty: r3(r.wastedQty) }))
    .sort((a, b) => b.estimatedCost - a.estimatedCost);
}

export interface ReorderSuggestionRow {
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  onHand: number;
  dailyRunRate: number;
  daysLeft: number | null;
  suggestedReorderQty: number;
}

/** Suggests restock quantities for non-service items whose stock covers < 5 days or sits below 10 units. */
export async function getReorderSuggestions(actor: Actor, businessUnitId?: string | null): Promise<ReorderSuggestionRow[]> {
  const unitId = await resolveSetupUnit(actor, businessUnitId);
  const since = new Date(Date.now() - 14 * 86_400_000);
  const [items, stock, recentSales] = await Promise.all([
    db().item.findMany({
      where: { businessUnitId: unitId, isActive: true },
      select: { id: true, code: true, name: true, uom: true, itemType: true },
    }),
    db().stockEntry.groupBy({ by: ["itemId"], where: { businessUnitId: unitId }, _sum: { qty: true } }),
    db().posSaleLine.groupBy({
      by: ["itemId"],
      where: { sale: { businessUnitId: unitId, status: "COMPLETED", soldAt: { gte: since } } },
      _sum: { qty: true },
    }),
  ]);

  const onHandMap = new Map(stock.map((s) => [s.itemId, r3(num(s._sum.qty))]));
  const sold14Map = new Map(recentSales.map((s) => [s.itemId, r3(num(s._sum.qty))]));

  const rows: ReorderSuggestionRow[] = [];
  for (const it of items) {
    if ((it.itemType ?? "").trim().toLowerCase() === "service") continue;
    const onHand = onHandMap.get(it.id) ?? 0;
    const dailyRunRate = r2((sold14Map.get(it.id) ?? 0) / 14);
    const daysLeft = dailyRunRate > 0 ? r2(Math.max(0, onHand) / dailyRunRate) : null;
    if (onHand <= 10 || (daysLeft !== null && daysLeft < 5)) {
      const target14 = Math.max(20, Math.ceil(dailyRunRate * 14));
      const suggestedReorderQty = Math.max(0, r2(target14 - Math.max(0, onHand)));
      if (suggestedReorderQty > 0) {
        rows.push({
          itemId: it.id,
          itemCode: it.code,
          itemName: it.name,
          uom: it.uom,
          onHand,
          dailyRunRate,
          daysLeft,
          suggestedReorderQty,
        });
      }
    }
  }
  return rows.sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999) || a.onHand - b.onHand);
}
