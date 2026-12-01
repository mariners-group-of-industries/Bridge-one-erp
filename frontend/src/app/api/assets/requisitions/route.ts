import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import type { Prisma } from "@/generated/prisma/client";
import { badRequest, notFound } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";
import { currentStages, decideWithPipeline } from "@/lib/approval/engine";
import { db } from "@/lib/prisma/client";

const toIsoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const r2 = (n: number) => Math.round(n * 100) / 100;

const WITH_LINES = { lines: { orderBy: { lineNo: "asc" } } } satisfies Prisma.AssetRequisitionInclude;
type RequisitionRow = Prisma.AssetRequisitionGetPayload<{ include: typeof WITH_LINES }>;

function serialize(r: RequisitionRow) {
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

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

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
      return {
        categoryId: text(l.categoryId),
        itemName: text(l.itemName)!.slice(0, 200),
        specification: text(l.specification),
        quantity,
        estimatedBudget: r2(budget),
      };
    });
  if (!lines.length) throw badRequest("Add at least one requested asset / item.");
  return lines;
}

export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const status = new URL(request.url).searchParams.get("status") || undefined;

  const list = await prisma.assetRequisition.findMany({
    where: {
      businessUnitId: { in: unitIds },
      ...(status ? { status } : {}),
    },
    include: WITH_LINES,
    orderBy: { createdAt: "desc" },
  });

  const pendingDocs = list
    .filter((r) => r.status === "PENDING")
    .map((r) => ({ documentId: r.id, businessUnitId: r.businessUnitId, amount: Number(r.estimatedBudget) }));
  const stageMap = pendingDocs.length ? await currentStages("Asset Requisition", pendingDocs) : new Map();

  return ok(list.map((r) => ({ ...serialize(r), currentStage: r.status === "PENDING" ? stageMap.get(r.id) ?? null : null })));
});

export const POST = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  if (!unitIds.length) throw badRequest("No business unit assigned.");
  const body = (await request.json()) as Record<string, unknown>;

  const requestedByName = String(body.requestedByName ?? actor.name ?? "").trim();
  if (!requestedByName) throw badRequest("Requester name is required.");
  const lines = readLines(body);

  const prisma = db();
  // The requisition belongs to its office's business unit (else the user's first unit).
  const officeId = text(body.officeId);
  const office = officeId ? await prisma.office.findUnique({ where: { id: officeId }, select: { businessUnitId: true } }) : null;
  if (officeId && (!office || !unitIds.includes(office.businessUnitId))) throw badRequest("Choose an office you have access to.");
  const businessUnitId = office?.businessUnitId ?? unitIds[0];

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
  const unknown = categoryIds.find((id) => !categoryName.has(id));
  if (unknown) throw badRequest("One of the chosen asset categories no longer exists.");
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
  const totalQty = lines.reduce((s, l) => s + l.quantity, 0);
  const totalBudget = r2(lines.reduce((s, l) => s + l.estimatedBudget, 0));
  const year = new Date().getFullYear();
  const prefix = `ARQ-${year}-`;

  const created = await prisma.$transaction(async (tx) => {
    // Next number after the highest of the year (a count would repeat numbers after deletes).
    const last = await tx.assetRequisition.findFirst({ where: { requisitionNo: { startsWith: prefix } }, orderBy: { requisitionNo: "desc" }, select: { requisitionNo: true } });
    const next = (Number(last?.requisitionNo.slice(prefix.length)) || 0) + 1;
    return tx.assetRequisition.create({
      data: {
        businessUnitId,
        requisitionNo: `${prefix}${String(next).padStart(5, "0")}`,
        officeId,
        department: text(body.department),
        requestedById: text(body.requestedById),
        requestedByName,
        // Header summary of the lines (lists, approval amount, older screens).
        categoryId: first.categoryId,
        categoryName: first.categoryId ? categoryName.get(first.categoryId) ?? null : null,
        itemName: (lines.length > 1 ? `${first.itemName} +${lines.length - 1} more` : first.itemName).slice(0, 200),
        specification: lines.length === 1 ? first.specification : null,
        quantity: totalQty,
        estimatedBudget: totalBudget,
        priority: text(body.priority) ?? "NORMAL",
        purpose: text(body.purpose),
        requiredDate: text(body.requiredDate) ? new Date(String(body.requiredDate)) : null,
        stockAvailable: stocked.every(Boolean),
        status: "PENDING",
        lines: {
          create: lines.map((l, index) => ({
            lineNo: index + 1,
            categoryId: l.categoryId,
            categoryName: l.categoryId ? categoryName.get(l.categoryId) ?? null : null,
            itemName: l.itemName,
            specification: l.specification,
            quantity: l.quantity,
            estimatedBudget: l.estimatedBudget,
            stockAvailable: stocked[index],
          })),
        },
      },
      include: WITH_LINES,
    });
  });

  return ok(serialize(created));
});

export const PATCH = apiHandler("purchase:write", async (request, _context, actor) => {
  const unitIds = await scopedBusinessUnitIds(actor);
  const prisma = db();
  const body = (await request.json()) as { id?: string; status?: string; rejectionReason?: string };
  if (!body.id || !body.status) throw badRequest("Requisition id and status are required.");

  const existing = await prisma.assetRequisition.findFirst({
    where: { id: body.id, businessUnitId: { in: unitIds } },
  });
  if (!existing) throw notFound("Asset requisition not found.");

  if (body.status === "APPROVED" || body.status === "REJECTED") {
    const decision = body.status === "APPROVED" ? "approve" : "reject";
    await decideWithPipeline(
      actor,
      {
        feature: "Asset Requisition",
        documentId: existing.id,
        businessUnitId: existing.businessUnitId,
        amount: Number(existing.estimatedBudget),
        comment: body.rejectionReason?.trim() || null,
      },
      decision,
      async (tx) => {
        await tx.assetRequisition.update({
          where: { id: existing.id },
          data: {
            status: body.status!,
            ...(body.status === "APPROVED" ? { approvedBy: actor.name ?? actor.id, approvedAt: new Date() } : {}),
            ...(body.rejectionReason ? { rejectionReason: body.rejectionReason.trim() } : {}),
          },
        });
      }
    );
    const refreshed = await prisma.assetRequisition.findUniqueOrThrow({ where: { id: existing.id }, include: WITH_LINES });
    return ok(serialize(refreshed));
  }

  const updated = await prisma.assetRequisition.update({
    where: { id: existing.id },
    data: {
      status: body.status,
      ...(body.status === "APPROVED" || body.status === "PROCUREMENT_REQUESTED" || body.status === "FULFILLED"
        ? { approvedBy: actor.name ?? actor.id, approvedAt: new Date() }
        : {}),
      ...(body.rejectionReason ? { rejectionReason: body.rejectionReason.trim() } : {}),
    },
    include: WITH_LINES,
  });

  return ok(serialize(updated));
});
