import type { Prisma } from "@/generated/prisma/client";
import { AppError, badRequest, conflict, notFound } from "@/lib/api/errors";
import { assertCompanyAccess, canOn, canSeeOffice, type Actor } from "@/lib/auth/actor";
import { approvalNote, clearApproval, currentStages, featureAliases, hasApprovalPipeline, recordApproval, recordRejection, resetApproval } from "@/lib/approval/engine";
import { db } from "@/lib/prisma/client";
import { money } from "../../dashboard/lib/aggregate";
import { fromDbDate, toDbDate } from "../../lib/dates";
import { customerBalances, customerLedger } from "../../lib/receivables";
import { assertBusinessUnitAccess, assertCustomerInArea, customerInArea, requireOffice, scopedBusinessUnitIds, officeFilter } from "../../lib/scope";
import { territoryCustomerWhere } from "../../lib/territory";
import { salesOrderNumber } from "../../lib/sequence";
import { userNames } from "../../lib/users";
import { openOrderValue } from "../../masters/services/masters.service";
import { assertMinPrices, salesPricing } from "../../pricing/services/pricing.service";
import { orderTotals } from "../lib/order-totals";
import { packingOf } from "../lib/packing";
import {
  orderActionSchema,
  orderApprovalQuerySchema,
  orderInputSchema,
  orderUpdateSchema,
  type HoldReason,
  type OrderApprovalQueue,
  type OrderDetail,
  type OrderList,
  type OrderListQuery,
  type OrderStatus,
  type OrderViewStatus,
  EDITABLE_ORDER_STATUSES,
  ORDER_STATUSES,
} from "../schemas/order.schema";

/** Rows the list returns; the total covers every matching order. */
export const ORDER_LIST_LIMIT = 1000;

const num = (value: Prisma.Decimal | null | undefined) => (value ? value.toNumber() : 0);
const optNum = (value: Prisma.Decimal | null | undefined) => (value ? value.toNumber() : null);

// ─── Read ────────────────────────────────────────────────────────────────────

type PendingKind = Extract<OrderViewStatus, "PENDING" | "IN_REVIEW" | "IN_PROGRESS">;
const PENDING_KINDS: readonly string[] = ["PENDING", "IN_REVIEW", "IN_PROGRESS"] satisfies PendingKind[];
const DELIVERED_LINE = { deliveredQty: { gt: 0 } } satisfies Prisma.SalesOrderLineWhereInput;
const CLOSED_EVENT = { action: "CLOSED" } satisfies Prisma.SalesOrderEventWhereInput;

/**
 * Where each order waiting in Multilayer Approval stands: a stage (or one approver of it)
 * has approved this round = In Progress; a review note since it was sent = In Review;
 * otherwise Pending.
 */
async function pendingKinds(orders: { id: string; submittedAt: Date | null }[]): Promise<Map<string, PendingKind>> {
  const result = new Map<string, PendingKind>();
  if (orders.length === 0) return result;
  const ids = orders.map((order) => order.id);
  const [stages, reviews] = await Promise.all([
    db().documentApproval.findMany({
      where: { feature: { in: featureAliases("Sales Order") }, documentId: { in: ids } },
      select: { documentId: true, status: true, approvedUserIds: true },
    }),
    db().salesOrderEvent.findMany({ where: { orderId: { in: ids }, action: "REVIEWED" }, select: { orderId: true, createdAt: true } }),
  ]);
  for (const order of orders) {
    const trail = stages.filter((stage) => stage.documentId === order.id);
    // A rejected round's rows are stale: the next approval starts over.
    const live = trail.some((stage) => stage.status === "REJECTED") ? [] : trail;
    if (live.some((stage) => stage.status === "APPROVED" || stage.approvedUserIds.length > 0)) {
      result.set(order.id, "IN_PROGRESS");
      continue;
    }
    const reviewed = reviews.some((review) => review.orderId === order.id && (!order.submittedAt || review.createdAt >= order.submittedAt));
    result.set(order.id, reviewed ? "IN_REVIEW" : "PENDING");
  }
  return result;
}

/**
 * Draft orders whose latest step was a rejection in Multilayer Approval (or on the order):
 * a rejected order goes back to Draft for editing, but the list shows it as Rejected
 * until it is changed or sent for approval again.
 */
async function rejectedDrafts(ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const events = await db().salesOrderEvent.findMany({
    where: { orderId: { in: ids } },
    orderBy: { createdAt: "desc" },
    select: { orderId: true, action: true },
  });
  const latest = new Map<string, string>();
  for (const event of events) if (!latest.has(event.orderId)) latest.set(event.orderId, event.action);
  return new Set(ids.filter((id) => latest.get(id) === "REJECTED"));
}

/** The list's status of a stored order (see ORDER_VIEW_STATUSES). */
function viewStatusOf(status: OrderStatus, delivered: boolean, closedByHand: boolean, pending: PendingKind | undefined, rejected = false): OrderViewStatus {
  switch (status) {
    case "DRAFT":
      return rejected ? "REJECTED" : "PENDING";
    case "PENDING_APPROVAL":
      return pending ?? "PENDING";
    case "APPROVED":
      return delivered ? "APPROVED_PARTIAL" : "APPROVED_OPEN";
    case "COMPLETED":
      return closedByHand ? (delivered ? "CLOSED_PARTIAL" : "CLOSED") : "DELIVERED";
    case "CANCELLED":
      return "CANCELLED";
  }
}

/** The status filter (view statuses, or stored ones from older links) as a query on the orders in `scope`. */
async function statusWhere(statuses: string[], scope: Prisma.SalesOrderWhereInput): Promise<Prisma.SalesOrderWhereInput> {
  const anyOf: Prisma.SalesOrderWhereInput[] = [];
  const normalized = statuses.map((status) => (status === "WAITING_APPROVAL" ? "PENDING" : status));
  const kinds = normalized.filter((status) => PENDING_KINDS.includes(status));
  if (kinds.length) {
    const waiting = await db().salesOrder.findMany({ where: { ...scope, status: "PENDING_APPROVAL" }, select: { id: true, submittedAt: true } });
    const kindOf = await pendingKinds(waiting);
    anyOf.push({ id: { in: waiting.filter((order) => kinds.includes(kindOf.get(order.id)!)).map((order) => order.id) } });
  }
  // Drafts split into Pending and Rejected by their latest event.
  if (normalized.includes("PENDING") || normalized.includes("REJECTED")) {
    const drafts = (await db().salesOrder.findMany({ where: { ...scope, status: "DRAFT" }, select: { id: true } })).map((order) => order.id);
    const rejected = await rejectedDrafts(drafts);
    if (normalized.includes("PENDING")) anyOf.push({ id: { in: drafts.filter((id) => !rejected.has(id)) } });
    if (normalized.includes("REJECTED")) anyOf.push({ id: { in: [...rejected] } });
  }
  for (const status of statuses) {
    if (status === "WAITING_APPROVAL" || status === "IN_REVIEW" || status === "IN_PROGRESS" || status === "REJECTED") continue;
    if ((ORDER_STATUSES as readonly string[]).includes(status)) {
      anyOf.push({ status: status as OrderStatus });
      continue;
    }
    switch (status as OrderViewStatus) {
      case "PENDING":
        // Pending drafts are added above (without the rejected ones).
        break;
      case "APPROVED_OPEN":
        anyOf.push({ status: "APPROVED", lines: { none: DELIVERED_LINE } });
        break;
      case "APPROVED_PARTIAL":
        anyOf.push({ status: "APPROVED", lines: { some: DELIVERED_LINE } });
        break;
      case "DELIVERED":
        anyOf.push({ status: "COMPLETED", events: { none: CLOSED_EVENT } });
        break;
      case "CLOSED":
        anyOf.push({ status: "COMPLETED", events: { some: CLOSED_EVENT }, lines: { none: DELIVERED_LINE } });
        break;
      case "CLOSED_PARTIAL":
        anyOf.push({ status: "COMPLETED", events: { some: CLOSED_EVENT }, lines: { some: DELIVERED_LINE } });
        break;
    }
  }
  return { OR: anyOf };
}

export async function listOrders(actor: Actor, query: OrderListQuery): Promise<OrderList> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const customer: Prisma.CustomerWhereInput = {
    ...(query.customerGroupId ? { customerGroupId: query.customerGroupId } : {}),
    ...(query.zoneId ? { zoneId: query.zoneId } : {}),
    ...(await territoryCustomerWhere(query.territoryId)),
    ...(query.routeId ? { routeId: query.routeId } : {}),
    ...(query.sectionId ? { sectionId: query.sectionId } : {}),
  };
  const scope: Prisma.SalesOrderWhereInput = {
    businessUnitId: { in: unitIds },
    ...(await customerInArea(actor)),
    ...officeFilter(actor, query.officeId),
    ...(query.salesPersonId ? { salesPersonId: query.salesPersonId } : {}),
    ...(query.customerId ? { customerId: query.customerId } : {}),
    ...(query.holdReason ? { holdReason: query.holdReason } : {}),
    ...(query.pendingReasonId ? { deliveryPendingReasonId: query.pendingReasonId } : {}),
    ...(query.createdBy ? { createdBy: query.createdBy } : {}),
    ...(query.paymentMethod ? { paymentMethod: query.paymentMethod } : {}),
    ...(query.orderType ? { orderType: query.orderType } : {}),
    ...(query.from || query.to
      ? {
          orderDate: {
            ...(query.from ? { gte: toDbDate(query.from) } : {}),
            ...(query.to ? { lte: toDbDate(query.to) } : {}),
          },
        }
      : {}),
    ...(Object.keys(customer).length ? { customer } : {}),
    ...(query.search
      ? {
          OR: [
            { number: { contains: query.search, mode: "insensitive" } },
            { refCustomerPo: { contains: query.search, mode: "insensitive" } },
            { refProjectOutlet: { contains: query.search, mode: "insensitive" } },
            { customer: { name: { contains: query.search, mode: "insensitive" } } },
            { customer: { code: { contains: query.search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  const where: Prisma.SalesOrderWhereInput = query.status ? { AND: [scope, await statusWhere(query.status.split(","), scope)] } : scope;
  const area = { select: { name: true } } as const;

  const [rows, aggregate] = await Promise.all([
    db().salesOrder.findMany({
      where,
      select: {
        id: true,
        number: true,
        status: true,
        holdReason: true,
        orderDate: true,
        expectedDeliveryDate: true,
        refProjectOutlet: true,
        shippingAddress: true,
        refCustomerPo: true,
        refCustomerPoDate: true,
        refCustomerPoAmount: true,
        refInvoice: true,
        salesTotal: true,
        orderType: true,
        paymentMethod: true,
        updatedAt: true,
        submittedAt: true,
        createdBy: true,
        office: { select: { name: true } },
        salesPerson: { select: { name: true } },
        deliveryPendingReason: { select: { name: true } },
        // For the list status: anything delivered, closed by hand.
        lines: { where: DELIVERED_LINE, select: { id: true }, take: 1 },
        events: { where: CLOSED_EVENT, select: { id: true }, take: 1 },
        customer: {
          select: { code: true, name: true, customerType: true, zone: area, territory: area, route: area, section: area },
        },
      },
      orderBy: [{ orderDate: "desc" }, { number: "desc" }],
      take: ORDER_LIST_LIMIT,
    }),
    db().salesOrder.aggregate({ where, _sum: { salesTotal: true }, _count: true }),
  ]);
  const creatorIds = await db().salesOrder.groupBy({ by: ["createdBy"], where: { businessUnitId: { in: unitIds }, ...(await customerInArea(actor)) } });
  const nameOf = await userNames(creatorIds.map((row) => row.createdBy));
  const [kindOf, rejected] = await Promise.all([
    pendingKinds(rows.filter((row) => row.status === "PENDING_APPROVAL")),
    rejectedDrafts(rows.filter((row) => row.status === "DRAFT").map((row) => row.id)),
  ]);

  return {
    totalAmount: num(aggregate._sum.salesTotal),
    totalCount: aggregate._count,
    creators: creatorIds
      .filter((row) => row.createdBy)
      .map((row) => ({ id: row.createdBy!, name: nameOf(row.createdBy)! }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    rows: rows.map((row) => ({
      id: row.id,
      number: row.number,
      status: row.status,
      viewStatus: viewStatusOf(row.status, row.lines.length > 0, row.events.length > 0, kindOf.get(row.id), rejected.has(row.id)),
      holdReason: row.holdReason,
      pendingReasonName: row.deliveryPendingReason?.name ?? null,
      orderDate: fromDbDate(row.orderDate),
      expectedDeliveryDate: fromDbDate(row.expectedDeliveryDate),
      officeName: row.office.name,
      customerCode: row.customer.code,
      customerName: row.customer.name,
      customerType: row.customer.customerType,
      refProjectOutlet: row.refProjectOutlet,
      shippingAddress: row.shippingAddress,
      zone: row.customer.zone?.name ?? null,
      territory: row.customer.territory?.name ?? null,
      route: row.customer.route?.name ?? null,
      section: row.customer.section?.name ?? null,
      refCustomerPo: row.refCustomerPo,
      refCustomerPoDate: row.refCustomerPoDate ? fromDbDate(row.refCustomerPoDate) : null,
      refCustomerPoAmount: optNum(row.refCustomerPoAmount),
      refInvoice: row.refInvoice,
      salesTotal: num(row.salesTotal),
      salesPersonName: row.salesPerson?.name ?? null,
      createdByName: nameOf(row.createdBy),
      orderType: row.orderType,
      paymentMethod: row.paymentMethod,
      updatedAt: row.updatedAt.toISOString(),
    })),
  };
}

const APPROVAL_QUEUE_LIMIT = 500;
const APPROVAL_ORDER_LABELS: Record<string, string> = { ANY: "Any person", SEQUENTIAL: "In order" };

/**
 * Multilayer Approval › Sales Order: orders waiting for approval (oldest first),
 * with each customer's ledger balance, credit limit and outstanding as of today.
 */
export async function listApprovalQueue(actor: Actor, raw: unknown): Promise<OrderApprovalQueue> {
  const query = orderApprovalQuerySchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const records = await db().salesOrder.findMany({
    where: {
      businessUnitId: { in: unitIds },
      status: "PENDING_APPROVAL",
      ...officeFilter(actor),
      ...(await customerInArea(actor)),
      ...(query.from || query.to
        ? { orderDate: { ...(query.from ? { gte: toDbDate(query.from) } : {}), ...(query.to ? { lte: toDbDate(query.to) } : {}) } }
        : {}),
    },
    select: {
      id: true,
      number: true,
      businessUnitId: true,
      orderDate: true,
      submittedAt: true,
      createdBy: true,
      salesTotal: true,
      holdReason: true,
      updatedAt: true,
      customerId: true,
      salesPerson: { select: { name: true } },
      customer: { select: { code: true, name: true, creditLimit: true, territory: { select: { name: true } } } },
      // Latest (re-)request for approval and latest review note.
      events: {
        where: { action: { in: ["CREATED", "SUBMITTED_FOR_APPROVAL", "REVERSED", "REVIEWED"] } },
        orderBy: { createdAt: "desc" },
        select: { action: true, remarks: true, createdAt: true },
      },
    },
    orderBy: [{ orderDate: "desc" }, { number: "desc" }],
    take: APPROVAL_QUEUE_LIMIT + 1,
  });
  const truncated = records.length > APPROVAL_QUEUE_LIMIT;
  const rows = records.slice(0, APPROVAL_QUEUE_LIMIT);

  const customerIds = [...new Set(rows.map((row) => row.customerId))];
  const businessUnitIds = [...new Set(rows.map((row) => row.businessUnitId))];
  const asOf = toDbDate(query.today);
  const [ledger, balances, stages, nameOf] = await Promise.all([
    customerIds.length ? customerLedger({ businessUnitIds, asOf, customerIds }) : new Map<string, number>(),
    customerIds.length ? customerBalances({ businessUnitIds, asOf, customerIds }) : new Map(),
    currentStages(
      "Sales Order",
      rows.map((row) => ({ documentId: row.id, amount: num(row.salesTotal), businessUnitId: row.businessUnitId })),
    ),
    userNames(rows.map((row) => row.createdBy)),
  ]);

  return {
    truncated,
    rows: rows.map((row) => {
      const stage = stages.get(row.id);
      const requested = row.events.find((event) => event.action !== "REVIEWED");
      return {
        id: row.id,
        number: row.number,
        orderDate: fromDbDate(row.orderDate),
        requestDate: (requested?.createdAt ?? row.submittedAt)?.toISOString() ?? null,
        requestBy: row.salesPerson?.name ?? nameOf(row.createdBy),
        stage: stage ? `Stage ${stage.stageNo}/${stage.stages} · ${stage.name} (${APPROVAL_ORDER_LABELS[stage.approvalOrder] ?? stage.approvalOrder})` : null,
        customerId: row.customerId,
        customerCode: row.customer.code,
        customerName: row.customer.name,
        territory: row.customer.territory?.name ?? null,
        ledgerBalance: ledger.get(row.customerId) ?? 0,
        salesTotal: num(row.salesTotal),
        creditLimit: optNum(row.customer.creditLimit),
        outstanding: balances.get(row.customerId)?.outstanding ?? 0,
        holdReason: row.holdReason,
        review: row.events.find((event) => event.action === "REVIEWED")?.remarks ?? null,
        updatedAt: row.updatedAt.toISOString(),
      };
    }),
  };
}

const detailInclude = {
  businessUnit: { select: { companyId: true, company: { select: { name: true } } } },
  office: { select: { name: true, address: true } },
  customer: {
    select: {
      code: true,
      name: true,
      phone: true,
      customerGroup: { select: { name: true } },
      territory: { select: { name: true } },
    },
  },
  salesPerson: { select: { name: true } },
  quotation: { select: { number: true } },
  priceList: { select: { name: true } },
  offer: { select: { name: true } },
  attachments: { select: { id: true, originalName: true, mimeType: true, size: true, createdAt: true }, orderBy: { createdAt: "asc" } },
  deliveryPendingReason: { select: { name: true } },
  lines: { orderBy: { lineNo: "asc" }, include: { item: { select: { code: true, name: true } } } },
  events: { orderBy: { createdAt: "asc" } },
} satisfies Prisma.SalesOrderInclude;

type OrderRecord = Prisma.SalesOrderGetPayload<{ include: typeof detailInclude }>;

function toDetail(record: OrderRecord, nameOf: (id: string | null | undefined) => string | null): OrderDetail {
  const closing = [...record.events].reverse().find((event) => event.toStatus === "COMPLETED" || event.toStatus === "CANCELLED");
  return {
    id: record.id,
    number: record.number,
    status: record.status,
    holdReason: record.holdReason,
    businessUnitId: record.businessUnitId,
    companyName: record.businessUnit.company.name,
    officeId: record.officeId,
    officeName: record.office.name,
    officeAddress: record.office.address,
    customerId: record.customerId,
    customerCode: record.customer.code,
    customerName: record.customer.name,
    customerPhone: record.customer.phone,
    customerGroup: record.customer.customerGroup?.name ?? null,
    territory: record.customer.territory?.name ?? null,
    salesPersonId: record.salesPersonId,
    salesPersonName: record.salesPerson?.name ?? null,
    quotationId: record.quotationId,
    quotationNumber: record.quotation?.number ?? null,
    priceListId: record.priceListId,
    priceListName: record.priceList?.name ?? null,
    offerId: record.offerId,
    offerName: record.offer?.name ?? null,
    attachments: record.attachments.map((file) => ({ ...file, createdAt: file.createdAt.toISOString() })),
    shipToAddressId: record.shipToAddressId,
    orderType: record.orderType,
    paymentMethod: record.paymentMethod,
    orderDate: fromDbDate(record.orderDate),
    expectedDeliveryDate: fromDbDate(record.expectedDeliveryDate),
    priceIncludesVat: record.priceIncludesVat,
    isForeign: record.isForeign,
    shippingAddress: record.shippingAddress,
    billingAddress: record.billingAddress,
    contactPerson: record.contactPerson,
    referredBy: record.referredBy,
    refCustomerPo: record.refCustomerPo,
    refCustomerPoDate: record.refCustomerPoDate ? fromDbDate(record.refCustomerPoDate) : null,
    refCustomerPoAmount: optNum(record.refCustomerPoAmount),
    refInvoice: record.refInvoice,
    refProjectOutlet: record.refProjectOutlet,
    paymentTermDays: record.paymentTermDays,
    dueLimit: num(record.dueLimit),
    remarks: record.remarks,
    terms: record.terms,
    totalQty: num(record.totalQty),
    itemsTotal: num(record.itemsTotal),
    itemsBase: num(record.itemsBase),
    vatAmount: num(record.vatAmount),
    aitAmount: num(record.aitAmount),
    discountAmount: num(record.discountAmount),
    deliveryCharge: num(record.deliveryCharge),
    unloadingCharge: num(record.unloadingCharge),
    salesTotal: num(record.salesTotal),
    createdBy: record.createdBy,
    updatedBy: record.updatedBy,
    createdByName: nameOf(record.createdBy),
    updatedByName: nameOf(record.updatedBy),
    pendingReasonName: record.deliveryPendingReason?.name ?? null,
    closedRemarks: closing?.remarks ?? null,
    submittedAt: record.submittedAt?.toISOString() ?? null,
    approvedAt: record.approvedAt?.toISOString() ?? null,
    closedAt: record.closedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    lines: record.lines.map((line) => ({
      id: line.id,
      lineNo: line.lineNo,
      itemId: line.itemId,
      itemCode: line.item.code,
      itemName: line.item.name,
      uom: line.uom,
      altUom: line.altUom,
      altUomFactor: optNum(line.altUomFactor),
      qty: num(line.qty),
      deliveredQty: num(line.deliveredQty),
      unitPrice: num(line.unitPrice),
      mrp: optNum(line.mrp),
      discountPercent: num(line.discountPercent),
      vatPercent: num(line.vatPercent),
      aitPercent: num(line.aitPercent),
      grossAmount: num(line.grossAmount),
      lineTotal: num(line.lineTotal),
      baseAmount: num(line.baseAmount),
      vatAmount: num(line.vatAmount),
      aitAmount: num(line.aitAmount),
    })),
    events: record.events.map((event) => ({
      id: event.id,
      action: event.action,
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      remarks: event.remarks,
      actorId: event.actorId,
      actorName: nameOf(event.actorId),
      createdAt: event.createdAt.toISOString(),
    })),
  };
}

async function loadOrder(actor: Actor, id: string): Promise<OrderRecord> {
  const record = await db().salesOrder.findUnique({ where: { id }, include: detailInclude });
  if (!record) throw notFound("Sales order");
  assertCompanyAccess(actor, record.businessUnit.companyId, "Sales order");
  await assertBusinessUnitAccess(actor, record.businessUnitId, "Sales order");
  await assertCustomerInArea(actor, record.customerId, "Sales order");
  if (!canSeeOffice(actor, record.officeId)) throw notFound("Sales order");
  return record;
}

export async function getOrder(actor: Actor, id: string): Promise<OrderDetail> {
  const record = await loadOrder(actor, id);
  const nameOf = await userNames([record.createdBy, record.updatedBy, ...record.events.map((event) => event.actorId)]);
  return toDetail(record, nameOf);
}

// ─── Write ───────────────────────────────────────────────────────────────────

type ParsedInput = ReturnType<typeof orderInputSchema.parse>;

/**
 * Validates every reference against the office's business unit and returns
 * the stored header and lines (amounts computed here, never trusted from the client).
 */
async function prepare(actor: Actor, input: ParsedInput, currentOrderId?: string) {
  await assertCustomerInArea(actor, input.customerId);
  const office = await requireOffice(actor, input.officeId);
  const businessUnitId = office.businessUnitId;
  const itemIds = [...new Set(input.lines.map((line) => line.itemId))];

  const [customer, salesPerson, priceList, shipTo, quotation, items] = await Promise.all([
    db().customer.findFirst({
      where: { id: input.customerId, businessUnitId },
      select: { id: true, isActive: true, address: true },
    }),
    input.salesPersonId ? db().salesPerson.findFirst({ where: { id: input.salesPersonId, businessUnitId }, select: { id: true } }) : null,
    input.priceListId ? db().priceList.findFirst({ where: { id: input.priceListId, businessUnitId }, select: { id: true } }) : null,
    input.shipToAddressId
      ? db().customerAddress.findFirst({ where: { id: input.shipToAddressId, customerId: input.customerId }, select: { address: true } })
      : null,
    input.quotationId
      ? db().salesQuotation.findFirst({
          where: { id: input.quotationId, businessUnitId, customerId: input.customerId },
          select: { id: true, status: true, salesOrders: { where: { status: { not: "CANCELLED" } }, select: { id: true } } },
        })
      : null,
    db().item.findMany({
      where: { id: { in: itemIds }, businessUnitId },
      select: { id: true, name: true, uom: true, altUom: true, altUomFactor: true, mrp: true, isActive: true },
    }),
  ]);

  if (!customer) throw badRequest("Customer does not belong to the office's business unit.");
  if (!customer.isActive) throw badRequest("Customer is disabled.");
  if (input.salesPersonId && !salesPerson) throw badRequest("Sales force does not belong to the office's business unit.");
  if (input.priceListId && !priceList) throw badRequest("Price type does not belong to the office's business unit.");
  if (input.shipToAddressId && !shipTo) throw badRequest("Ship-to address does not belong to the customer.");
  if (input.quotationId) {
    if (!quotation) throw badRequest("Quotation not found for this customer.");
    const linkedHere = quotation.salesOrders.some((order) => order.id === currentOrderId);
    if (!linkedHere && quotation.status !== "SUBMITTED") {
      throw conflict("Only a submitted quotation can be turned into a sales order.");
    }
  }
  const itemById = new Map(items.map((item) => [item.id, item]));
  for (const itemId of itemIds) {
    const item = itemById.get(itemId);
    if (!item) throw badRequest("An item does not belong to the office's business unit.");
    if (!item.isActive) throw badRequest("A selected item is disabled.");
  }

  // Sales Config: offer discounts, free items and invoice discount; minimum sales price.
  const pricing = await salesPricing(
    { businessUnitId, officeId: input.officeId, customerId: input.customerId, priceListId: input.priceListId, date: input.orderDate, offerId: input.offerId },
    input.lines,
  );
  if (input.offerId && !pricing.available.some((offer) => offer.id === input.offerId)) {
    throw badRequest("The custom offer does not apply to this customer on this date.");
  }
  const offerPercent = new Map(pricing.offers.discounts.map((row) => [row.itemId, row.percent]));
  const paidLines = input.lines
    .filter((_, index) => !pricing.isOfferLine[index])
    .map((line) => ({ ...line, discountPercent: Math.max(line.discountPercent, offerPercent.get(line.itemId) ?? 0) }));
  await assertMinPrices(businessUnitId, paidLines, pricing.prices);
  const freeIds = pricing.offers.free.map((row) => row.itemId).filter((id) => !itemById.has(id));
  if (freeIds.length) {
    const extra = await db().item.findMany({
      where: { id: { in: freeIds }, businessUnitId },
      select: { id: true, name: true, uom: true, altUom: true, altUomFactor: true, mrp: true, isActive: true },
    });
    for (const item of extra) itemById.set(item.id, item);
  }
  const lines = [
    ...paidLines,
    ...pricing.offers.free
      .filter((row) => itemById.get(row.itemId)?.isActive)
      .map((row) => ({ itemId: row.itemId, qty: row.qty, unitPrice: pricing.prices.get(row.itemId)?.rate ?? 0, discountPercent: 100, vatPercent: 0, aitPercent: 0 })),
  ];
  const discountAmount = Math.max(input.discountAmount, pricing.offers.invoiceDiscount);

  const totals = orderTotals(lines, { ...input, discountAmount });
  return {
    businessUnitId,
    header: {
      officeId: input.officeId,
      customerId: input.customerId,
      salesPersonId: input.salesPersonId,
      priceListId: input.priceListId,
      offerId: input.offerId,
      shipToAddressId: input.shipToAddressId,
      orderType: input.orderType,
      paymentMethod: input.paymentMethod,
      orderDate: toDbDate(input.orderDate),
      expectedDeliveryDate: toDbDate(input.expectedDeliveryDate),
      priceIncludesVat: input.priceIncludesVat,
      isForeign: input.isForeign,
      shippingAddress: shipTo?.address ?? input.shippingAddress,
      billingAddress: customer.address,
      contactPerson: input.contactPerson,
      referredBy: input.referredBy,
      refCustomerPo: input.refCustomerPo,
      refCustomerPoDate: input.refCustomerPoDate ? toDbDate(input.refCustomerPoDate) : null,
      refCustomerPoAmount: input.refCustomerPoAmount,
      refInvoice: input.refInvoice,
      refProjectOutlet: input.refProjectOutlet,
      paymentTermDays: input.paymentTermDays,
      dueLimit: input.dueLimit,
      remarks: input.remarks,
      terms: input.terms,
      totalQty: totals.totalQty,
      itemsTotal: totals.itemsTotal,
      itemsBase: totals.itemsBase,
      vatAmount: totals.vatAmount,
      aitAmount: totals.aitAmount,
      discountAmount: totals.discountAmount,
      deliveryCharge: totals.deliveryCharge,
      unloadingCharge: totals.unloadingCharge,
      salesTotal: totals.salesTotal,
    },
    lines: lines.map((line, index) => {
      const item = itemById.get(line.itemId)!;
      const amounts = totals.lines[index];
      return {
        lineNo: index + 1,
        itemId: line.itemId,
        uom: item.uom,
        ...packingOf(item),
        mrp: item.mrp,
        qty: line.qty,
        unitPrice: line.unitPrice,
        discountPercent: line.discountPercent,
        vatPercent: line.vatPercent,
        aitPercent: line.aitPercent,
        grossAmount: amounts.grossAmount,
        lineTotal: amounts.lineTotal,
        baseAmount: amounts.baseAmount,
        vatAmount: amounts.vatAmount,
        aitAmount: amounts.aitAmount,
      };
    }),
  };
}

type Tx = Prisma.TransactionClient;

function logEvent(
  tx: Tx,
  orderId: string,
  actor: Actor,
  action: string,
  fromStatus: OrderStatus | null,
  toStatus: OrderStatus,
  remarks?: string | null,
) {
  return tx.salesOrderEvent.create({
    data: { orderId, action, fromStatus, toStatus, remarks: remarks ?? null, actorId: actor.id },
  });
}

/** A quotation goes back to Submitted when no live order references it any more. */
async function releaseQuotation(tx: Tx, quotationId: string | null, orderId: string) {
  if (!quotationId) return;
  const others = await tx.salesOrder.count({
    where: { quotationId, id: { not: orderId }, status: { not: "CANCELLED" } },
  });
  if (others === 0) await tx.salesQuotation.updateMany({ where: { id: quotationId, status: "ORDERED" }, data: { status: "SUBMITTED" } });
}

export async function createOrder(actor: Actor, raw: unknown): Promise<OrderDetail> {
  const input = orderInputSchema.parse(raw);
  const { businessUnitId, header, lines } = await prepare(actor, input);
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const hold = await holdReasonForInput(
    {
      businessUnitId,
      customerId: input.customerId,
      paymentMethod: input.paymentMethod,
      salesTotal: header.salesTotal,
    },
    today,
  );

  const created = await db().$transaction(async (tx) => {
    if (input.quotationId) {
      const { count } = await tx.salesQuotation.updateMany({
        where: { id: input.quotationId, status: "SUBMITTED" },
        data: { status: "ORDERED" },
      });
      if (count === 0) throw conflict("The quotation is no longer open. Reload it and try again.");
    }
    // e.g. "SO-1103261200001": SO- + Office code + YY + MM + 5-digit monthly serial.
    const number = await salesOrderNumber(tx, businessUnitId, input.officeId, input.orderDate);
    const order = await tx.salesOrder.create({
      data: {
        ...header,
        businessUnitId,
        quotationId: input.quotationId,
        number,
        // Created orders go directly to Multilayer Approval as "Pending" without a separate Submit step.
        status: "PENDING_APPROVAL",
        holdReason: hold?.reason ?? "APPROVAL_PIPELINE",
        submittedAt: now,
        createdBy: actor.id,
        updatedBy: actor.id,
        lines: { create: lines },
      },
      select: { id: true },
    });
    const remarks = [
      input.quotationId ? "Created from quotation." : null,
      hold?.message ?? "Sent to Multilayer Approval.",
    ]
      .filter(Boolean)
      .join(" ");
    await logEvent(tx, order.id, actor, "CREATED", null, "PENDING_APPROVAL", remarks);
    return order;
  });
  return getOrder(actor, created.id);
}

/** Explains why a guarded write matched no row. */
async function staleOrWrongStatus(id: string, allowed: readonly OrderStatus[], verb: string): Promise<never> {
  const current = await db().salesOrder.findUnique({ where: { id }, select: { status: true } });
  if (!current) throw notFound("Sales order");
  if (!allowed.includes(current.status)) {
    const label = current.status.toLowerCase().replace("_", " ");
    throw conflict(`An order that is ${label} cannot be ${verb}.`, { status: current.status });
  }
  throw conflict("Someone else changed this order. Reload it and try again.");
}

export async function updateOrder(actor: Actor, id: string, raw: unknown): Promise<OrderDetail> {
  const { version, data } = orderUpdateSchema.parse(raw);
  const existing = await loadOrder(actor, id);
  // Pending orders (including rejected ones) may be edited; editing returns them to Multilayer Approval.
  if (!EDITABLE_ORDER_STATUSES.includes(existing.status)) await staleOrWrongStatus(id, EDITABLE_ORDER_STATUSES, "edited");
  // The quotation link is fixed at creation.
  const { businessUnitId, header, lines } = await prepare(actor, { ...data, quotationId: existing.quotationId }, id);
  if (businessUnitId !== existing.businessUnitId) {
    throw badRequest("The office must stay in the same business unit. Create a new order instead.");
  }
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const hold = await holdReasonForInput(
    {
      id,
      businessUnitId,
      customerId: data.customerId,
      paymentMethod: data.paymentMethod,
      salesTotal: header.salesTotal,
    },
    today,
  );

  await db().$transaction(async (tx) => {
    // Only the status it was read in: an approval landing meanwhile makes this a stale edit.
    const { count } = await tx.salesOrder.updateMany({
      where: { id, status: existing.status, updatedAt: new Date(version) },
      data: {
        ...header,
        status: "PENDING_APPROVAL",
        holdReason: hold?.reason ?? "APPROVAL_PIPELINE",
        ...(existing.status === "DRAFT" ? { submittedAt: now } : {}),
        updatedBy: actor.id,
      },
    });
    if (count === 0) await staleOrWrongStatus(id, EDITABLE_ORDER_STATUSES, "edited");
    await tx.salesOrderLine.deleteMany({ where: { orderId: id } });
    await tx.salesOrderLine.createMany({ data: lines.map((line) => ({ ...line, orderId: id })) });
    if (existing.status === "PENDING_APPROVAL") {
      // What was approved so far was the old order: every stage approves the edited one again.
      await resetApproval(tx, "Sales Order", id);
      await logEvent(tx, id, actor, "UPDATED", "PENDING_APPROVAL", "PENDING_APPROVAL", "Edited while pending approval; approval starts over.");
    } else {
      await logEvent(tx, id, actor, "UPDATED", "DRAFT", "PENDING_APPROVAL", hold?.message ?? "Edited and sent to Multilayer Approval.");
    }
  });
  return getOrder(actor, id);
}

export async function deleteOrder(actor: Actor, id: string): Promise<void> {
  const existing = await loadOrder(actor, id);
  await db().$transaction(async (tx) => {
    const { count } = await tx.salesOrder.deleteMany({ where: { id, status: "DRAFT" } });
    if (count === 0) await staleOrWrongStatus(id, ["DRAFT"], "deleted");
    await releaseQuotation(tx, existing.quotationId, id);
  });
}

/** Credit rules for a sales order (cash orders are never held). */
async function holdReasonForInput(
  order: { id?: string; businessUnitId: string; customerId: string; paymentMethod: string; salesTotal: number },
  today: string,
): Promise<{ reason: HoldReason; message: string } | null> {
  if (order.paymentMethod === "CASH") return null;
  const customer = await db().customer.findUniqueOrThrow({ where: { id: order.customerId }, select: { creditLimit: true } });
  const [balances, openOrders] = await Promise.all([
    customerBalances({ businessUnitIds: [order.businessUnitId], asOf: toDbDate(today), customerIds: [order.customerId] }),
    openOrderValue(order.customerId, order.id),
  ]);
  const balance = balances.get(order.customerId);
  const outstanding = balance?.outstanding ?? 0;
  const limit = customer.creditLimit?.toNumber();
  const exposure = money(outstanding + openOrders + order.salesTotal);
  if (limit !== undefined && exposure > limit) {
    return {
      reason: "CREDIT_LIMIT_EXCEEDED",
      message: `Exposure ${exposure.toFixed(2)} (outstanding ${outstanding.toFixed(2)} + open orders ${openOrders.toFixed(2)} + this order) exceeds the credit limit ${limit.toFixed(2)}.`,
    };
  }
  if (balance && balance.overdue > 0) {
    return { reason: "OVERDUE_BALANCE", message: `Customer has ${balance.overdue.toFixed(2)} overdue.` };
  }
  return null;
}

/** Credit rules for a submitted order (cash orders are never held). */
function holdReasonFor(order: OrderRecord, today: string) {
  return holdReasonForInput(
    {
      id: order.id,
      businessUnitId: order.businessUnitId,
      customerId: order.customerId,
      paymentMethod: order.paymentMethod,
      salesTotal: order.salesTotal.toNumber(),
    },
    today,
  );
}

function requireApprover(actor: Actor) {
  if (!canOn(actor, "/sales/orders", "approve", "sales:approve")) {
    throw new AppError(403, "FORBIDDEN", "You do not have permission to approve sales orders.");
  }
}

export async function changeOrderStatus(actor: Actor, id: string, raw: unknown): Promise<OrderDetail> {
  const { action, version, remarks, today } = orderActionSchema.parse(raw);
  const order = await loadOrder(actor, id);
  const now = new Date();

  // Each case: allowed source statuses, the update, and the event(s) to log.
  const guarded = async (
    from: readonly OrderStatus[],
    verb: string,
    data: Prisma.SalesOrderUpdateManyMutationInput,
    events: { action: string; to: OrderStatus; remarks?: string | null }[],
    after?: (tx: Tx) => Promise<void>,
  ) => {
    await db().$transaction(async (tx) => {
      const { count } = await tx.salesOrder.updateMany({
        where: { id, status: { in: [...from] }, updatedAt: new Date(version) },
        data: { ...data, updatedBy: actor.id },
      });
      if (count === 0) await staleOrWrongStatus(id, from, verb);
      let fromStatus: OrderStatus = order.status;
      for (const event of events) {
        await logEvent(tx, id, actor, event.action, fromStatus, event.to, event.remarks);
        fromStatus = event.to;
      }
      await after?.(tx);
    });
  };

  switch (action) {
    case "submit": {
      if (order.status !== "DRAFT") await staleOrWrongStatus(id, ["DRAFT"], "submitted");
      const hold = await holdReasonFor(order, today);
      const note = (reason: string) => (remarks ? `${reason} ${remarks}` : reason);
      if (hold) {
        await guarded(["DRAFT"], "submitted", { status: "PENDING_APPROVAL", holdReason: hold.reason, submittedAt: now }, [
          { action: "SUBMITTED_FOR_APPROVAL", to: "PENDING_APPROVAL", remarks: note(hold.message) },
        ]);
      } else if (await hasApprovalPipeline(db(), "Sales Order", { businessUnitId: order.businessUnitId, amount: order.salesTotal.toNumber() })) {
        // A Sales Order pipeline (Configuration › Approval Setup) applies to every order, not only to held ones.
        await guarded(["DRAFT"], "submitted", { status: "PENDING_APPROVAL", holdReason: "APPROVAL_PIPELINE", submittedAt: now }, [
          { action: "SUBMITTED_FOR_APPROVAL", to: "PENDING_APPROVAL", remarks: note("Waiting for the Sales Order approval pipeline.") },
        ]);
      } else {
        const reason = order.paymentMethod === "CASH" ? "Cash order: approved automatically." : "Within credit limit: approved automatically.";
        await guarded(["DRAFT"], "submitted", { status: "APPROVED", holdReason: null, submittedAt: now, approvedAt: now }, [
          { action: "SUBMITTED", to: "APPROVED", remarks: note(reason) },
        ]);
      }
      break;
    }
    case "approve": {
      requireApprover(actor);
      // Multilayer approval: each pipeline stage approves in turn; the order is approved after the last one.
      const target = { feature: "Sales Order", documentId: id, businessUnitId: order.businessUnitId, amount: order.salesTotal.toNumber(), comment: remarks };
      await db().$transaction(async (tx) => {
        const { count } = await tx.salesOrder.updateMany({ where: { id, status: "PENDING_APPROVAL", updatedAt: new Date(version) }, data: { updatedBy: actor.id } });
        if (count === 0) await staleOrWrongStatus(id, ["PENDING_APPROVAL"], "approved");
        const gate = await recordApproval(tx, actor, target);
        if (gate.final) {
          await tx.salesOrder.update({ where: { id }, data: { status: "APPROVED", holdReason: null, approvedAt: now } });
          await logEvent(tx, id, actor, "APPROVED", order.status, "APPROVED", [approvalNote(gate), remarks].filter(Boolean).join(" ") || null);
        } else {
          await logEvent(tx, id, actor, "STAGE_APPROVED", order.status, "PENDING_APPROVAL", [approvalNote(gate), remarks].filter(Boolean).join(" ") || null);
        }
      });
      break;
    }
    case "clear": {
      // Approve & clear: every remaining stage at once (super approver), or the last open stage.
      requireApprover(actor);
      const target = { feature: "Sales Order", documentId: id, businessUnitId: order.businessUnitId, amount: order.salesTotal.toNumber(), comment: remarks };
      await db().$transaction(async (tx) => {
        const { count } = await tx.salesOrder.updateMany({ where: { id, status: "PENDING_APPROVAL", updatedAt: new Date(version) }, data: { updatedBy: actor.id } });
        if (count === 0) await staleOrWrongStatus(id, ["PENDING_APPROVAL"], "approved");
        const gate = await clearApproval(tx, actor, target);
        await tx.salesOrder.update({ where: { id }, data: { status: "APPROVED", holdReason: null, approvedAt: now } });
        const note = gate.stages > 1 ? `All ${gate.stages} approval stages cleared.` : null;
        await logEvent(tx, id, actor, "CLEARED", order.status, "APPROVED", [note, remarks].filter(Boolean).join(" ") || null);
      });
      break;
    }
    case "review":
      // A reviewer's note; the order stays pending.
      requireApprover(actor);
      if (!remarks) throw badRequest("Enter the review note.");
      await guarded(["PENDING_APPROVAL"], "reviewed", {}, [{ action: "REVIEWED", to: "PENDING_APPROVAL", remarks }]);
      break;
    case "reject":
      requireApprover(actor);
      if (!remarks) throw badRequest("Enter why the order is rejected.");
      await guarded(
        ["PENDING_APPROVAL"],
        "rejected",
        { status: "DRAFT", holdReason: null, submittedAt: null },
        [{ action: "REJECTED", to: "DRAFT", remarks }],
        (tx) => recordRejection(tx, actor, { feature: "Sales Order", documentId: id, businessUnitId: order.businessUnitId, comment: remarks }),
      );
      break;
    case "reverse": {
      // Managerium's Reverse: an approved, undelivered order goes back to Pending and is approved again.
      requireApprover(actor);
      if (order.lines.some((line) => line.deliveredQty.toNumber() > 0)) {
        throw conflict("Part of this order is delivered, so it cannot be reversed.");
      }
      await guarded(
        ["APPROVED"],
        "reversed",
        // Pending orders always carry a hold reason (DB check); a reversed one waits for approval again.
        { status: "PENDING_APPROVAL", holdReason: "APPROVAL_PIPELINE", approvedAt: null },
        [{ action: "REVERSED", to: "PENDING_APPROVAL", remarks: remarks ?? "Approval reversed." }],
        // The approval pipeline (if any) starts over from its first stage.
        (tx) => resetApproval(tx, "Sales Order", id),
      );
      break;
    }
    case "cancel": {
      if (!remarks) throw badRequest("Enter why the order is cancelled.");
      if (order.lines.some((line) => line.deliveredQty.toNumber() > 0)) {
        throw conflict("Part of this order is delivered. Close it instead of cancelling.");
      }
      await guarded(
        ["PENDING_APPROVAL", "APPROVED"],
        "cancelled",
        { status: "CANCELLED", holdReason: null, closedAt: now },
        [{ action: "CANCELLED", to: "CANCELLED", remarks }],
        (tx) => releaseQuotation(tx, order.quotationId, id),
      );
      break;
    }
    case "complete":
      if (!remarks) throw badRequest("Enter why the order is closed before full delivery.");
      await guarded(["APPROVED"], "closed", { status: "COMPLETED", closedAt: now }, [
        { action: "CLOSED", to: "COMPLETED", remarks },
      ]);
      break;
  }
  return getOrder(actor, id);
}
