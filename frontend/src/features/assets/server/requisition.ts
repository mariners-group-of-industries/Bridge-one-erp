import type { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import { db } from "@/lib/prisma/client";

type Client = Prisma.TransactionClient | ReturnType<typeof db>;

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const r2 = (n: number) => Math.round(n * 100) / 100;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export const REQUISITION_WITH_LINES = { lines: { orderBy: { lineNo: "asc" } } } satisfies Prisma.AssetRequisitionInclude;
export type RequisitionRow = Prisma.AssetRequisitionGetPayload<{ include: typeof REQUISITION_WITH_LINES }>;

export function serializeRequisition(r: RequisitionRow) {
  return {
    ...r,
    estimatedBudget: Number(r.estimatedBudget),
    requiredDate: toIsoDate(r.requiredDate),
    approvedAt: r.approvedAt ? r.approvedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    lines: r.lines.map((l) => ({ ...l, estimatedBudget: Number(l.estimatedBudget) })),
  };
}

interface LineInput {
  categoryId: string | null;
  itemName: string;
  specification: string | null;
  quantity: number;
  estimatedBudget: number;
}

/** The requested lines; an old single-item body (itemName/quantity/…) is read as one line. */
function readLines(body: Record<string, unknown>): LineInput[] {
  const raw = Array.isArray(body.lines)
    ? (body.lines as Record<string, unknown>[])
    : [{ categoryId: body.categoryId, itemName: body.itemName, specification: body.specification, quantity: body.quantity, estimatedBudget: body.estimatedBudget }];
  const lines = raw
    .filter((l) => l && typeof l === "object" && text(l.itemName))
    .map((l, index) => {
      const quantity = Number(l.quantity ?? 1);
      const budget = Number(l.estimatedBudget ?? 0);
      if (!Number.isInteger(quantity) || quantity < 1) throw badRequest(`Line ${index + 1}: quantity must be a whole number of at least 1.`);
      if (!Number.isFinite(budget) || budget < 0) throw badRequest(`Line ${index + 1}: estimated budget cannot be negative.`);
      return { categoryId: text(l.categoryId), itemName: text(l.itemName)!.slice(0, 200), specification: text(l.specification), quantity, estimatedBudget: r2(budget) };
    });
  if (!lines.length) throw badRequest("Add at least one requested asset / item.");
  return lines;
}

/**
 * Validates a requisition body (create or edit) and builds what is stored: the header
 * (a summary of the lines) and the lines with their stock check.
 */
export async function prepareRequisition(prisma: Client, unitIds: string[], body: Record<string, unknown>, fallbackRequester?: string | null) {
  const requestedByName = String(body.requestedByName ?? fallbackRequester ?? "").trim();
  if (!requestedByName) throw badRequest("Requester name is required.");
  const lines = readLines(body);

  // The requisition belongs to its office's business unit (else the user's first unit).
  const officeId = text(body.officeId);
  const office = officeId ? await prisma.office.findUnique({ where: { id: officeId }, select: { businessUnitId: true, name: true } }) : null;
  if (officeId && (!office || !unitIds.includes(office.businessUnitId))) throw badRequest("Choose an office you have access to.");
  const businessUnitId = office?.businessUnitId ?? unitIds[0];
  if (!businessUnitId) throw badRequest("No business unit assigned.");

  const categoryIds = [...new Set(lines.map((l) => l.categoryId).filter((id): id is string => !!id))];
  const [categories, available] = await Promise.all([
    prisma.assetCategory.findMany({ where: { id: { in: categoryIds } }, select: { id: true, name: true } }),
    // Stock check: available, active assets per category in this unit.
    categoryIds.length
      ? prisma.asset.groupBy({
          by: ["categoryId"],
          where: { businessUnitId, categoryId: { in: categoryIds }, allocationStatus: "AVAILABLE", lifecycleStatus: "ACTIVE" },
          _count: { _all: true },
        })
      : Promise.resolve([]),
  ]);
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  if (categoryIds.some((id) => !categoryName.has(id))) throw badRequest("One of the chosen asset categories no longer exists.");
  // Lines of the same category draw on the same available stock, in line order.
  const left = new Map(available.map((a) => [a.categoryId, a._count._all]));
  const stocked = lines.map((l) => {
    if (!l.categoryId) return false;
    const have = left.get(l.categoryId) ?? 0;
    if (have < l.quantity) return false;
    left.set(l.categoryId, have - l.quantity);
    return true;
  });

  const first = lines[0];
  return {
    businessUnitId,
    officeName: office?.name ?? null,
    header: {
      officeId,
      department: text(body.department),
      requestedById: text(body.requestedById),
      requestedByName,
      // Header summary of the lines (lists, approval amount, older screens).
      categoryId: first.categoryId,
      categoryName: first.categoryId ? categoryName.get(first.categoryId) ?? null : null,
      itemName: (lines.length > 1 ? `${first.itemName} +${lines.length - 1} more` : first.itemName).slice(0, 200),
      specification: lines.length === 1 ? first.specification : null,
      quantity: lines.reduce((s, l) => s + l.quantity, 0),
      estimatedBudget: r2(lines.reduce((s, l) => s + l.estimatedBudget, 0)),
      priority: text(body.priority) ?? "NORMAL",
      purpose: text(body.purpose),
      requiredDate: text(body.requiredDate) ? new Date(String(body.requiredDate)) : null,
      stockAvailable: stocked.every(Boolean),
    },
    lines: lines.map((l, index) => ({
      lineNo: index + 1,
      categoryId: l.categoryId,
      categoryName: l.categoryId ? categoryName.get(l.categoryId) ?? null : null,
      itemName: l.itemName,
      specification: l.specification,
      quantity: l.quantity,
      estimatedBudget: l.estimatedBudget,
      stockAvailable: stocked[index],
    })),
  };
}

/**
 * Records assets given against a requisition (allocated, received on its PO or registered):
 * each unit goes to the first line of its category with something left, else the first
 * line with something left. The requisition is FULFILLED once every line is fully given.
 */
export async function recordRequisitionFulfilment(
  tx: Prisma.TransactionClient,
  requisitionId: string,
  units: { categoryId: string | null }[],
  actorName: string,
): Promise<{ fulfilled: boolean; given: number }> {
  const req = await tx.assetRequisition.findUnique({ where: { id: requisitionId }, include: REQUISITION_WITH_LINES });
  if (!req) return { fulfilled: false, given: 0 };
  const left = new Map(req.lines.map((l) => [l.id, l.quantity - l.fulfilledQty]));
  const add = new Map<string, number>();
  let given = 0;
  for (const unit of units) {
    const open = (l: (typeof req.lines)[number]) => (left.get(l.id) ?? 0) > 0;
    const line = req.lines.find((l) => open(l) && unit.categoryId && l.categoryId === unit.categoryId) ?? req.lines.find(open);
    if (!line) break;
    left.set(line.id, (left.get(line.id) ?? 0) - 1);
    add.set(line.id, (add.get(line.id) ?? 0) + 1);
    given++;
  }
  for (const [lineId, qty] of add) await tx.assetRequisitionLine.update({ where: { id: lineId }, data: { fulfilledQty: { increment: qty } } });
  // A requisition without lines (legacy) counts as fulfilled by its first delivery.
  const fulfilled = req.lines.length === 0 || [...left.values()].every((q) => q <= 0);
  if (fulfilled && req.status !== "FULFILLED") {
    await tx.assetRequisition.update({
      where: { id: req.id },
      data: { status: "FULFILLED", stockAvailable: true, approvedBy: req.approvedBy ?? actorName, approvedAt: req.approvedAt ?? new Date() },
    });
  }
  return { fulfilled, given };
}
