import { Prisma } from "@/generated/prisma/client";
import { AppError, badRequest, conflict, notFound } from "@/lib/api/errors";
import { canOn, type Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { stockLevels } from "@/features/sales/deliveries/services/stock.service";
import { fromDbDate, toDbDate } from "@/features/sales/lib/dates";
import { requireOffice, scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { userNames } from "@/features/sales/lib/users";
import { round2, round4 } from "../../bom/lib/bom-totals";
import { productionNumber } from "../../lib/numbering";
import { issueMonthlySequenceNumber } from "@/lib/doc-serial";
import {
  ORDER_APPROVAL_FEATURE,
  customerSearchSchema,
  orderActionSchema,
  orderInputSchema,
  orderListQuerySchema,
  orderPreviewQuerySchema,
  orderUpdateSchema,
  type CustomerOption,
  type OrderAction,
  type OrderStatus,
  type OrderViewStatus,
  type OrderDetail,
  type OrderLookups,
  type OrderPreview,
  type OrderRow,
  type ParsedOrderInput,
  type SalesOrderOption,
} from "../schemas/order.schema";

type Tx = Prisma.TransactionClient;
type Client = Tx | ReturnType<typeof db>;

/** Rows a list returns. */
export const ORDER_LIST_LIMIT = 2000;
const STALE = "Someone else changed this production order. Reload and try again.";

const num = (value: Prisma.Decimal | null | undefined) => (value ? value.toNumber() : 0);
const round3 = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Ensures an approved Store Requisition exists in Inventory › Store Issue for an approved
 * production order so storekeepers can issue the BOM materials from the order's warehouse.
 */
async function ensureProductionStoreRequisition(
  tx: Tx,
  order: Awaited<ReturnType<typeof findInScope>>,
  actor: Actor,
  now: Date,
) {
  const existing = await tx.inventoryDocument.findFirst({
    where: {
      businessUnitId: order.businessUnitId,
      type: "STORE_REQUISITION",
      reference: order.number,
      status: { in: ["PENDING", "APPROVED", "COMPLETED"] },
    },
    select: { id: true },
  });
  if (existing) return;

  const lines = order.materials
    .map((m) => ({ itemId: m.itemId, qty: round3(num(m.requiredQty)) }))
    .filter((m) => m.qty > 0);
  if (!lines.length) return;

  const number = await issueMonthlySequenceNumber(tx, {
    businessUnitId: order.businessUnitId,
    docType: "INVENTORY_STORE_REQUISITION",
    prefix: "SR-",
    officeName: order.office.name,
    date: fromDbDate(order.orderDate),
    taken: async (n) =>
      Boolean(await tx.inventoryDocument.findFirst({ where: { businessUnitId: order.businessUnitId, number: n }, select: { id: true } })),
  });
  const actorLabel = (actor.name ?? actor.id).slice(0, 150);
  await tx.inventoryDocument.create({
    data: {
      businessUnitId: order.businessUnitId,
      type: "STORE_REQUISITION",
      number,
      docDate: order.orderDate,
      warehouseId: order.warehouseId,
      status: "APPROVED",
      subtype: "Department",
      partyName: "Production",
      reference: order.number,
      meta: {
        officeName: order.office.name,
        productionOrderId: order.id,
        productionOrderNumber: order.number,
      },
      remarks: `Production Order ${order.number} (${order.item.code} - ${order.item.name})`.slice(0, 500),
      createdBy: actorLabel,
      approvedBy: actorLabel,
      approvedAt: now,
      lines: {
        create: lines.map((line, idx) => ({
          lineNo: idx + 1,
          itemId: line.itemId,
          qty: line.qty,
          remarks: `BOM ${order.bom.name}`.slice(0, 300),
        })),
      },
    },
  });
}

// ─── BOM explosion ───────────────────────────────────────────────────────────

/**
 * The active BOM's materials scaled to `quantity` of one of its production items:
 * required = BOM quantity (wastage included) × quantity ÷ the item's lot size.
 */
async function explode(client: Client, businessUnitId: string, bomId: string, itemId: string, quantity: number) {
  const bom = await client.productionBom.findFirst({
    where: { id: bomId, businessUnitId },
    include: {
      outputs: { select: { itemId: true, lotSizeQty: true, costPercent: true } },
      materials: { include: { item: { select: { code: true, name: true } } }, orderBy: { lineNo: "asc" } },
    },
  });
  if (!bom) throw badRequest("Choose a bill of material of this business unit.");
  if (!bom.isActive) throw badRequest(`Bill of material ${bom.name} is inactive.`);
  const output = bom.outputs.find((line) => line.itemId === itemId);
  if (!output) throw badRequest(`${bom.name} does not produce the chosen item.`);
  // Imported BOMs can lack their lines: producing from one would add finished goods to stock without consuming anything.
  if (bom.materials.length === 0) throw badRequest(`Bill of material ${bom.name} has no input materials. Add its materials in Bill Of Material first.`);
  const lotSize = num(output.lotSizeQty);
  const factor = quantity / lotSize;
  const unitCost = round4((num(bom.totalCost) * num(output.costPercent)) / 100 / lotSize);
  return {
    bomName: bom.name,
    lotSize,
    factor: round4(factor),
    unitCost,
    totalCost: round2(unitCost * quantity),
    materials: bom.materials.map((line) => ({
      itemId: line.itemId,
      code: line.item.code,
      name: line.item.name,
      uom: line.uom,
      bomQty: num(line.totalQty),
      requiredQty: round4(num(line.totalQty) * factor),
    })),
  };
}

export async function previewOrder(actor: Actor, raw: unknown): Promise<OrderPreview> {
  const query = orderPreviewQuerySchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const bom = await db().productionBom.findFirst({ where: { id: query.bomId, businessUnitId: { in: unitIds } }, select: { businessUnitId: true } });
  if (!bom) throw notFound("Bill of material");
  const exploded = await explode(db(), bom.businessUnitId, query.bomId, query.itemId, query.quantity);
  let stock: Map<string, number> | null = null;
  if (query.warehouseId) {
    const warehouse = await db().warehouse.findFirst({ where: { id: query.warehouseId, office: { businessUnitId: bom.businessUnitId } }, select: { id: true } });
    if (!warehouse) throw notFound("Warehouse");
    stock = await stockLevels(warehouse.id, exploded.materials.map((line) => line.itemId));
  }
  return { ...exploded, materials: exploded.materials.map((line) => ({ ...line, stock: stock ? (stock.get(line.itemId) ?? 0) : null })) };
}

// ─── Approval ────────────────────────────────────────────────────────────────

/** Approval stages copied from the "Production Order" pipeline, or one "Any_Person" stage without a pipeline. */
async function approvalStages(tx: Tx, businessUnitId: string, amount: number) {
  const pipeline = await tx.approvalPipeline.findFirst({
    where: { feature: ORDER_APPROVAL_FEATURE },
    orderBy: { updatedAt: "desc" },
    include: {
      superApproverEmployee: { select: { userId: true } },
      stages: {
        orderBy: { stageNo: "asc" },
        include: { approvers: { orderBy: { sortOrder: "asc" }, include: { employee: { select: { userId: true, name: true } } } } },
      },
    },
  });
  // Stages with an amount threshold apply only to orders whose value (BOM unit cost × quantity) is within it,
  // as in the shared engine (src/lib/approval/engine.ts).
  const applies = (stage: NonNullable<typeof pipeline>["stages"][number]) => {
    if (!stage.allowThreshold) return true;
    const min = stage.thresholdMin ? stage.thresholdMin.toNumber() : 0;
    const max = stage.thresholdMax ? stage.thresholdMax.toNumber() : null;
    return amount >= min && (max === null || amount <= max);
  };
  const stages = pipeline?.stages.filter(applies) ?? [];
  if (!pipeline || stages.length === 0) {
    return {
      superApproverUserId: null,
      stages: [{ stageNo: 1, stageName: "Production Order Approval", approvalOrder: "ANY", requiredCount: 1, approverUserIds: [] as string[] }],
    };
  }
  return {
    superApproverUserId: pipeline.superApproverUserId ?? pipeline.superApproverEmployee?.userId ?? null,
    stages: stages.map((stage, index) => {
      const forUnit = stage.approvers.filter((approver) => !approver.businessUnitId || approver.businessUnitId === businessUnitId);
      const ids = forUnit.map((approver) => (approver.userType === "EMPLOYEE" ? approver.employee?.userId : approver.userId)).filter((id): id is string => !!id);
      const approverUserIds = [...new Set(ids)];
      // Approvers none of whom can log in would leave the stage open to anyone with Approve permission.
      if (forUnit.length > 0 && approverUserIds.length === 0) {
        const names = forUnit.map((approver) => approver.employee?.name ?? "an approver").join(", ");
        throw badRequest(
          `Approval stage ${index + 1} (${stage.name}) of "Production Order" has no approver with a user login (${names}). Link the employee to a user, or change the approvers in Configuration › Approval Setup.`,
        );
      }
      return {
        stageNo: index + 1,
        stageName: stage.name,
        approvalOrder: stage.approvalOrder === "SEQUENTIAL" ? "SEQUENTIAL" : "ANY",
        requiredCount: approverUserIds.length ? Math.min(stage.requiredCount, approverUserIds.length) : 1,
        approverUserIds,
      };
    }),
  };
}

interface StageState {
  approvalOrder: string;
  approverUserIds: string[];
  approvedUserIds: string[];
}

/** Whether the actor may approve / reject this stage now. */
function canActOnStage(actor: Actor, stage: StageState, superApproverUserId: string | null): boolean {
  if (actor.isMaster || (superApproverUserId && actor.id === superApproverUserId)) return true;
  if (stage.approverUserIds.length === 0) return canOn(actor, "/production/orders", "approve", "production:approve");
  if (stage.approvedUserIds.includes(actor.id)) return false;
  if (stage.approvalOrder === "SEQUENTIAL") return stage.approverUserIds[stage.approvedUserIds.length] === actor.id;
  return stage.approverUserIds.includes(actor.id);
}

function allowedActions(
  actor: Actor,
  order: { status: string; superApproverUserId: string | null },
  stages: (StageState & { status: string })[],
): OrderAction[] {
  const actions: OrderAction[] = [];
  const write = canOn(actor, "/production/orders", "edit", "production:write");
  const current = stages.find((stage) => stage.status === "PENDING");
  if (order.status === "PENDING_APPROVAL" && current && canActOnStage(actor, current, order.superApproverUserId)) actions.push("approve", "reject");
  if (write && order.status === "APPROVED") actions.push("start");
  if (write && (order.status === "APPROVED" || order.status === "IN_PROGRESS")) actions.push("close");
  if (write && (order.status === "PENDING_APPROVAL" || order.status === "APPROVED")) actions.push("cancel");
  return actions;
}

// ─── Read ────────────────────────────────────────────────────────────────────

const ROW_INCLUDE = {
  item: { select: { code: true, name: true, uom: true } },
  bom: { select: { name: true } },
  office: { select: { name: true } },
  approvals: { select: { status: true, approvedUserIds: true } },
} satisfies Prisma.ProductionOrderInclude;

/** A pending order some approver has acted on (APPROVED stage or partial approvals). */
const REVIEWED: Prisma.ProductionOrderApprovalWhereInput = { OR: [{ status: "APPROVED" }, { approvedUserIds: { isEmpty: false } }] };

function viewStatus(record: { status: OrderStatus; approvals: { status: string; approvedUserIds: string[] }[] }): OrderViewStatus {
  const reviewed = record.approvals.some((stage) => stage.status === "APPROVED" || stage.approvedUserIds.length > 0);
  return record.status === "PENDING_APPROVAL" && reviewed ? "IN_REVIEW" : record.status;
}

type RowRecord = Prisma.ProductionOrderGetPayload<{ include: typeof ROW_INCLUDE }>;

/** `canWrite`: the actor holds production:write (a not-yet-reviewed pending order is then editable). */
function toRow(record: RowRecord, canWrite = false): OrderRow {
  const status = viewStatus(record);
  const orderQty = num(record.orderQty);
  const producedQty = num(record.producedQty);
  return {
    id: record.id,
    number: record.number,
    orderDate: fromDbDate(record.orderDate),
    productionDate: fromDbDate(record.productionDate),
    itemId: record.itemId,
    itemCode: record.item.code,
    itemName: record.item.name,
    uom: record.item.uom,
    bomId: record.bomId,
    bomName: record.bom.name,
    orderQty,
    producedQty,
    remainingQty: Math.max(round4(orderQty - producedQty), 0),
    producedValue: round2(producedQty * num(record.unitCost)),
    status,
    canEdit: canWrite && status === "PENDING_APPROVAL",
    officeName: record.office.name,
    updatedAt: record.updatedAt.toISOString(),
  };
}

export async function listOrders(actor: Actor, raw: unknown): Promise<OrderRow[]> {
  const query = orderListQuerySchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const search = query.search ? { contains: query.search, mode: "insensitive" as const } : undefined;
  const records = await db().productionOrder.findMany({
    where: {
      businessUnitId: { in: query.businessUnitId ? unitIds.filter((id) => id === query.businessUnitId) : unitIds },
      ...(query.officeId ? { officeId: query.officeId } : {}),
      ...(query.from || query.to ? { orderDate: { ...(query.from ? { gte: toDbDate(query.from) } : {}), ...(query.to ? { lte: toDbDate(query.to) } : {}) } } : {}),
      ...(query.status === "IN_REVIEW"
        ? { status: "PENDING_APPROVAL", approvals: { some: REVIEWED } }
        : query.status === "PENDING_APPROVAL"
          ? { status: "PENDING_APPROVAL", approvals: { none: REVIEWED } }
          : query.status
            ? { status: query.status }
            : {}),
      ...(query.bomId ? { bomId: query.bomId } : {}),
      ...(search ? { OR: [{ number: search }, { item: { OR: [{ name: search }, { code: search }] } }, { bom: { name: search } }] } : {}),
    },
    include: ROW_INCLUDE,
    orderBy: [{ orderDate: "desc" }, { number: "desc" }],
    take: ORDER_LIST_LIMIT,
  });
  const canWrite = canOn(actor, "/production/orders", "edit", "production:write");
  return records.map((record) => toRow(record, canWrite));
}

async function findInScope(actor: Actor, id: string, client: Client = db()) {
  const unitIds = await scopedBusinessUnitIds(actor);
  const record = await client.productionOrder.findFirst({
    where: { id, businessUnitId: { in: unitIds } },
    include: {
      ...ROW_INCLUDE,
      customer: { select: { name: true, code: true } },
      salesOrder: { select: { number: true } },
      warehouse: { select: { name: true } },
      workCenter: { select: { code: true, name: true } },
      materials: { include: { item: { select: { code: true, name: true } } }, orderBy: { lineNo: "asc" } },
      approvals: { orderBy: { stageNo: "asc" } },
    },
  });
  if (!record) throw notFound("Production order");
  return record;
}

export async function getOrder(actor: Actor, id: string): Promise<OrderDetail> {
  const record = await findInScope(actor, id);
  const nameOf = await userNames([
    record.createdBy,
    ...record.approvals.flatMap((stage) => [...stage.approverUserIds, ...stage.approvedUserIds, stage.actedBy]),
  ]);
  const name = (userId: string | null) => nameOf(userId) ?? "";
  const actions = allowedActions(actor, record, record.approvals);
  return {
    ...toRow(record),
    businessUnitId: record.businessUnitId,
    customerId: record.customerId,
    customerName: record.customer ? `${record.customer.code} - ${record.customer.name}` : null,
    salesOrderId: record.salesOrderId,
    salesOrderNumber: record.salesOrder?.number ?? null,
    customerPoNo: record.customerPoNo,
    officeId: record.officeId,
    warehouseId: record.warehouseId,
    warehouseName: record.warehouse.name,
    workCenterId: record.workCenterId,
    workCenterName: record.workCenter ? `${record.workCenter.code} - ${record.workCenter.name}` : null,
    machineName: record.machineName,
    narration: record.narration,
    bomLotSize: num(record.bomLotSize),
    unitCost: num(record.unitCost),
    statusReason: record.statusReason,
    createdByName: name(record.createdBy),
    createdAt: record.createdAt.toISOString(),
    materials: record.materials.map((line) => ({
      itemId: line.itemId,
      code: line.item.code,
      name: line.item.name,
      uom: line.uom,
      bomQty: num(line.bomQty),
      requiredQty: num(line.requiredQty),
      issueQty: num(line.issueQty),
      usedQty: num(line.usedQty),
      remainingQty: Math.max(round4(num(line.requiredQty) - num(line.usedQty)), 0),
      returnQty: num(line.returnQty),
    })),
    approvals: record.approvals.map((stage) => ({
      stageNo: stage.stageNo,
      stageName: stage.stageName,
      approvalOrder: stage.approvalOrder,
      requiredCount: stage.requiredCount,
      approverNames: stage.approverUserIds.map(name),
      approvedNames: stage.approvedUserIds.map(name),
      status: stage.status,
      actedByName: stage.actedBy ? name(stage.actedBy) : null,
      comment: stage.comment,
      actedAt: stage.actedAt?.toISOString() ?? null,
    })),
    allowedActions: actions,
    canEdit:
      canOn(actor, "/production/orders", "edit", "production:write") &&
      record.status === "PENDING_APPROVAL" &&
      record.approvals.every((stage) => stage.approvedUserIds.length === 0 && stage.status === "PENDING"),
  };
}

// ─── Write ───────────────────────────────────────────────────────────────────

/** Checks the warehouse, work center, customer and sales order against the office's business unit. */
async function checkReferences(tx: Tx, office: { id: string; businessUnitId: string }, input: ParsedOrderInput) {
  const businessUnitId = office.businessUnitId;
  const [warehouse, workCenter, customer, salesOrder] = await Promise.all([
    tx.warehouse.findFirst({ where: { id: input.warehouseId, officeId: office.id }, select: { id: true } }),
    input.workCenterId ? tx.productionWorkCenter.findFirst({ where: { id: input.workCenterId, businessUnitId }, select: { isActive: true, name: true } }) : null,
    input.customerId ? tx.customer.findFirst({ where: { id: input.customerId, businessUnitId }, select: { id: true } }) : null,
    input.salesOrderId
      ? tx.salesOrder.findFirst({ where: { id: input.salesOrderId, businessUnitId }, select: { customerId: true, status: true, number: true } })
      : null,
  ]);
  if (!warehouse) throw badRequest("Choose a warehouse of the chosen office.");
  if (input.workCenterId && !workCenter) throw badRequest("Choose a work center of this business unit.");
  if (workCenter && !workCenter.isActive) throw badRequest(`Work center ${workCenter.name} is inactive.`);
  if (input.customerId && !customer) throw badRequest("Choose a customer of this business unit.");
  if (input.salesOrderId) {
    if (!salesOrder || salesOrder.customerId !== input.customerId) throw badRequest("The sales order does not belong to the chosen customer.");
    if (salesOrder.status === "CANCELLED" || salesOrder.status === "DRAFT") throw badRequest(`Sales order ${salesOrder.number} is not confirmed.`);
  }
  return businessUnitId;
}

function header(input: ParsedOrderInput, exploded: Awaited<ReturnType<typeof explode>>) {
  return {
    orderDate: toDbDate(input.orderDate),
    productionDate: toDbDate(input.productionDate),
    customerId: input.customerId ?? null,
    salesOrderId: input.salesOrderId ?? null,
    customerPoNo: input.customerPoNo || null,
    itemId: input.itemId,
    bomId: input.bomId,
    bomLotSize: exploded.lotSize,
    unitCost: exploded.unitCost,
    orderQty: input.quantity,
    officeId: input.officeId,
    warehouseId: input.warehouseId,
    workCenterId: input.workCenterId ?? null,
    machineName: input.machineName || null,
    narration: input.narration || null,
  };
}

const materialRows = (exploded: Awaited<ReturnType<typeof explode>>) =>
  exploded.materials.map((line, index) => ({ lineNo: index + 1, itemId: line.itemId, uom: line.uom, bomQty: line.bomQty, requiredQty: line.requiredQty }));

export async function createOrder(actor: Actor, raw: unknown): Promise<OrderDetail> {
  const input = orderInputSchema.parse(raw);
  const office = await requireOffice(actor, input.officeId);
  const id = await db().$transaction(async (tx) => {
    const businessUnitId = await checkReferences(tx, office, input);
    const exploded = await explode(tx, businessUnitId, input.bomId, input.itemId, input.quantity);
    const approval = await approvalStages(tx, businessUnitId, round2(Number(exploded.unitCost) * input.quantity));
    const created = await tx.productionOrder.create({
      data: {
        businessUnitId,
        number: await productionNumber(tx, businessUnitId, office.id, "PRODUCTION_ORDER", "PRO-", input.orderDate),
        ...header(input, exploded),
        superApproverUserId: approval.superApproverUserId,
        createdBy: actor.id,
        materials: { create: materialRows(exploded) },
        approvals: { create: approval.stages },
      },
      select: { id: true },
    });
    return created.id;
  });
  return getOrder(actor, id);
}

/** Edits an order nobody has approved yet; materials are exploded again and approval starts over. */
export async function updateOrder(actor: Actor, id: string, raw: unknown): Promise<OrderDetail> {
  const { version, data } = orderUpdateSchema.parse(raw);
  const current = await findInScope(actor, id);
  const office = await requireOffice(actor, data.officeId);
  await db().$transaction(async (tx) => {
    const businessUnitId = await checkReferences(tx, office, data);
    if (businessUnitId !== current.businessUnitId) throw badRequest("An order cannot move to another business unit.");
    const exploded = await explode(tx, businessUnitId, data.bomId, data.itemId, data.quantity);
    if (current.status !== "PENDING_APPROVAL") {
      throw conflict(`This order is ${current.status.toLowerCase().replace(/_/g, " ")} and can no longer be edited.${current.status === "REJECTED" ? " Create a new order instead." : ""}`);
    }
    const approvals = await tx.productionOrderApproval.findMany({ where: { orderId: id }, select: { status: true, approvedUserIds: true } });
    if (approvals.some((stage) => stage.status !== "PENDING" || stage.approvedUserIds.length > 0)) {
      throw conflict("This order is already being approved and can no longer be edited.");
    }
    const { count } = await tx.productionOrder.updateMany({
      where: { id, updatedAt: new Date(version), status: "PENDING_APPROVAL" },
      data: header(data, exploded),
    });
    if (count === 0) throw conflict(STALE);
    const approval = await approvalStages(tx, businessUnitId, round2(Number(exploded.unitCost) * data.quantity));
    await tx.productionOrderMaterial.deleteMany({ where: { orderId: id } });
    await tx.productionOrderMaterial.createMany({ data: materialRows(exploded).map((row) => ({ ...row, orderId: id })) });
    await tx.productionOrderApproval.deleteMany({ where: { orderId: id } });
    await tx.productionOrderApproval.createMany({ data: approval.stages.map((stage) => ({ ...stage, orderId: id })) });
    await tx.productionOrder.update({ where: { id }, data: { superApproverUserId: approval.superApproverUserId } });
  });
  return getOrder(actor, id);
}

/** Approve / reject the current stage, or start, close or cancel the order. */
export async function actOnOrder(actor: Actor, id: string, raw: unknown): Promise<OrderDetail> {
  const { version, action, comment } = orderActionSchema.parse(raw);
  const order = await findInScope(actor, id);
  if (order.updatedAt.toISOString() !== version) throw conflict(STALE);
  if (!allowedActions(actor, order, order.approvals).includes(action)) {
    throw new AppError(403, "FORBIDDEN", `You cannot ${action} this production order now.`);
  }
  await db().$transaction(async (tx) => {
    const now = new Date();
    const claim = async (status: Prisma.ProductionOrderUpdateManyMutationInput["status"], extra: Prisma.ProductionOrderUpdateManyMutationInput = {}) => {
      const { count } = await tx.productionOrder.updateMany({ where: { id, updatedAt: order.updatedAt, status: order.status }, data: { status, ...extra } });
      if (count === 0) throw conflict(STALE);
    };

    if (action === "approve" || action === "reject") {
      const stage = order.approvals.find((item) => item.status === "PENDING")!;
      // Same rule as the shared engine (src/lib/approval/engine.ts): the master account clears a stage like the super approver.
      const superApprover = actor.isMaster || (!!order.superApproverUserId && actor.id === order.superApproverUserId);
      const approvedUserIds = action === "approve" && !stage.approvedUserIds.includes(actor.id) ? [...stage.approvedUserIds, actor.id] : stage.approvedUserIds;
      const stageDone = action === "approve" && (superApprover || approvedUserIds.length >= stage.requiredCount);
      const lastStage = !order.approvals.some((item) => item.stageNo > stage.stageNo && item.status === "PENDING");
      if (action === "reject") await claim("REJECTED", { statusReason: comment ?? null });
      else if (stageDone && lastStage) {
        await claim("APPROVED");
        await ensureProductionStoreRequisition(tx, order, actor, now);
      } else await claim("PENDING_APPROVAL");
      const { count } = await tx.productionOrderApproval.updateMany({
        where: { id: stage.id, status: "PENDING", approvedUserIds: { equals: stage.approvedUserIds } },
        data: {
          approvedUserIds,
          status: action === "reject" ? "REJECTED" : stageDone ? "APPROVED" : "PENDING",
          actedBy: actor.id,
          comment: comment || null,
          actedAt: now,
        },
      });
      if (count === 0) throw conflict(STALE);
      return;
    }
    if (action === "start") return claim("IN_PROGRESS");
    if (action === "close") return claim("CLOSED", { statusReason: comment || null });
    await claim("CANCELLED", { statusReason: comment ?? null });
    await tx.inventoryDocument.updateMany({
      where: {
        businessUnitId: order.businessUnitId,
        type: "STORE_REQUISITION",
        reference: order.number,
        status: { in: ["PENDING", "APPROVED"] },
        fulfilments: { none: {} },
      },
      data: {
        status: "CANCELLED",
        reviewComment: comment ? `Cancelled from ${order.number}: ${comment}`.slice(0, 500) : `Cancelled from ${order.number}`,
      },
    });
  });
  return getOrder(actor, id);
}

// ─── Lookups ─────────────────────────────────────────────────────────────────

export async function orderLookups(actor: Actor): Promise<OrderLookups> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const inUnits = { businessUnitId: { in: unitIds } };
  const [offices, warehouses, workCenters, outputs, boms] = await Promise.all([
    db().office.findMany({ where: inUnits, select: { id: true, name: true, businessUnitId: true }, orderBy: { name: "asc" } }),
    db().warehouse.findMany({ where: { office: inUnits }, select: { id: true, name: true, officeId: true }, orderBy: { name: "asc" } }),
    db().productionWorkCenter.findMany({ where: { ...inUnits, isActive: true }, select: { id: true, code: true, name: true, businessUnitId: true, officeId: true }, orderBy: { code: "asc" } }),
    db().productionBomOutput.findMany({
      where: { bom: { ...inUnits, isActive: true } },
      select: { lotSizeQty: true, item: { select: { id: true, businessUnitId: true, code: true, name: true, uom: true } }, bom: { select: { id: true, name: true } } },
      orderBy: { item: { code: "asc" } },
    }),
    db().productionBom.findMany({ where: inUnits, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const items = new Map<string, OrderLookups["items"][number]>();
  for (const output of outputs) {
    const entry = items.get(output.item.id) ?? {
      itemId: output.item.id,
      businessUnitId: output.item.businessUnitId,
      code: output.item.code,
      name: output.item.name,
      uom: output.item.uom,
      boms: [],
    };
    entry.boms.push({ id: output.bom.id, name: output.bom.name, lotSize: num(output.lotSizeQty) });
    items.set(output.item.id, entry);
  }
  return { offices, warehouses, workCenters, items: [...items.values()], boms, canApprove: canOn(actor, "/production/orders", "approve", "production:approve") };
}

export async function searchCustomers(actor: Actor, raw: unknown): Promise<CustomerOption[]> {
  const { search } = customerSearchSchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const text = { contains: search, mode: "insensitive" as const };
  return db().customer.findMany({
    where: { businessUnitId: { in: unitIds }, isActive: true, ...(search ? { OR: [{ name: text }, { code: text }, { phone: text }] } : {}) },
    select: { id: true, code: true, name: true, phone: true },
    orderBy: { name: "asc" },
    take: 50,
  });
}

/** Confirmed sales orders of a customer, newest first. */
export async function customerSalesOrders(actor: Actor, customerId: string): Promise<SalesOrderOption[]> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const orders = await db().salesOrder.findMany({
    where: { customerId, businessUnitId: { in: unitIds }, status: { in: ["PENDING_APPROVAL", "APPROVED", "COMPLETED"] } },
    select: { id: true, number: true, orderDate: true, status: true, lines: { select: { itemId: true, qty: true } } },
    orderBy: { orderDate: "desc" },
    take: 100,
  });
  return orders.map((order) => ({
    id: order.id,
    number: order.number,
    orderDate: fromDbDate(order.orderDate),
    status: order.status,
    lines: order.lines.map((line) => ({ itemId: line.itemId, qty: num(line.qty) })),
  }));
}
