import type { Prisma } from "@/generated/prisma/client";
import { AppError, badRequest, conflict, notFound } from "@/lib/api/errors";
import { assertCompanyAccess, canOn, canSeeOffice, type Actor } from "@/lib/auth/actor";
import { approvalOutlook, currentApproverIds, featureAliases, hasApprovalPipeline, recordApproval, recordRejection, resetApproval, waitingStages } from "@/lib/approval/engine";
import { createPendingCollectionVoucher, dropPendingVoucher, postPendingVoucher } from "@/lib/accounting/posting.service";
import { db } from "@/lib/prisma/client";
import { money } from "../../dashboard/lib/aggregate";
import { fromDbDate, toDbDate } from "../../lib/dates";
import { assertBusinessUnitAccess, assertCustomerInArea, customerInArea, customersInArea, requireOffice, scopedBusinessUnitIds, officeFilter } from "../../lib/scope";
import { officeDocumentNumber } from "../../lib/sequence";
import { userNames } from "../../lib/users";
import {
  adjustAdvanceSchema,
  advanceVoucherSchema,
  approveCollectionSchema,
  billInputSchema,
  cancelSchema,
  collectionInputSchema,
  collectionListQuerySchema,
  dueCollectionSchema,
  dueInvoiceQuerySchema,
  dueQuerySchema,
  rejectCollectionSchema,
  updateAdvanceSchema,
  type AllocationRow,
  type BillDetail,
  type BillRow,
  type CollectionDetail,
  type CollectionList,
  type CollectionRow,
  type CollectionWallet,
  type DueInvoice,
  type DueListRow,
  type GlAccountOption,
  type LedgerRow,
} from "../schemas/collection.schema";

/** Rows a list returns. */
export const COLLECTION_LIST_LIMIT = 2000;
const DAY_MS = 24 * 60 * 60 * 1000;

type Tx = Prisma.TransactionClient;
type Client = Tx | ReturnType<typeof db>;

const num = (value: Prisma.Decimal | null | undefined) => (value ? value.toNumber() : 0);
const LIVE = "SUBMITTED" as const;
/** An advance waiting for approval: not in the customer's ledger yet. */
const PENDING = "DRAFT" as const;
/** Configuration Ã¢â‚¬Âº Approval Setup feature that advance collections go through. */
export const ADVANCE_APPROVAL_FEATURE = "Sales Collection";

/** An advance waits for approval when the Sales Collection pipeline applies to it; otherwise it counts at once. */
async function advanceStatus(tx: Tx, businessUnitId: string, amount: number) {
  return (await hasApprovalPipeline(tx, ADVANCE_APPROVAL_FEATURE, { businessUnitId, amount })) ? PENDING : LIVE;
}

function dateRange(from?: string, to?: string) {
  if (!from && !to) return undefined;
  return { ...(from ? { gte: toDbDate(from) } : {}), ...(to ? { lte: toDbDate(to) } : {}) };
}

function requireApprover(actor: Actor) {
  if (!canOn(actor, "/sales/collections", "approve", "sales:approve")) {
    throw new AppError(403, "FORBIDDEN", "You do not have permission to cancel collections.");
  }
}

/** Serialises collections, advance adjustments and bills of one customer. */
async function lockCustomer(tx: Tx, customerId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`collect:${customerId}`}))`;
}

/**
 * On a Bank Receive advance the Narration holds the bank's transaction ID, and one bank
 * account never has two transactions with the same ID: stops a second collection with that
 * ID on that account (case ignored; cancelled / rejected ones do not count). Takes a lock on
 * account + ID so two saves at the same moment cannot both pass.
 */
async function assertTransactionIdUnused(
  tx: Tx,
  input: { voucherType: string | null; cashAccountId: string | null; narration: string | null },
  exceptId?: string,
) {
  const transactionId = input.narration?.trim();
  if (input.voucherType !== "BANK_RECEIVE" || !input.cashAccountId || !transactionId) return;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`txn:${input.cashAccountId}:${transactionId.toLowerCase()}`}))`;
  const taken = await tx.salesCollection.findFirst({
    where: {
      cashAccountId: input.cashAccountId,
      narration: { equals: transactionId, mode: "insensitive" },
      status: { not: "CANCELLED" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { number: true },
  });
  if (taken) {
    throw conflict(`Transaction ID "${transactionId}" is already used on this bank account (collection ${taken.number}). One bank account cannot have the same transaction twice.`);
  }
}

// Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ Invoice dues Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬

const dueSelect = {
  id: true,
  number: true,
  challanNo: true,
  deliveryDate: true,
  dueDate: true,
  totalAmount: true,
  customerId: true,
  officeId: true,
  office: { select: { name: true } },
  salesPerson: { select: { name: true } },
  customer: { select: { code: true, name: true } },
  exchangeReturn: { select: { status: true, totalAmount: true } },
  returns: { where: { status: LIVE }, select: { totalAmount: true } },
  allocations: { where: { collection: { status: LIVE } }, select: { amount: true } },
  billLines: { where: { bill: { status: LIVE } }, select: { bill: { select: { id: true, number: true } } } },
} satisfies Prisma.SalesDeliverySelect;

/**
 * What is still owed on each invoice: its total less approved returns (and
 * goods taken back on an exchange) less collections applied to it.
 */
async function invoiceDues(client: Client, where: Prisma.SalesDeliveryWhereInput, asOf: string): Promise<DueInvoice[]> {
  const asOfTime = toDbDate(asOf).getTime();
  const rows = await client.salesDelivery.findMany({
    where: { ...where, status: LIVE },
    select: dueSelect,
    orderBy: [{ deliveryDate: "asc" }, { number: "asc" }],
    take: COLLECTION_LIST_LIMIT,
  });
  return rows.map((row) => {
    const totalAmount = num(row.totalAmount);
    const returnedAmount = money(
      (row.exchangeReturn?.status === LIVE ? num(row.exchangeReturn.totalAmount) : 0) + row.returns.reduce((sum, item) => sum + num(item.totalAmount), 0),
    );
    const collectedAmount = money(row.allocations.reduce((sum, item) => sum + num(item.amount), 0));
    const bill = row.billLines[0]?.bill ?? null;
    return {
      deliveryId: row.id,
      number: row.number,
      challanNo: row.challanNo,
      deliveryDate: fromDbDate(row.deliveryDate),
      dueDate: fromDbDate(row.dueDate),
      overdueDays: Math.max(0, Math.round((asOfTime - row.dueDate.getTime()) / DAY_MS)),
      officeId: row.officeId ?? "",
      officeName: row.office?.name ?? "",
      customerId: row.customerId,
      customerCode: row.customer.code,
      customerName: row.customer.name,
      salesPersonName: row.salesPerson?.name ?? null,
      totalAmount,
      returnedAmount,
      collectedAmount,
      due: money(Math.max(0, totalAmount - returnedAmount - collectedAmount)),
      billId: bill?.id ?? null,
      billNumber: bill?.number ?? null,
    };
  });
}

/** Signed ledger balance and unapplied money of each customer. */
async function ledgers(unitIds: string[], customerIds?: string[]) {
  const scope = { businessUnitId: { in: unitIds }, status: LIVE, ...(customerIds ? { customerId: { in: customerIds } } : {}) };
  const [delivered, returned, collected, applied] = await Promise.all([
    db().salesDelivery.groupBy({ by: ["customerId"], where: scope, _sum: { totalAmount: true } }),
    db().salesReturn.groupBy({ by: ["customerId"], where: scope, _sum: { totalAmount: true } }),
    db().salesCollection.groupBy({ by: ["customerId"], where: scope, _sum: { amount: true } }),
    db().salesCollectionAllocation.findMany({ where: { collection: scope }, select: { amount: true, collection: { select: { customerId: true } } } }),
  ]);
  const result = new Map<string, { ledger: number; advance: number }>();
  const entry = (id: string) => {
    let value = result.get(id);
    if (!value) result.set(id, (value = { ledger: 0, advance: 0 }));
    return value;
  };
  for (const row of delivered) entry(row.customerId).ledger += num(row._sum.totalAmount);
  for (const row of returned) entry(row.customerId).ledger -= num(row._sum.totalAmount);
  for (const row of collected) {
    entry(row.customerId).ledger -= num(row._sum.amount);
    entry(row.customerId).advance += num(row._sum.amount);
  }
  for (const row of applied) entry(row.collection.customerId).advance -= num(row.amount);
  for (const value of result.values()) {
    value.ledger = money(value.ledger);
    value.advance = money(Math.max(0, value.advance));
  }
  return result;
}

// Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ Reads Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬

/** Due List: one row per customer with something owed. */
export async function listDue(actor: Actor, raw: unknown): Promise<DueListRow[]> {
  const query = dueQuerySchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const dues = (await invoiceDues(db(), { businessUnitId: { in: unitIds }, ...officeFilter(actor, query.officeId), ...(await customerInArea(actor)) }, query.asOf)).filter((row) => row.due > 0);
  const byCustomer = new Map<string, DueInvoice[]>();
  for (const row of dues) byCustomer.set(row.customerId, [...(byCustomer.get(row.customerId) ?? []), row]);
  const ids = [...byCustomer.keys()];
  const [customers, balances] = await Promise.all([
    db().customer.findMany({
      where: { id: { in: ids } },
      select: { id: true, code: true, name: true, customerGroup: { select: { name: true } }, territory: { select: { name: true } }, salesPerson: { select: { name: true } } },
    }),
    ledgers(unitIds, ids),
  ]);
  return customers
    .map((customer) => {
      const rows = byCustomer.get(customer.id)!;
      return {
        customerId: customer.id,
        customerCode: customer.code,
        customerName: customer.name,
        customerGroup: customer.customerGroup?.name ?? null,
        territory: customer.territory?.name ?? null,
        salesPersonName: customer.salesPerson?.name ?? null,
        invoices: rows.length,
        due: money(rows.reduce((sum, row) => sum + row.due, 0)),
        overdue: money(rows.filter((row) => row.overdueDays > 0).reduce((sum, row) => sum + row.due, 0)),
        advance: balances.get(customer.id)?.advance ?? 0,
        ledger: balances.get(customer.id)?.ledger ?? 0,
      };
    })
    .sort((a, b) => b.due - a.due);
}

/** Due Invoice Report (and the invoices a collection or bill can pick from). */
export async function listDueInvoices(actor: Actor, raw: unknown): Promise<DueInvoice[]> {
  const query = dueInvoiceQuerySchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const range = dateRange(query.from, query.to);
  const rows = await invoiceDues(
    db(),
    {
      businessUnitId: { in: unitIds },
      ...(await customerInArea(actor)),
      officeId: officeFilter(actor, query.officeId).officeId ?? { not: null },
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.salesPersonId ? { salesPersonId: query.salesPersonId } : {}),
      ...(range ? { deliveryDate: range } : {}),
    },
    query.asOf,
  );
  return rows.filter((row) => row.due > 0 && (!query.notSubmitted || row.billId === null));
}

/** Customer Sales vs Ledger Balance. */
export async function listLedger(actor: Actor, raw: unknown): Promise<LedgerRow[]> {
  const query = dueQuerySchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const [dues, balances] = await Promise.all([
    invoiceDues(db(), { businessUnitId: { in: unitIds }, ...officeFilter(actor, query.officeId), ...(await customerInArea(actor)) }, query.asOf),
    ledgers(unitIds),
  ]);
  const salesDue = new Map<string, number>();
  for (const row of dues) salesDue.set(row.customerId, (salesDue.get(row.customerId) ?? 0) + row.due);
  const ids = [...new Set([...salesDue.keys(), ...balances.keys()])];
  const customers = await db().customer.findMany({
    where: { id: { in: ids }, AND: [await customersInArea(actor)], ...(query.officeId ? { deliveries: { some: { officeId: query.officeId } } } : {}) },
    select: { id: true, code: true, name: true, customerGroup: { select: { name: true } } },
    orderBy: { code: "asc" },
  });
  return customers
    .map((customer) => {
      const due = money(salesDue.get(customer.id) ?? 0);
      const ledger = balances.get(customer.id)?.ledger ?? 0;
      return { customerId: customer.id, customerCode: customer.code, customerName: customer.name, customerGroup: customer.customerGroup?.name ?? null, salesDue: due, ledger, diff: money(due - ledger) };
    })
    .filter((row) => row.salesDue !== 0 || row.ledger !== 0);
}

const billInclude = {
  businessUnit: { select: { companyId: true, company: { select: { name: true } } } },
  office: { select: { name: true, address: true } },
  customer: { select: { code: true, name: true, phone: true, billingContactNo: true, address: true } },
  lines: { include: { delivery: { select: { id: true, number: true, challanNo: true, deliveryDate: true, dueDate: true, totalAmount: true } } } },
} satisfies Prisma.SalesBillInclude;
type BillRecord = Prisma.SalesBillGetPayload<{ include: typeof billInclude }>;

async function billRows(records: BillRecord[], asOf: string): Promise<{ record: BillRecord; row: BillRow; dues: Map<string, number> }[]> {
  const ids = [...new Set(records.flatMap((record) => record.lines.map((line) => line.deliveryId)))];
  const dues = new Map((await invoiceDues(db(), { id: { in: ids } }, asOf)).map((row) => [row.deliveryId, row.due]));
  return records.map((record) => {
    const billAmount = num(record.totalAmount);
    const due = money(record.lines.reduce((sum, line) => sum + (dues.get(line.deliveryId) ?? 0), 0));
    return {
      record,
      dues,
      row: {
        id: record.id,
        number: record.number,
        billDate: fromDbDate(record.billDate),
        status: record.status === "CANCELLED" ? "CANCELLED" : "SUBMITTED",
        officeName: record.office.name,
        customerId: record.customerId,
        customerCode: record.customer.code,
        customerName: record.customer.name,
        invoices: record.lines.length,
        billAmount,
        due,
        collected: money(Math.max(0, billAmount - due)),
        updatedAt: record.updatedAt.toISOString(),
      },
    };
  });
}

/** Due Bill: live bills that still have something owed. */
export async function listBills(actor: Actor, raw: unknown): Promise<BillRow[]> {
  const query = dueQuerySchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const records = await db().salesBill.findMany({
    where: { businessUnitId: { in: unitIds }, status: LIVE, ...officeFilter(actor, query.officeId), ...(await customerInArea(actor)) },
    include: billInclude,
    orderBy: [{ billDate: "desc" }, { number: "desc" }],
    take: COLLECTION_LIST_LIMIT,
  });
  return (await billRows(records, query.asOf)).map(({ row }) => row).filter((row) => row.due > 0);
}

export async function getBill(actor: Actor, id: string, asOf: string): Promise<BillDetail> {
  const record = await db().salesBill.findUnique({ where: { id }, include: billInclude });
  if (!record) throw notFound("Bill");
  assertCompanyAccess(actor, record.businessUnit.companyId, "Bill");
  await assertBusinessUnitAccess(actor, record.businessUnitId, "Bill");
  await assertCustomerInArea(actor, record.customerId, "Bill");
  if (!canSeeOffice(actor, record.officeId)) throw notFound("Bill");
  const [{ row, dues }] = await billRows([record], asOf);
  const nameOf = await userNames([record.createdBy, record.cancelledBy]);
  return {
    ...row,
    billType: record.billType as BillDetail["billType"],
    terms: record.terms,
    businessUnitId: record.businessUnitId,
    companyName: record.businessUnit.company.name,
    officeId: record.officeId,
    officeAddress: record.office.address,
    customerPhone: record.customer.billingContactNo ?? record.customer.phone,
    customerAddress: record.customer.address,
    remarks: record.remarks,
    createdBy: nameOf(record.createdBy),
    createdAt: record.createdAt.toISOString(),
    cancelledBy: nameOf(record.cancelledBy),
    cancelledAt: record.cancelledAt?.toISOString() ?? null,
    cancelReason: record.cancelReason,
    lines: record.lines
      .map((line) => ({
        deliveryId: line.deliveryId,
        invoiceNumber: line.delivery.number,
        challanNo: line.delivery.challanNo,
        challanManual: line.challanManual,
        grnNumber: line.grnNumber,
        submissionDate: line.submissionDate ? fromDbDate(line.submissionDate) : null,
        invoiceDate: fromDbDate(line.delivery.deliveryDate),
        dueDate: fromDbDate(line.delivery.dueDate),
        invoiceAmount: num(line.delivery.totalAmount),
        billedAmount: num(line.amount),
        due: dues.get(line.deliveryId) ?? 0,
      }))
      .sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.invoiceNumber.localeCompare(b.invoiceNumber)),
  };
}

const collectionInclude = {
  businessUnit: { select: { companyId: true, company: { select: { name: true } } } },
  office: { select: { name: true, address: true } },
  customer: { select: { code: true, name: true, phone: true, billingContactNo: true, address: true } },
  salesPerson: { select: { name: true } },
  allocations: { include: { delivery: { select: { number: true, deliveryDate: true, totalAmount: true } } } },
  adjustAccount: { select: { code: true, name: true } },
  cashAccount: { select: { code: true, name: true } },
  salesOrder: { select: { number: true } },
  employee: { select: { name: true } },
  attachments: { select: { id: true, originalName: true, mimeType: true, size: true, createdAt: true }, orderBy: { createdAt: "asc" } },
  deductions: { include: { account: { select: { code: true, name: true } } } },
} satisfies Prisma.SalesCollectionInclude;
type CollectionRecord = Prisma.SalesCollectionGetPayload<{ include: typeof collectionInclude }>;

function toRow(record: CollectionRecord): CollectionRow {
  const amount = num(record.amount);
  const allocated = money(record.allocations.reduce((sum, item) => sum + num(item.amount), 0));
  return {
    id: record.id,
    number: record.number,
    kind: record.kind,
    status: record.status,
    collectionDate: fromDbDate(record.collectionDate),
    officeName: record.office?.name ?? null,
    customerId: record.customerId,
    customerCode: record.customer.code,
    customerName: record.customer.name,
    method: record.method,
    reference: record.reference,
    bankName: record.bankName,
    salesPersonName: record.salesPerson?.name ?? null,
    employeeName: record.employee?.name ?? null,
    attachments: record.attachments.map((file) => ({ ...file, createdAt: file.createdAt.toISOString() })),
    amount,
    allocated,
    unallocated: money(Math.max(0, amount - allocated)),
    invoices: record.allocations.length,
    onDelivery: record.deliveryId !== null,
    waitingStage: null,
    canModify: false,
    updatedAt: record.updatedAt.toISOString(),
  };
}

/** Pending advances among `ids` that someone has already approved at some stage. */
async function approvalStarted(client: Client, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const acted = await client.documentApproval.findMany({
    where: { feature: { in: featureAliases(ADVANCE_APPROVAL_FEATURE) }, documentId: { in: ids }, OR: [{ status: { not: "PENDING" } }, { approvedUserIds: { isEmpty: false } }] },
    select: { documentId: true },
  });
  return new Set(acted.map((row) => row.documentId));
}

/** Its creator (or the master account) may edit an advance until the first approval. */
const mayModify = (actor: Actor, record: { kind: string; status: string; createdBy: string | null }, started: boolean) =>
  record.kind === "ADVANCE" && record.status === PENDING && !started && (actor.isMaster || record.createdBy === actor.id) && canOn(actor, "/sales/collections", "create", "sales:write");

/** Collected Invoice (kind INVOICE) and Advance Collection (kind ADVANCE) tabs. */
export async function listCollections(actor: Actor, raw: unknown): Promise<CollectionList> {
  const query = collectionListQuerySchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const range = dateRange(query.from, query.to);
  const where: Prisma.SalesCollectionWhereInput = {
    businessUnitId: { in: unitIds },
    ...(await customerInArea(actor)),
    kind: query.kind,
    // Advances waiting for approval are listed (marked) with the live ones.
    status: query.cancelled ? "CANCELLED" : query.kind === "ADVANCE" ? { in: [LIVE, PENDING] } : LIVE,
    ...officeFilter(actor, query.officeId),
    ...(query.customerId ? { customerId: query.customerId } : {}),
    ...(query.salesPersonId ? { salesPersonId: query.salesPersonId } : {}),
    ...(range ? { collectionDate: range } : {}),
  };
  const [records, aggregate] = await Promise.all([
    db().salesCollection.findMany({ where, include: collectionInclude, orderBy: [{ collectionDate: "desc" }, { number: "desc" }], take: COLLECTION_LIST_LIMIT }),
    db().salesCollection.aggregate({ where, _sum: { amount: true }, _count: true }),
  ]);
  const allocations: AllocationRow[] = records.flatMap((record) =>
    record.allocations.map((item) => ({
      collectionId: record.id,
      collectionNumber: record.number,
      collectionDate: fromDbDate(record.collectionDate),
      deliveryId: item.deliveryId,
      invoiceNumber: item.delivery.number,
      invoiceDate: fromDbDate(item.delivery.deliveryDate),
      customerName: record.customer.name,
      amount: num(item.amount),
    })),
  );
  const pending = records.filter((record) => record.status === PENDING);
  const stages = pending.length
    ? await waitingStages(
        ADVANCE_APPROVAL_FEATURE,
        pending.map((record) => ({ documentId: record.id, businessUnitId: record.businessUnitId, amount: num(record.amount) })),
      )
    : new Map();
  const started = await approvalStarted(db(), pending.map((record) => record.id));
  const rows = records.map((record) => ({
    ...toRow(record),
    waitingStage: record.status === PENDING ? (stages.get(record.id)?.stageName ?? "Approval") : null,
    canModify: mayModify(actor, record, started.has(record.id)),
  }));
  return { rows, allocations, totalCount: aggregate._count, totalAmount: num(aggregate._sum.amount) };
}

async function loadCollection(actor: Actor, id: string): Promise<CollectionRecord> {
  const record = await db().salesCollection.findUnique({ where: { id }, include: collectionInclude });
  if (!record) throw notFound("Collection");
  assertCompanyAccess(actor, record.businessUnit.companyId, "Collection");
  await assertBusinessUnitAccess(actor, record.businessUnitId, "Collection");
  await assertCustomerInArea(actor, record.customerId, "Collection");
  if (!canSeeOffice(actor, record.officeId)) throw notFound("Collection");
  return record;
}

export async function getCollection(actor: Actor, id: string): Promise<CollectionDetail> {
  const record = await loadCollection(actor, id);
  const target = { feature: ADVANCE_APPROVAL_FEATURE, documentId: record.id, businessUnitId: record.businessUnitId, amount: num(record.amount) };
  const [nameOf, approval, approvers, started] = await Promise.all([
    userNames([record.createdBy, record.cancelledBy]),
    record.kind === "ADVANCE" ? approvalOutlook(target) : Promise.resolve([]),
    record.status === PENDING ? currentApproverIds(target) : Promise.resolve([] as string[]),
    record.status === PENDING ? approvalStarted(db(), [record.id]) : Promise.resolve(new Set<string>()),
  ]);
  const canDecide =
    record.status === PENDING && canOn(actor, "/sales/collections", "approve", "sales:approve") && (actor.isMaster || approvers === null || approvers.includes(actor.id));
  const account = (value: { code: string; name: string } | null) => (value ? `${value.code} - ${value.name}` : null);
  return {
    ...toRow(record),
    canModify: mayModify(actor, record, started.has(record.id)),
    moneyReceiptNo: record.moneyReceiptNo,
    cashType: record.cashType,
    adjustAccount: account(record.adjustAccount),
    voucherType: (record.voucherType as CollectionDetail["voucherType"]) ?? null,
    cashAccount: account(record.cashAccount),
    cashAccountId: record.cashAccountId,
    adjustAccountId: record.adjustAccountId,
    employeeId: record.employeeId,
    cashRemarks: record.cashRemarks,
    project: record.project,
    narration: record.narration,
    controlAmount: record.controlAmount ? num(record.controlAmount) : null,
    adjustmentAmount: num(record.adjustmentAmount),
    salesOrderId: record.salesOrderId,
    salesOrderNumber: record.salesOrder?.number ?? null,
    employeeName: record.employee?.name ?? null,
    deductionAmount: num(record.deductionAmount),
    deductions: record.deductions.map((row) => ({ id: row.id, expense: row.expense, account: account(row.account)!, amount: num(row.amount) })),
    businessUnitId: record.businessUnitId,
    companyName: record.businessUnit.company.name,
    officeId: record.officeId,
    officeAddress: record.office?.address ?? null,
    customerPhone: record.customer.billingContactNo ?? record.customer.phone,
    customerAddress: record.customer.address,
    deliveryId: record.deliveryId,
    remarks: record.remarks,
    createdBy: nameOf(record.createdBy),
    createdAt: record.createdAt.toISOString(),
    cancelledBy: nameOf(record.cancelledBy),
    cancelledAt: record.cancelledAt?.toISOString() ?? null,
    cancelReason: record.cancelReason,
    allocations: record.allocations
      .map((item) => ({
        deliveryId: item.deliveryId,
        invoiceNumber: item.delivery.number,
        invoiceDate: fromDbDate(item.delivery.deliveryDate),
        invoiceAmount: num(item.delivery.totalAmount),
        amount: num(item.amount),
      }))
      .sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.invoiceNumber.localeCompare(b.invoiceNumber)),
    approval: approval.map((stage) => ({
      stageNo: stage.stageNo,
      name: stage.name,
      status: stage.status,
      approverNames: stage.approverNames,
      actedBy: stage.actedBy,
      actedAt: stage.actedAt,
      comment: stage.comment,
    })),
    canDecide,
  };
}

// Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬ Writes Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬Ã¢â€â‚¬

/** Checks each amount against what is still owed on that invoice of the customer. */
async function assertPayable(tx: Tx, customerId: string, rows: { deliveryId: string; amount: number }[], asOf: string) {
  const dues = new Map((await invoiceDues(tx, { id: { in: rows.map((row) => row.deliveryId) }, customerId }, asOf)).map((row) => [row.deliveryId, row]));
  for (const row of rows) {
    const invoice = dues.get(row.deliveryId);
    if (!invoice) throw badRequest("An invoice does not belong to this customer or was deleted.");
    if (row.amount > invoice.due + 1e-9) throw conflict(`${invoice.number}: only ${invoice.due.toFixed(2)} is due.`);
  }
}

async function requireParty(actor: Actor, input: { officeId: string; customerId: string; salesPersonId: string | null }) {
  const office = await requireOffice(actor, input.officeId);
  const customer = await db().customer.findFirst({ where: { id: input.customerId, businessUnitId: office.businessUnitId }, select: { id: true } });
  if (!customer) throw badRequest("Customer does not belong to the office's business unit.");
  await assertCustomerInArea(actor, input.customerId);
  if (input.salesPersonId) {
    const person = await db().salesPerson.findFirst({ where: { id: input.salesPersonId, businessUnitId: office.businessUnitId } });
    if (!person) throw badRequest("Collect By does not belong to the office's business unit.");
  }
  return office;
}

/** Collection By Invoice (applied to invoices) or an Advance (on account). */
export async function createCollection(actor: Actor, raw: unknown): Promise<CollectionDetail> {
  const input = collectionInputSchema.parse(raw);
  const office = await requireParty(actor, input);
  const id = await db().$transaction(async (tx) => {
    await lockCustomer(tx, input.customerId);
    if (input.kind === "INVOICE") await assertPayable(tx, input.customerId, input.allocations, input.collectionDate);
    const created = await tx.salesCollection.create({
      data: {
        businessUnitId: office.businessUnitId,
        number: await officeDocumentNumber(tx, { businessUnitId: office.businessUnitId, officeId: office.id, docType: "SALES_COLLECTION", prefix: "CR-", date: input.collectionDate }),
        kind: input.kind,
        officeId: office.id,
        customerId: input.customerId,
        salesPersonId: input.salesPersonId,
        collectionDate: toDbDate(input.collectionDate),
        method: input.method,
        amount: input.amount,
        reference: input.reference,
        bankName: input.bankName,
        remarks: input.remarks,
        status: input.kind === "ADVANCE" ? await advanceStatus(tx, office.businessUnitId, input.amount) : LIVE,
        createdBy: actor.id,
        ...(input.kind === "INVOICE" ? { allocations: { create: input.allocations } } : {}),
      },
      select: { id: true, status: true },
    });
    if (created.status === PENDING) await pendingVoucher(tx, created.id, actor);
    return created.id;
  });
  return getCollection(actor, id);
}

/** Leaf GL accounts (Cash Account, Adjust With GL, bank deduction heads). */
export async function listGlAccounts(): Promise<GlAccountOption[]> {
  const rows = await db().account.findMany({
    where: { isGroup: false, status: "ACTIVE" },
    select: { id: true, code: true, name: true, accountType: true },
    orderBy: { code: "asc" },
  });
  return rows;
}

async function requireAccounts(client: Client, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return;
  const found = await client.account.count({ where: { id: { in: wanted }, isGroup: false } });
  if (found !== wanted.length) throw badRequest("Select an active GL account (not a group).");
}

async function requireCustomers(client: Client, businessUnitId: string, customerIds: string[]) {
  const found = await client.customer.count({ where: { id: { in: customerIds }, businessUnitId } });
  if (found !== new Set(customerIds).size) throw badRequest("A customer does not belong to the office's business unit.");
}

/**
 * Due Collection: settles invoices of one or more customers at once (one money receipt
 * per customer). Bank deductions are kept on the first receipt.
 */
export async function createDueCollection(actor: Actor, raw: unknown): Promise<{ id: string; number: string }[]> {
  const input = dueCollectionSchema.parse(raw);
  const office = await requireOffice(actor, input.officeId);
  await requireCustomers(db(), office.businessUnitId, input.rows.map((row) => row.customerId));
  for (const customerId of new Set(input.rows.map((row) => row.customerId))) await assertCustomerInArea(actor, customerId);
  if (input.salesPersonId) {
    const person = await db().salesPerson.findFirst({ where: { id: input.salesPersonId, businessUnitId: office.businessUnitId } });
    if (!person) throw badRequest("Collect By does not belong to the office's business unit.");
  }
  // Wallet Setup: the wallet names the receipt and gives its bank account's GL.
  if (input.walletId) {
    const wallet = await db().salesWallet.findFirst({
      where: { id: input.walletId, businessUnitId: office.businessUnitId, isActive: true, OR: [{ officeId: null }, { officeId: office.id }] },
      select: { name: true, isReferenceRequired: true, bankAccount: { select: { glAccountId: true } } },
    });
    if (!wallet) throw badRequest("The wallet is not active for this office.");
    if (wallet.isReferenceRequired && !input.reference) throw badRequest(`Enter the transaction / reference no for ${wallet.name}.`);
    input.bankName = wallet.name;
    input.adjustAccountId ??= wallet.bankAccount?.glAccountId ?? null;
  }
  await requireAccounts(db(), [input.adjustAccountId, ...input.deductions.map((row) => row.accountId)]);
  const deductionAmount = money(input.deductions.reduce((sum, row) => sum + row.amount, 0));

  return db().$transaction(async (tx) => {
    const created: { id: string; number: string }[] = [];
    for (const [index, row] of input.rows.entries()) {
      await lockCustomer(tx, row.customerId);
      await assertPayable(tx, row.customerId, row.allocations, input.collectionDate);
      const first = index === 0;
      const record = await tx.salesCollection.create({
        data: {
          businessUnitId: office.businessUnitId,
          number: await officeDocumentNumber(tx, { businessUnitId: office.businessUnitId, officeId: office.id, docType: "SALES_COLLECTION", prefix: "CR-", date: input.collectionDate }),
          kind: "INVOICE",
          officeId: office.id,
          customerId: row.customerId,
          salesPersonId: input.salesPersonId,
          collectionDate: toDbDate(input.collectionDate),
          method: input.method,
          amount: money(row.allocations.reduce((sum, item) => sum + item.amount, 0)),
          reference: input.reference ?? input.moneyReceiptNo,
          bankName: input.bankName,
          moneyReceiptNo: input.moneyReceiptNo,
          cashType: input.cashType,
          adjustAccountId: input.adjustAccountId,
          remarks: input.remarks,
          status: LIVE,
          createdBy: actor.id,
          deductionAmount: first ? deductionAmount : 0,
          allocations: { create: row.allocations },
          ...(first && input.deductions.length ? { deductions: { create: input.deductions } } : {}),
        },
        select: { id: true, number: true },
      });
      created.push(record);
    }
    return created;
  });
}

/** Advance Collection voucher: one advance receipt per row. */
export async function createAdvanceVoucher(actor: Actor, raw: unknown): Promise<{ id: string; number: string; status: string }[]> {
  const input = advanceVoucherSchema.parse(raw);
  const office = await requireOffice(actor, input.officeId);
  await requireCustomers(db(), office.businessUnitId, input.rows.map((row) => row.customerId));
  for (const customerId of new Set(input.rows.map((row) => row.customerId))) await assertCustomerInArea(actor, customerId);
  await requireAccounts(db(), [input.cashAccountId, input.adjustAccountId]);
  if (input.employeeId) {
    const employee = await db().employee.findFirst({ where: { id: input.employeeId, isActive: true, office: { businessUnitId: office.businessUnitId } }, select: { id: true } });
    if (!employee) throw badRequest("Employee must be an active employee of this business unit.");
  }
  for (const row of input.rows) {
    if (!row.salesOrderId) continue;
    const order = await db().salesOrder.findFirst({ where: { id: row.salesOrderId, customerId: row.customerId, status: { not: "CANCELLED" } }, select: { id: true } });
    if (!order) throw badRequest("The SO No does not belong to that partner.");
  }

  return db().$transaction(async (tx) => {
    // The voucher's rows are one bank transaction: checked once, against earlier collections.
    await assertTransactionIdUnused(tx, input);
    const created: { id: string; number: string; status: string }[] = [];
    for (const row of input.rows) {
      await lockCustomer(tx, row.customerId);
      const record = await tx.salesCollection.create({
        data: {
          businessUnitId: office.businessUnitId,
          number: await officeDocumentNumber(tx, { businessUnitId: office.businessUnitId, officeId: office.id, docType: "SALES_COLLECTION", prefix: "CR-", date: input.collectionDate }),
          kind: "ADVANCE",
          officeId: office.id,
          customerId: row.customerId,
          collectionDate: toDbDate(input.collectionDate),
          method: input.voucherType === "BANK_RECEIVE" ? "BANK" : "CASH",
          amount: row.amount,
          remarks: row.remarks,
          voucherType: input.voucherType,
          cashAccountId: input.cashAccountId,
          cashRemarks: input.cashRemarks,
          adjustAccountId: input.adjustAccountId,
          project: input.project,
          narration: input.narration,
          controlAmount: input.controlAmount,
          adjustmentAmount: row.adjustmentAmount,
          salesOrderId: row.salesOrderId,
          employeeId: input.employeeId,
          status: await advanceStatus(tx, office.businessUnitId, row.amount),
          createdBy: actor.id,
        },
        select: { id: true, number: true, status: true },
      });
      if (record.status === PENDING) await pendingVoucher(tx, record.id, actor);
      created.push(record);
    }
    return created;
  });
}

/** Applies (part of) an advance to due invoices. */
export async function adjustAdvance(actor: Actor, id: string, raw: unknown): Promise<CollectionDetail> {
  const { version, allocations } = adjustAdvanceSchema.parse(raw);
  const existing = await loadCollection(actor, id);
  if (existing.kind !== "ADVANCE") throw conflict("Only advance collections are adjusted against invoices.");
  await db().$transaction(async (tx) => {
    const { count } = await tx.salesCollection.updateMany({ where: { id, status: LIVE, updatedAt: new Date(version) }, data: { updatedAt: new Date() } });
    if (count === 0) throw conflict("This collection was cancelled or changed. Reload it and try again.");
    await lockCustomer(tx, existing.customerId);
    const applied = await tx.salesCollectionAllocation.aggregate({ where: { collectionId: id }, _sum: { amount: true } });
    const left = money(num(existing.amount) - num(applied._sum.amount));
    const wanted = money(allocations.reduce((sum, row) => sum + row.amount, 0));
    if (wanted > left + 1e-9) throw conflict(`Only ${left.toFixed(2)} of this advance is left to adjust.`);
    await assertPayable(tx, existing.customerId, allocations, fromDbDate(new Date()));
    for (const row of allocations) {
      await tx.salesCollectionAllocation.upsert({
        where: { collectionId_deliveryId: { collectionId: id, deliveryId: row.deliveryId } },
        create: { collectionId: id, deliveryId: row.deliveryId, amount: row.amount },
        update: { amount: { increment: row.amount } },
      });
    }
  });
  return getCollection(actor, id);
}

/** Claims a pending advance at the version the user saw (no double decisions). */
async function claimPending(tx: Tx, id: string, version?: string) {
  const { count } = await tx.salesCollection.updateMany({ where: { id, status: PENDING, ...(version ? { updatedAt: new Date(version) } : {}) }, data: { updatedAt: new Date() } });
  if (count === 0) throw conflict("This advance was already decided or changed. Reload it and try again.");
}

/**
 * The pending Journal Voucher an advance is approved through (Multilayer
 * Approval Ã¢â‚¬Âº Journal Voucher). Without it nobody would see the advance, so the
 * save stops when the voucher cannot be built.
 */
async function pendingVoucher(tx: Tx, id: string, actor: Actor) {
  if (!(await createPendingCollectionVoucher(tx, id, voucherBy(actor)))) {
    throw badRequest("The advance's journal voucher cannot be made: map Accounts Receivable and Cash / Bank in Accounts Ã¢â‚¬Âº Posting Setup (or pick an Adjustment GL), then save again.");
  }
}

/** Name stamped on the advance's voucher (Created / Approved By). */
const voucherBy = (actor: Actor) => actor.name || actor.id;

function requireDecider(actor: Actor) {
  if (!canOn(actor, "/sales/collections", "approve", "sales:approve")) {
    throw new AppError(403, "FORBIDDEN", "You do not have permission to approve collections.");
  }
}

/**
 * Approves a pending advance at its current stage (Account Officer Ã¢â€ â€™ Manager Ã¢â€ â€™
 * CEO Ã¢â‚¬Â¦ as set in Approval Setup Ã¢â‚¬Âº Sales Collection). Only the last stage makes
 * it live: from then on it credits the customer's ledger.
 */
export async function approveAdvance(actor: Actor, id: string, raw: unknown): Promise<CollectionDetail> {
  requireDecider(actor);
  const { version, remarks } = approveCollectionSchema.parse(raw);
  await decideAdvance(actor, id, "approve", remarks, version);
  return getCollection(actor, id);
}

/**
 * One decision on a pending advance, at its current Sales Collection stage.
 * Approve: the last stage makes it live and posts its pending voucher (the
 * customer's ledger is credited). Reject: cancelled, its voucher dropped.
 * `version` (optional) guards against acting on a stale page.
 */
export async function decideAdvance(actor: Actor, id: string, decision: "approve" | "reject", text: string | null, version?: string): Promise<{ final: boolean }> {
  const existing = await loadCollection(actor, id);
  if (existing.status !== PENDING) throw conflict("This advance is not waiting for approval.");
  const target = { feature: ADVANCE_APPROVAL_FEATURE, documentId: id, businessUnitId: existing.businessUnitId, amount: num(existing.amount), comment: text };
  return db().$transaction(async (tx) => {
    await claimPending(tx, id, version);
    if (decision === "reject") {
      if (!text) throw badRequest("Enter why it is rejected.");
      await recordRejection(tx, actor, target);
      await tx.salesCollection.update({ where: { id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledBy: actor.id, cancelReason: `Rejected: ${text}` } });
      await dropPendingVoucher(tx, "SALES_COLLECTION", id);
      return { final: true };
    }
    const gate = await recordApproval(tx, actor, target);
    if (gate.final) {
      await tx.salesCollection.update({ where: { id }, data: { status: LIVE } });
      await postPendingVoucher(tx, "SALES_COLLECTION", id, voucherBy(actor));
    }
    return { final: gate.final };
  });
}

/** Rejects a pending advance at its current stage: it is cancelled and never reaches the ledger. */
export async function rejectAdvance(actor: Actor, id: string, raw: unknown): Promise<CollectionDetail> {
  requireDecider(actor);
  const { version, reason } = rejectCollectionSchema.parse(raw);
  await decideAdvance(actor, id, "reject", reason, version);
  return getCollection(actor, id);
}

/**
 * Loads an advance its creator still may change: waiting for approval and nobody has
 * approved any stage yet. The version guard also stops an approval made meanwhile.
 */
async function requireModifiable(actor: Actor, id: string) {
  const existing = await loadCollection(actor, id);
  const started = (await approvalStarted(db(), [id])).has(id);
  if (!mayModify(actor, existing, started)) {
    if (existing.kind !== "ADVANCE" || existing.status !== PENDING || started) throw conflict("This advance can no longer be changed: it has been approved (at least one stage) or cancelled.");
    throw new AppError(403, "FORBIDDEN", "Only the person who entered this advance can change it.");
  }
  return existing;
}

async function claimUnapproved(tx: Tx, id: string, version: string) {
  const { count } = await tx.salesCollection.updateMany({ where: { id, status: PENDING, updatedAt: new Date(version) }, data: { updatedAt: new Date() } });
  if (count === 0 || (await approvalStarted(tx, [id])).has(id)) throw conflict("This advance was approved or changed meanwhile. Reload it and try again.");
}

/** Edits an advance nobody has approved yet; its approval starts over from the first stage. */
export async function updateAdvance(actor: Actor, id: string, raw: unknown): Promise<CollectionDetail> {
  const input = updateAdvanceSchema.parse(raw);
  const existing = await requireModifiable(actor, id);
  const businessUnitId = existing.businessUnitId;
  await requireCustomers(db(), businessUnitId, [input.customerId]);
  await assertCustomerInArea(actor, input.customerId);
  await requireAccounts(db(), [input.cashAccountId, input.adjustAccountId]);
  const employee = await db().employee.findFirst({ where: { id: input.employeeId, isActive: true, office: { businessUnitId } }, select: { id: true } });
  if (!employee) throw badRequest("Employee must be an active employee of this business unit.");
  if (input.salesOrderId) {
    const order = await db().salesOrder.findFirst({ where: { id: input.salesOrderId, customerId: input.customerId, status: { not: "CANCELLED" } }, select: { id: true } });
    if (!order) throw badRequest("The SO No does not belong to that partner.");
  }
  await db().$transaction(async (tx) => {
    await claimUnapproved(tx, id, input.version);
    await assertTransactionIdUnused(tx, input, id);
    await lockCustomer(tx, input.customerId);
    const status = await advanceStatus(tx, businessUnitId, input.amount);
    await tx.salesCollection.update({
      where: { id },
      data: {
        customerId: input.customerId,
        collectionDate: toDbDate(input.collectionDate),
        method: input.voucherType === "BANK_RECEIVE" ? "BANK" : "CASH",
        amount: input.amount,
        remarks: input.remarks,
        voucherType: input.voucherType,
        cashAccountId: input.cashAccountId,
        cashRemarks: input.cashRemarks,
        adjustAccountId: input.adjustAccountId,
        project: input.project,
        narration: input.narration,
        // One row now: a control amount of the old voucher no longer applies.
        controlAmount: null,
        adjustmentAmount: input.adjustmentAmount,
        salesOrderId: input.salesOrderId,
        employeeId: input.employeeId,
        status,
      },
    });
    // The approvers see the new figures from the first stage again.
    await resetApproval(tx, ADVANCE_APPROVAL_FEATURE, id);
    await dropPendingVoucher(tx, "SALES_COLLECTION", id);
    if (status === PENDING) await pendingVoucher(tx, id, actor);
  });
  return getCollection(actor, id);
}

/** Cancels a money receipt: its invoices become due again. */
export async function cancelCollection(actor: Actor, id: string, raw: unknown): Promise<CollectionDetail> {
  requireApprover(actor);
  const { version, reason } = cancelSchema.parse(raw);
  const existing = await loadCollection(actor, id);
  if (existing.deliveryId) throw conflict("This money was collected on a delivery. Edit or delete that delivery instead.");
  const { count } = await db().salesCollection.updateMany({
    where: { id, status: LIVE, updatedAt: new Date(version) },
    data: { status: "CANCELLED", cancelledAt: new Date(), cancelledBy: actor.id, cancelReason: reason },
  });
  if (count === 0) throw conflict("This collection was already cancelled or changed. Reload it and try again.");
  return getCollection(actor, id);
}

export async function createBill(actor: Actor, raw: unknown, asOf: string): Promise<BillDetail> {
  const input = billInputSchema.parse(raw);
  const office = await requireParty(actor, { ...input, salesPersonId: null });
  const id = await db().$transaction(async (tx) => {
    await lockCustomer(tx, input.customerId);
    const dues = new Map((await invoiceDues(tx, { id: { in: input.deliveryIds }, customerId: input.customerId }, input.billDate)).map((row) => [row.deliveryId, row]));
    const lines = input.deliveryIds.map((deliveryId) => {
      const invoice = dues.get(deliveryId);
      if (!invoice) throw badRequest("An invoice does not belong to this customer or was deleted.");
      if (invoice.due <= 0) throw conflict(`${invoice.number} has nothing due.`);
      if (invoice.billNumber) throw conflict(`${invoice.number} is already on bill ${invoice.billNumber}.`);
      const detail = input.details.find((row) => row.deliveryId === deliveryId);
      return {
        deliveryId,
        amount: invoice.due,
        challanManual: detail?.challanManual ?? null,
        grnNumber: detail?.grnNumber ?? null,
        submissionDate: detail?.submissionDate ? toDbDate(detail.submissionDate) : null,
      };
    });
    const created = await tx.salesBill.create({
      data: {
        businessUnitId: office.businessUnitId,
        number: await officeDocumentNumber(tx, { businessUnitId: office.businessUnitId, officeId: office.id, docType: "SALES_BILL", prefix: "BL-", date: input.billDate }),
        officeId: office.id,
        customerId: input.customerId,
        billDate: toDbDate(input.billDate),
        remarks: input.remarks,
        billType: input.billType,
        terms: input.terms,
        totalAmount: money(lines.reduce((sum, line) => sum + line.amount, 0)),
        createdBy: actor.id,
        lines: { create: lines },
      },
      select: { id: true },
    });
    return created.id;
  });
  return getBill(actor, id, asOf);
}

export async function cancelBill(actor: Actor, id: string, raw: unknown, asOf: string): Promise<BillDetail> {
  const { version, reason } = cancelSchema.parse(raw);
  const existing = await db().salesBill.findUnique({ where: { id }, select: { businessUnitId: true, businessUnit: { select: { companyId: true } } } });
  if (!existing) throw notFound("Bill");
  assertCompanyAccess(actor, existing.businessUnit.companyId, "Bill");
  await assertBusinessUnitAccess(actor, existing.businessUnitId, "Bill");
  const { count } = await db().salesBill.updateMany({
    where: { id, status: LIVE, updatedAt: new Date(version) },
    data: { status: "CANCELLED", cancelledAt: new Date(), cancelledBy: actor.id, cancelReason: reason },
  });
  if (count === 0) throw conflict("This bill was already cancelled or changed. Reload it and try again.");
  return getBill(actor, id, asOf);
}

/** For deliveries: money from other receipts applied to it, or a live bill, blocks changes. */
export async function deliverySettlements(tx: Tx, deliveryId: string): Promise<{ collections: number; bills: number }> {
  const [collections, bills] = await Promise.all([
    tx.salesCollectionAllocation.count({
      where: { deliveryId, collection: { status: LIVE, OR: [{ deliveryId: null }, { deliveryId: { not: deliveryId } }] } },
    }),
    tx.salesBillLine.count({ where: { deliveryId, bill: { status: LIVE } } }),
  ]);
  return { collections, bills };
}

/** Active Wallet Setup wallets of the office's business unit (all offices or this one). */
export async function collectionWallets(actor: Actor, officeId: string): Promise<CollectionWallet[]> {
  const office = await requireOffice(actor, officeId);
  const wallets = await db().salesWallet.findMany({
    where: { businessUnitId: office.businessUnitId, isActive: true, OR: [{ officeId: null }, { officeId: office.id }] },
    select: { id: true, name: true, commissionPercent: true, isCash: true, isMfs: true, isReferenceRequired: true, bankAccount: { select: { glAccountId: true } } },
    orderBy: { name: "asc" },
  });
  return wallets.map((wallet) => ({
    id: wallet.id,
    name: wallet.name,
    commissionPercent: wallet.commissionPercent.toNumber(),
    isCash: wallet.isCash,
    isMfs: wallet.isMfs,
    isReferenceRequired: wallet.isReferenceRequired,
    glAccountId: wallet.bankAccount?.glAccountId ?? null,
  }));
}
