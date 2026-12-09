import type { Prisma } from "@/generated/prisma/client";
import type { InventoryDocType } from "@/generated/prisma/enums";
import type { Actor } from "@/lib/auth/actor";
import { grantsAllow } from "@/lib/permissions/registry";
import { db } from "@/lib/prisma/client";
import { customerInArea, scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { featureAliases, type WaitingStage } from "@/lib/approval/engine";
import { notFound } from "@/lib/api/errors";
import type { ApprovalCategory, ApprovalDocumentDetails, ApprovalStageLoad, ApprovalSummary, PendingDocument, PendingList } from "../types";
import { advanceVoucherStages, isActorsTurn, journalVoucherDetails } from "./voucher-details.service";

/**
 * Multilayer Approval summary. Each source is one document type that goes
 * through approval: its statuses are bucketed into pending / approved /
 * rejected, and its pipeline (Approval Setup feature) is looked up by name.
 * A category is shown only to the people who approve it: a stage approver or
 * the super approver of its pipeline. A category with no pipeline set up is
 * shown to holders of Approve on its page. Masters see every category.
 */

interface StatusRow {
  status: string;
  count: number;
  oldest: Date | null;
}

interface OldestRow {
  id: string;
  reference: string;
  createdAt: Date;
  /** Optimistic-lock token the module's approve endpoint expects (updatedAt or a version number). */
  version?: string;
  /** Business unit (or the office it follows from) and amount: they decide which approval stage and approvers apply. */
  unitId?: string | null;
  officeId?: string | null;
  amount?: number | null;
}

export interface Source {
  id: string;
  module: string;
  label: string;
  href: string;
  /** Where the category links to, when it differs from `href` (e.g. a preselected list). */
  link?: string;
  /** Approval Setup feature name, when the document can have a pipeline. */
  pipelineFeature: string | null;
  pending: readonly string[];
  approved: readonly string[];
  rejected: readonly string[];
  /** `actor` narrows Sales documents to the user's sales area. */
  counts: (units: string[], actor: Actor) => Promise<StatusRow[]>;
  /** Oldest pending documents first, at most `take`. */
  oldest: (units: string[], take: number, actor: Actor) => Promise<OldestRow[]>;
  /** Full details of listed documents, for approvers to verify them on the Multilayer Approval page. */
  details?: (ids: string[]) => Promise<Map<string, ApprovalDocumentDetails>>;
  /**
   * Stages of documents approved through another feature's pipeline (an advance's
   * journal voucher goes through "Sales Collection"). Documents left out of the map
   * use `pipelineFeature`.
   */
  ownStages?: (ids: string[]) => Promise<Map<string, WaitingStage>>;
}

const OLDEST_PER_SOURCE = 5;
const OLDEST_TOTAL = 10;
/** Documents listed when one category is opened on the Multilayer Approval page. */
const LIST_LIMIT = 200;

const norm = (status: string) => status.trim().toUpperCase().replace(/[\s-]+/g, "_");

/** Spellings a free-text status column may hold ("PENDING", "Pending", "Pending Approval" …). */
function spellings(statuses: readonly string[]): string[] {
  const out = new Set<string>();
  for (const s of statuses) {
    const words = s.toLowerCase().split("_");
    const title = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1));
    out.add(s);
    out.add(s.toLowerCase());
    out.add(title.join(" "));
    out.add(title.join("_"));
    out.add(title[0] + (words.length > 1 ? ` ${words.slice(1).join(" ")}` : ""));
  }
  return [...out];
}

type Grouped = { status: string; _count: { _all: number }; _min: { createdAt: Date | null } };
// Untyped parameter: a typed one leaks into Prisma's groupBy inference and breaks it.
const rows = (grouped: unknown): StatusRow[] => (grouped as Grouped[]).map((g) => ({ status: String(g.status), count: g._count._all, oldest: g._min.createdAt }));
const groupArgs = { by: "status" as const, _count: { _all: true as const }, _min: { createdAt: true as const } };
const pick = (take: number) => ({ orderBy: { createdAt: "asc" as const }, take });

const inUnits = (units: string[]) => ({ businessUnitId: { in: units } });
const employeeInUnits = (units: string[]) => ({ employee: { office: { businessUnitId: { in: units } } } });
const employeeRef = (e: { employeeCode: string; name: string }) => `${e.employeeCode} — ${e.name}`;
const employeeSelect = { select: { employeeCode: true, name: true, office: { select: { businessUnitId: true } } } } as const;

const INVENTORY_PENDING = ["PENDING"] as const;
function inventorySource(id: string, label: string, href: string, type: InventoryDocType, pipelineFeature: string | null): Source {
  const where = (units: string[]): Prisma.InventoryDocumentWhereInput => ({ ...inUnits(units), type });
  return {
    id,
    module: "Inventory",
    label,
    href,
    pipelineFeature,
    pending: INVENTORY_PENDING,
    approved: ["APPROVED", "IN_TRANSIT", "COMPLETED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().inventoryDocument.groupBy({ ...groupArgs, where: where(units) })),
    oldest: async (units, take) =>
      (await db().inventoryDocument.findMany({ ...pick(take), where: { ...where(units), status: { in: [...INVENTORY_PENDING] } }, select: { id: true, number: true, businessUnitId: true, createdAt: true } })).map((r) => ({
        id: r.id,
        unitId: r.businessUnitId,
        reference: r.number,
        createdAt: r.createdAt,
      })),
  };
}

const RTM_PENDING = ["PENDING"] as const;

export const SOURCES: readonly Source[] = [
  // ── Purchase ──
  {
    id: "purchase-requisition",
    module: "Purchase",
    label: "Purchase Requisition",
    href: "/purchase/requisitions",
    pipelineFeature: "Purchase Requisition",
    pending: ["PENDING"],
    approved: ["APPROVED", "ORDERED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().purchaseRequisition.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().purchaseRequisition.findMany({ ...pick(take), where: { ...inUnits(units), status: "PENDING" }, select: { id: true, businessUnitId: true, totalEstimated: true, number: true, createdAt: true } })).map((r) => ({ id: r.id, unitId: r.businessUnitId, amount: Number(r.totalEstimated), reference: r.number, createdAt: r.createdAt })),
  },
  {
    id: "purchase-order",
    module: "Purchase",
    label: "Purchase Order",
    href: "/purchase/orders",
    pipelineFeature: "Purchase Order",
    pending: ["PENDING"],
    approved: ["APPROVED", "PARTIAL_RECEIVED", "RECEIVED", "CLOSED"],
    rejected: [],
    counts: async (units) => rows(await db().purchaseOrder.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().purchaseOrder.findMany({ ...pick(take), where: { ...inUnits(units), status: "PENDING" }, select: { id: true, businessUnitId: true, totalAmount: true, number: true, createdAt: true } })).map((r) => ({ id: r.id, unitId: r.businessUnitId, amount: Number(r.totalAmount), reference: r.number, createdAt: r.createdAt })),
  },
  {
    // Waits in DRAFT only when a "Goods Receipt" pipeline is set up.
    id: "goods-receipt",
    module: "Purchase",
    label: "Goods Receipt",
    href: "/purchase/receive",
    pipelineFeature: "Goods Receipt",
    pending: ["DRAFT"],
    approved: ["RECEIVED", "INSPECTED"],
    rejected: [],
    counts: async (units) => rows(await db().goodsReceipt.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().goodsReceipt.findMany({ ...pick(take), where: { ...inUnits(units), status: "DRAFT" }, select: { id: true, businessUnitId: true, totalAmount: true, number: true, createdAt: true } })).map((r) => ({ id: r.id, unitId: r.businessUnitId, amount: Number(r.totalAmount), reference: r.number, createdAt: r.createdAt })),
  },
  {
    id: "purchase-return",
    module: "Purchase",
    label: "Purchase Return",
    href: "/purchase/returns",
    pipelineFeature: "Purchase Return",
    pending: ["SUBMITTED"],
    approved: ["COMPLETED"],
    rejected: [],
    counts: async (units) => rows(await db().purchaseReturn.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().purchaseReturn.findMany({ ...pick(take), where: { ...inUnits(units), status: "SUBMITTED" }, select: { id: true, businessUnitId: true, totalAmount: true, number: true, createdAt: true } })).map((r) => ({ id: r.id, unitId: r.businessUnitId, amount: Number(r.totalAmount), reference: r.number, createdAt: r.createdAt })),
  },
  {
    id: "supplier-bill",
    module: "Purchase",
    label: "Supplier Bill",
    href: "/purchase/supplier-payments",
    pipelineFeature: "Payment Approval",
    pending: ["PENDING"],
    approved: ["APPROVED"],
    rejected: [],
    counts: async (units) => rows(await db().supplierBill.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().supplierBill.findMany({ ...pick(take), where: { ...inUnits(units), status: "PENDING" }, select: { id: true, businessUnitId: true, amount: true, number: true, createdAt: true } })).map((r) => ({ id: r.id, unitId: r.businessUnitId, amount: Number(r.amount), reference: r.number, createdAt: r.createdAt })),
  },
  {
    // Advances, on-account payments and payments against a receipt: DRAFT while a "Payment Approval" pipeline runs.
    id: "supplier-payment",
    module: "Purchase",
    label: "Supplier Payment",
    href: "/purchase/supplier-payments",
    pipelineFeature: "Payment Approval",
    pending: ["DRAFT"],
    approved: ["PAID"],
    rejected: [],
    counts: async (units) => rows(await db().supplierPayment.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().supplierPayment.findMany({ ...pick(take), where: { ...inUnits(units), status: "DRAFT" }, select: { id: true, businessUnitId: true, amount: true, number: true, createdAt: true } })).map((r) => ({ id: r.id, unitId: r.businessUnitId, amount: Number(r.amount), reference: r.number, createdAt: r.createdAt })),
  },
  // ── Sales ──
  {
    id: "sales-order",
    module: "Sales",
    label: "Sales Order",
    href: "/sales/orders",
    pipelineFeature: "Sales Order",
    pending: ["PENDING_APPROVAL"],
    approved: ["APPROVED", "COMPLETED"],
    rejected: [],
    counts: async (units, actor) => rows(await db().salesOrder.groupBy({ ...groupArgs, where: { ...inUnits(units), ...(await customerInArea(actor)) } })),
    oldest: async (units, take, actor) =>
      (await db().salesOrder.findMany({ ...pick(take), where: { ...inUnits(units), status: "PENDING_APPROVAL", ...(await customerInArea(actor)) }, select: { id: true, businessUnitId: true, salesTotal: true, number: true, createdAt: true, updatedAt: true } })).map((r) => ({ id: r.id, unitId: r.businessUnitId, amount: Number(r.salesTotal), reference: r.number, createdAt: r.createdAt, version: r.updatedAt.toISOString() })),
  },
  {
    // A draft return is waiting for approval; submitting it approves it.
    id: "sales-return",
    module: "Sales",
    label: "Sales Return",
    href: "/sales/returns",
    pipelineFeature: "Sales Return",
    pending: ["DRAFT"],
    approved: ["SUBMITTED"],
    rejected: [],
    counts: async (units, actor) => rows(await db().salesReturn.groupBy({ ...groupArgs, where: { ...inUnits(units), ...(await customerInArea(actor)) } })),
    oldest: async (units, take, actor) =>
      (await db().salesReturn.findMany({ ...pick(take), where: { ...inUnits(units), status: "DRAFT", ...(await customerInArea(actor)) }, select: { id: true, businessUnitId: true, totalAmount: true, number: true, createdAt: true, updatedAt: true } })).map((r) => ({ id: r.id, unitId: r.businessUnitId, amount: Number(r.totalAmount), reference: r.number, createdAt: r.createdAt, version: r.updatedAt.toISOString() })),
  },
  // ── Inventory ──
  inventorySource("stock-adjustment", "Stock Adjustment", "/inventory/stock-adjustment", "STOCK_UPDATE", "Stock Adjustment"),
  inventorySource("transfer-request", "Transfer Request", "/inventory/transfer-request", "TRANSFER_REQUEST", "Transfer Request"),
  inventorySource("store-requisition", "Store Requisition", "/inventory/store-requisition", "STORE_REQUISITION", "Store Requisition"),
  inventorySource("item-conversion", "Item Stock Conversion", "/inventory/item-stock-conversion", "CONVERSION", "Inventory Item Conversion"),
  // ── Asset Management ──
  {
    id: "asset-requisition",
    module: "Asset Management",
    label: "Asset Requisition",
    href: "/assets/requisitions",
    pipelineFeature: "Asset Requisition",
    pending: ["PENDING"],
    approved: ["APPROVED", "ORDERED", "PROCUREMENT_REQUESTED", "FULFILLED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().assetRequisition.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().assetRequisition.findMany({ ...pick(take), where: { ...inUnits(units), status: "PENDING" }, select: { id: true, businessUnitId: true, estimatedBudget: true, requisitionNo: true, itemName: true, createdAt: true } })).map((r) => ({
        id: r.id, unitId: r.businessUnitId, amount: Number(r.estimatedBudget),
        reference: `${r.requisitionNo} — ${r.itemName}`,
        createdAt: r.createdAt,
      })),
  },
  {
    id: "asset-purchase-order",
    module: "Asset Management",
    label: "Asset Purchase Order",
    href: "/assets/purchase-orders",
    pipelineFeature: "Asset Purchase Order",
    pending: ["PENDING"],
    approved: ["APPROVED", "PARTIAL_RECEIVED", "RECEIVED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().assetPurchaseOrder.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().assetPurchaseOrder.findMany({ ...pick(take), where: { ...inUnits(units), status: "PENDING" }, select: { id: true, businessUnitId: true, totalAmount: true, poNumber: true, supplierName: true, createdAt: true } })).map((r) => ({
        id: r.id, unitId: r.businessUnitId, amount: Number(r.totalAmount),
        reference: `${r.poNumber} — ${r.supplierName}`,
        createdAt: r.createdAt,
      })),
  },
  {
    id: "asset-transfer",
    module: "Asset Management",
    label: "Asset Transfer",
    href: "/assets/transfers",
    pipelineFeature: "Asset Transfer",
    pending: ["PENDING_APPROVAL"],
    approved: ["IN_TRANSIT","COMPLETED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().assetTransfer.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().assetTransfer.findMany({ ...pick(take), where: { ...inUnits(units), status: { in: ["PENDING_APPROVAL"] } }, select: { id: true, businessUnitId: true, asset: { select: { netBookValue: true } }, transferNo: true, transferType: true, createdAt: true } })).map((r) => ({
        id: r.id, unitId: r.businessUnitId, amount: Number(r.asset.netBookValue),
        reference: `${r.transferNo} — ${r.transferType}`,
        createdAt: r.createdAt,
      })),
  },
  {
    id: "asset-capitalization",
    module: "Asset Management",
    label: "Asset Capitalization",
    href: "/assets/capitalization",
    pipelineFeature: "Asset Capitalization",
    pending: ["PENDING_APPROVAL"],
    approved: ["POSTED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().assetCapitalization.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().assetCapitalization.findMany({ ...pick(take), where: { ...inUnits(units), status: { in: ["PENDING_APPROVAL"] } }, select: { id: true, businessUnitId: true, capitalizedValue: true, capitalizationNo: true, assetName: true, createdAt: true } })).map((r) => ({
        id: r.id, unitId: r.businessUnitId, amount: Number(r.capitalizedValue),
        reference: `${r.capitalizationNo} — ${r.assetName}`,
        createdAt: r.createdAt,
      })),
  },
  {
    id: "asset-revaluation",
    module: "Asset Management",
    label: "Asset Revaluation",
    href: "/assets/revaluation",
    pipelineFeature: "Asset Revaluation",
    pending: ["PENDING_APPROVAL"],
    approved: ["POSTED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().assetValuation.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().assetValuation.findMany({ ...pick(take), where: { ...inUnits(units), status: { in: ["PENDING_APPROVAL"] } }, select: { id: true, businessUnitId: true, adjustmentAmount: true, valuationNo: true, assetName: true, createdAt: true } })).map((r) => ({
        id: r.id, unitId: r.businessUnitId, amount: Math.abs(Number(r.adjustmentAmount)),
        reference: `${r.valuationNo} — ${r.assetName}`,
        createdAt: r.createdAt,
      })),
  },
  {
    id: "asset-disposal",
    module: "Asset Management",
    label: "Asset Disposal",
    href: "/assets/disposal",
    pipelineFeature: "Asset Disposal",
    pending: ["PENDING_APPROVAL"],
    approved: ["APPROVED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().assetDisposal.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().assetDisposal.findMany({ ...pick(take), where: { ...inUnits(units), status: { in: ["PENDING_APPROVAL"] } }, select: { id: true, businessUnitId: true, netBookValue: true, disposalNo: true, assetName: true, createdAt: true } })).map((r) => ({
        id: r.id, unitId: r.businessUnitId, amount: Number(r.netBookValue),
        reference: `${r.disposalNo} — ${r.assetName}`,
        createdAt: r.createdAt,
      })),
  },
  {
    id: "asset-maintenance",
    module: "Asset Management",
    label: "Asset Maintenance",
    href: "/assets/maintenance",
    pipelineFeature: "Asset Maintenance",
    pending: ["PENDING_APPROVAL"],
    approved: ["OPEN", "ASSIGNED", "IN_PROGRESS", "PENDING_PARTS", "COMPLETED", "VERIFIED", "CLOSED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().assetMaintenance.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().assetMaintenance.findMany({ ...pick(take), where: { ...inUnits(units), status: "PENDING_APPROVAL" }, select: { id: true, businessUnitId: true, totalCost: true, workOrderNo: true, assetName: true, createdAt: true } })).map((r) => ({
        id: r.id, unitId: r.businessUnitId, amount: Number(r.totalCost),
        reference: `${r.workOrderNo} — ${r.assetName}`,
        createdAt: r.createdAt,
      })),
  },
  // ── Production ──
  {
    id: "production-order",
    module: "Production",
    label: "Production Order",
    href: "/production/orders",
    pipelineFeature: "Production Order",
    pending: ["PENDING_APPROVAL"],
    approved: ["APPROVED", "IN_PROGRESS", "CLOSED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().productionOrder.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().productionOrder.findMany({ ...pick(take), where: { ...inUnits(units), status: "PENDING_APPROVAL" }, select: { id: true, businessUnitId: true, number: true, createdAt: true, updatedAt: true } })).map((r) => ({ id: r.id, unitId: r.businessUnitId, reference: r.number, createdAt: r.createdAt, version: r.updatedAt.toISOString() })),
  },
  // ── Accounts (strictly isolated by active Business Unit's offices) ──
  {
    id: "journal-voucher",
    module: "Accounts",
    label: "Journal Voucher",
    href: "/accounts/journal",
    // Posting a voucher runs the "Journal Voucher" pipeline (app/api/accounts/journal/[id]).
    pipelineFeature: "Journal Voucher",
    pending: ["PENDING"],
    approved: ["APPROVED", "POSTED"],
    rejected: ["REJECTED"],
    counts: async (units, actor) => {
      const officeIds = (await db().office.findMany({ where: { businessUnitId: { in: units } }, select: { id: true } })).map((o) => o.id);
      const counted = rows(await db().journalVoucher.groupBy({ ...groupArgs, where: { officeId: { in: officeIds } } }));
      // An advance's voucher counts as pending only for the approver whose stage it waits at.
      const advances = await db().journalVoucher.findMany({
        where: { officeId: { in: officeIds }, status: { in: spellings(["PENDING"]) }, sourceType: "SALES_COLLECTION" },
        select: { id: true, status: true, sourceType: true, sourceId: true },
      });
      const stages = await advanceVoucherStages(advances);
      for (const hidden of advances.filter((v) => !isActorsTurn(actor, stages.get(v.id)))) {
        const row = counted.find((r) => r.status === hidden.status);
        if (row) row.count -= 1;
      }
      return counted;
    },
    oldest: async (units, take, actor) => {
      const officeIds = (await db().office.findMany({ where: { businessUnitId: { in: units } }, select: { id: true } })).map((o) => o.id);
      const pending = await db().journalVoucher.findMany({
        orderBy: { createdAt: "asc" },
        where: { officeId: { in: officeIds }, status: { in: spellings(["PENDING"]) } },
        select: { id: true, officeId: true, totalDebit: true, voucherNumber: true, referenceNumber: true, sourceType: true, sourceId: true, createdAt: true },
      });
      // An advance's voucher waits on one Sales Collection stage at a time (Account
      // Officer → Manager → CEO): it is listed only to the approvers of that stage.
      const stages = await advanceVoucherStages(pending);
      return pending
        .filter((r) => !stages.has(r.id) || isActorsTurn(actor, stages.get(r.id)))
        .slice(0, take)
        .map((r) => ({
        id: r.id,
        officeId: r.officeId,
        amount: Number(r.totalDebit),
        // An advance collection's voucher says so, with its money receipt.
        reference: r.sourceType === "SALES_COLLECTION" ? `${r.voucherNumber} — Advance ${r.referenceNumber ?? ""} (${Number(r.totalDebit).toFixed(2)})` : r.voucherNumber,
        createdAt: r.createdAt,
      }));
    },
    details: journalVoucherDetails,
    ownStages: async (ids) => advanceVoucherStages(await db().journalVoucher.findMany({ where: { id: { in: ids } }, select: { id: true, sourceType: true, sourceId: true } })),
  },
  {
    id: "expense",
    module: "Accounts",
    label: "Expense",
    href: "/accounts/expenses",
    pipelineFeature: "Expense",
    pending: ["PENDING"],
    approved: ["APPROVED", "PAID"],
    rejected: ["REJECTED"],
    counts: async (units) => {
      const officeIds = (await db().office.findMany({ where: { businessUnitId: { in: units } }, select: { id: true } })).map((o) => o.id);
      return rows(await db().expenseRecord.groupBy({ ...groupArgs, where: { officeId: { in: officeIds } } }));
    },
    oldest: async (units, take) => {
      const officeIds = (await db().office.findMany({ where: { businessUnitId: { in: units } }, select: { id: true } })).map((o) => o.id);
      return (
        await db().expenseRecord.findMany({ ...pick(take), where: { officeId: { in: officeIds }, status: { in: spellings(["PENDING"]) } }, select: { id: true, officeId: true, amount: true, expenseNumber: true, createdAt: true } })
      ).map((r) => ({ id: r.id, officeId: r.officeId, amount: Number(r.amount), reference: r.expenseNumber, createdAt: r.createdAt }));
    },
  },
  {
    id: "fund-transfer",
    module: "Accounts",
    label: "Fund Transfer",
    href: "/accounts/fund-transfers",
    // Approving runs the "Fund Transfer" pipeline (app/api/accounts/fund-transfers/[id]).
    pipelineFeature: "Fund Transfer",
    pending: ["SUBMITTED", "PENDING_APPROVAL", "PENDING"],
    approved: ["APPROVED", "COMPLETED", "DISPATCHED", "IN_TRANSIT", "RECEIVED"],
    rejected: ["REJECTED"],
    counts: async (units) => {
      const officeIds = (await db().office.findMany({ where: { businessUnitId: { in: units } }, select: { id: true } })).map((o) => o.id);
      return rows(
        await db().fundTransfer.groupBy({
          ...groupArgs,
          where: { OR: [{ fromOfficeId: { in: officeIds } }, { toOfficeId: { in: officeIds } }] },
        }),
      );
    },
    oldest: async (units, take) => {
      const officeIds = (await db().office.findMany({ where: { businessUnitId: { in: units } }, select: { id: true } })).map((o) => o.id);
      return (
        await db().fundTransfer.findMany({
          ...pick(take),
          where: {
            OR: [{ fromOfficeId: { in: officeIds } }, { toOfficeId: { in: officeIds } }],
            status: { in: spellings(["SUBMITTED", "PENDING_APPROVAL", "PENDING"]) },
          },
          select: { id: true, fromOfficeId: true, requestedAmount: true, transferNumber: true, createdAt: true },
        })
      ).map((r) => ({ id: r.id, officeId: r.fromOfficeId, amount: Number(r.requestedAmount), reference: r.transferNumber, createdAt: r.createdAt }));
    },
  },
  {
    id: "budget",
    module: "Accounts",
    label: "Budget",
    href: "/accounts/budget",
    pipelineFeature: null,
    pending: ["SUBMITTED", "PENDING"],
    approved: ["APPROVED"],
    rejected: ["REJECTED"],
    counts: async (units) => {
      const officeIds = (await db().office.findMany({ where: { businessUnitId: { in: units } }, select: { id: true } })).map((o) => o.id);
      const grouped = await db().budget.groupBy({
        by: ["approvalStatus"],
        where: { officeId: { in: officeIds } },
        _count: { _all: true },
        _min: { createdAt: true },
      });
      return grouped.map((g) => ({ status: g.approvalStatus, count: g._count._all, oldest: g._min.createdAt }));
    },
    oldest: async (units, take) => {
      const officeIds = (await db().office.findMany({ where: { businessUnitId: { in: units } }, select: { id: true } })).map((o) => o.id);
      return (
        await db().budget.findMany({
          ...pick(take),
          where: { officeId: { in: officeIds }, approvalStatus: { in: spellings(["SUBMITTED", "PENDING"]) } },
          select: { id: true, budgetCode: true, budgetName: true, createdAt: true },
        })
      ).map((r) => ({
        id: r.id,
        reference: `${r.budgetCode} — ${r.budgetName}`,
        createdAt: r.createdAt,
      }));
    },
  },
  // ── HR & Payroll ──
  {
    id: "employee-leave",
    module: "HR & Payroll",
    label: "Employee Leave",
    href: "/hrm/self-service/leave-movement",
    pipelineFeature: "Employee Leave",
    pending: ["PENDING"],
    approved: ["APPROVED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().leaveApplication.groupBy({ ...groupArgs, where: employeeInUnits(units) })),
    oldest: async (units, take) =>
      (await db().leaveApplication.findMany({ ...pick(take), where: { ...employeeInUnits(units), status: { in: spellings(["PENDING"]) } }, select: { id: true, leaveType: true, createdAt: true, employee: employeeSelect } })).map((r) => ({
        id: r.id, unitId: r.employee.office.businessUnitId,
        reference: `${employeeRef(r.employee)} · ${r.leaveType}`,
        createdAt: r.createdAt,
      })),
  },
  {
    id: "employee-movement",
    module: "HR & Payroll",
    label: "Employee Movement",
    href: "/hrm/self-service/leave-movement",
    pipelineFeature: "Employee Movement",
    pending: ["PENDING"],
    approved: ["APPROVED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().movementApplication.groupBy({ ...groupArgs, where: employeeInUnits(units) })),
    oldest: async (units, take) =>
      (await db().movementApplication.findMany({ ...pick(take), where: { ...employeeInUnits(units), status: { in: spellings(["PENDING"]) } }, select: { id: true, createdAt: true, employee: employeeSelect } })).map((r) => ({
        id: r.id, unitId: r.employee.office.businessUnitId,
        reference: employeeRef(r.employee),
        createdAt: r.createdAt,
      })),
  },
  {
    id: "employee-attendance",
    module: "HR & Payroll",
    label: "Employee Attendance",
    href: "/hrm/governance/pending-approval",
    link: "/hrm/governance/pending-approval?kind=attendance",
    pipelineFeature: "Employee Attendance",
    pending: ["PENDING"],
    approved: ["APPROVED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().attendanceAdjustment.groupBy({ ...groupArgs, where: employeeInUnits(units) })),
    oldest: async (units, take) =>
      (await db().attendanceAdjustment.findMany({ ...pick(take), where: { ...employeeInUnits(units), status: { in: spellings(["PENDING"]) } }, select: { id: true, date: true, createdAt: true, employee: employeeSelect } })).map((r) => ({
        id: r.id, unitId: r.employee.office.businessUnitId,
        reference: `${employeeRef(r.employee)} · ${r.date.toISOString().slice(0, 10)}`,
        createdAt: r.createdAt,
      })),
  },
  {
    id: "overtime",
    module: "HR & Payroll",
    label: "Overtime",
    href: "/hrm/overtime",
    pipelineFeature: "Overtime",
    pending: ["PENDING"],
    approved: ["APPROVED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().overtimeEntry.groupBy({ ...groupArgs, where: employeeInUnits(units) })),
    oldest: async (units, take) =>
      (await db().overtimeEntry.findMany({ ...pick(take), where: { ...employeeInUnits(units), status: { in: spellings(["PENDING"]) } }, select: { id: true, office: { select: { businessUnitId: true } }, createdAt: true, employee: employeeSelect } })).map((r) => ({
        id: r.id, unitId: r.office.businessUnitId,
        reference: employeeRef(r.employee),
        createdAt: r.createdAt,
      })),
  },
  {
    id: "salary-sheet",
    module: "HR & Payroll",
    label: "Salary Sheet",
    href: "/hrm/payroll",
    pipelineFeature: "Salary Sheet",
    pending: ["UNDER_PROCESSING"],
    approved: ["APPROVED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().payrollBatch.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().payrollBatch.findMany({ ...pick(take), where: { ...inUnits(units), status: "Under Processing" }, select: { id: true, businessUnitId: true, totalNet: true, reference: true, month: true, version: true, createdAt: true, office: { select: { name: true } } } })).map((r) => ({
        version: String(r.version),
        id: r.id, unitId: r.businessUnitId, amount: Number(r.totalNet),
        reference: `${r.reference} · ${r.office.name} · ${r.month}`,
        createdAt: r.createdAt,
      })),
  },
  {
    id: "bonus",
    module: "HR & Payroll",
    label: "Bonus",
    href: "/hrm/compensation/bonus",
    pipelineFeature: "Bonus",
    pending: ["PENDING"],
    approved: ["APPROVED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().bonusRun.groupBy({ ...groupArgs, where: { OR: [{ officeId: null }, { office: { businessUnitId: { in: units } } }] } })),
    oldest: async (units, take) =>
      (
        await db().bonusRun.findMany({
          ...pick(take),
          where: { OR: [{ officeId: null }, { office: { businessUnitId: { in: units } } }], status: { in: spellings(["PENDING"]) } },
          select: { id: true, officeId: true, totalAmount: true, name: true, createdAt: true },
        })
      ).map((r) => ({ id: r.id, officeId: r.officeId, amount: Number(r.totalAmount), reference: r.name, createdAt: r.createdAt })),
  },
  {
    id: "salary-increment",
    module: "HR & Payroll",
    label: "Salary Increment",
    href: "/hrm/talent/increment",
    pipelineFeature: "Salary Increment",
    pending: ["PENDING"],
    approved: ["APPROVED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().salaryIncrement.groupBy({ ...groupArgs, where: employeeInUnits(units) })),
    oldest: async (units, take) =>
      (await db().salaryIncrement.findMany({ ...pick(take), where: { ...employeeInUnits(units), status: { in: spellings(["PENDING"]) } }, select: { id: true, incrementType: true, createdAt: true, employee: employeeSelect } })).map((r) => ({
        id: r.id, unitId: r.employee.office.businessUnitId,
        reference: `${employeeRef(r.employee)} · ${r.incrementType}`,
        createdAt: r.createdAt,
      })),
  },
  // ── RTM ──
  {
    id: "rtm-outlet",
    module: "RTM",
    label: "Outlet Setup",
    href: "/rtm/outlet-setup",
    pipelineFeature: "Outlet Setup Approval",
    pending: RTM_PENDING,
    approved: ["APPROVED"],
    rejected: ["REJECTED"],
    counts: async (units) =>
      (await db().rtmOutlet.groupBy({ by: ["approvalStatus"], _count: { _all: true }, _min: { createdAt: true }, where: inUnits(units) })).map((g) => ({
        status: g.approvalStatus,
        count: g._count._all,
        oldest: g._min.createdAt,
      })),
    oldest: async (units, take) =>
      (await db().rtmOutlet.findMany({ ...pick(take), where: { ...inUnits(units), approvalStatus: "PENDING" }, select: { id: true, businessUnitId: true, code: true, name: true, createdAt: true } })).map((r) => ({
        id: r.id, unitId: r.businessUnitId,
        reference: `${r.code} · ${r.name}`,
        createdAt: r.createdAt,
      })),
  },
  {
    id: "rtm-stock-transfer",
    module: "RTM",
    label: "Distributor Stock Transfer",
    href: "/rtm/distributor-stock-transfer-request",
    pipelineFeature: "Distributor Stock Transfer",
    pending: RTM_PENDING,
    approved: ["APPROVED", "COMPLETED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().rtmStockTransfer.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().rtmStockTransfer.findMany({ ...pick(take), where: { ...inUnits(units), status: "PENDING" }, select: { id: true, businessUnitId: true, number: true, createdAt: true } })).map((r) => ({ id: r.id, unitId: r.businessUnitId, reference: r.number, createdAt: r.createdAt })),
  },
  {
    id: "rtm-stock-adjustment",
    module: "RTM",
    label: "Distributor Stock Adjustment",
    href: "/rtm/distributor-stock-adjustment",
    pipelineFeature: "Distributor Stock Adjustment",
    pending: RTM_PENDING,
    approved: ["APPROVED", "COMPLETED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().rtmStockAdjustment.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().rtmStockAdjustment.findMany({ ...pick(take), where: { ...inUnits(units), status: "PENDING" }, select: { id: true, businessUnitId: true, number: true, createdAt: true } })).map((r) => ({ id: r.id, unitId: r.businessUnitId, reference: r.number, createdAt: r.createdAt })),
  },
  {
    id: "rtm-tour-plan",
    module: "RTM",
    label: "Tour Plan",
    href: "/rtm/tour-plan-setup",
    pipelineFeature: "Tour Plan",
    pending: RTM_PENDING,
    approved: ["APPROVED", "COMPLETED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().rtmTourPlan.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().rtmTourPlan.findMany({ ...pick(take), where: { ...inUnits(units), status: "PENDING" }, select: { id: true, businessUnitId: true, createdAt: true, employee: employeeSelect } })).map((r) => ({
        id: r.id, unitId: r.businessUnitId,
        reference: employeeRef(r.employee),
        createdAt: r.createdAt,
      })),
  },
  {
    id: "rtm-layer-transfer",
    module: "RTM",
    label: "Sales Layer Transfer",
    href: "/rtm/sales-layer-transfer",
    pipelineFeature: "Sales Layer Transfer",
    pending: RTM_PENDING,
    approved: ["APPROVED", "COMPLETED"],
    rejected: ["REJECTED"],
    counts: async (units) => rows(await db().rtmLayerTransfer.groupBy({ ...groupArgs, where: inUnits(units) })),
    oldest: async (units, take) =>
      (await db().rtmLayerTransfer.findMany({ ...pick(take), where: { ...inUnits(units), status: "PENDING" }, select: { id: true, businessUnitId: true, number: true, createdAt: true } })).map((r) => ({ id: r.id, unitId: r.businessUnitId, reference: r.number, createdAt: r.createdAt })),
  },
];

function bucket(source: Source, statusRows: StatusRow[]) {
  const pending = new Set(source.pending.map(norm));
  const approved = new Set(source.approved.map(norm));
  const rejected = new Set(source.rejected.map(norm));
  let p = 0;
  let a = 0;
  let r = 0;
  let oldest: Date | null = null;
  for (const row of statusRows) {
    const s = norm(row.status);
    if (pending.has(s)) {
      p += row.count;
      if (row.oldest && (!oldest || row.oldest < oldest)) oldest = row.oldest;
    } else if (approved.has(s)) a += row.count;
    else if (rejected.has(s)) r += row.count;
  }
  return { pending: p, approved: a, rejected: r, oldestPendingAt: oldest?.toISOString() ?? null };
}

/** Production orders waiting for approval, by the stage each is waiting at (its lowest pending stage). */
async function productionStageLoad(units: string[]): Promise<ApprovalStageLoad[]> {
  const stages = await db().productionOrderApproval.findMany({
    where: { status: "PENDING", order: { status: "PENDING_APPROVAL", businessUnitId: { in: units } } },
    select: { orderId: true, stageNo: true, stageName: true },
    orderBy: { stageNo: "asc" },
  });
  const current = new Map<string, { stageNo: number; name: string }>();
  for (const s of stages) if (!current.has(s.orderId)) current.set(s.orderId, { stageNo: s.stageNo, name: s.stageName });
  const byStage = new Map<number, ApprovalStageLoad>();
  for (const { stageNo, name } of current.values()) {
    const entry = byStage.get(stageNo) ?? { stageNo, name, pending: 0 };
    entry.pending += 1;
    byStage.set(stageNo, entry);
  }
  return [...byStage.values()].sort((a, b) => a.stageNo - b.stageNo);
}

/**
 * Documents of a feature that are part-way through their stages (multilayer
 * approval engine), by the stage each is waiting at. Pending documents nobody
 * has acted on yet wait at stage 1, so they are added there by the caller.
 */
async function documentStageLoad(feature: string, units: string[]): Promise<{ load: ApprovalStageLoad[]; inProgress: number }> {
  const aliases = featureAliases(feature);
  const stages = await db().documentApproval.findMany({
    where: { feature: { in: aliases }, status: "PENDING", OR: [{ businessUnitId: null }, { businessUnitId: { in: units } }] },
    select: { documentId: true, stageNo: true, stageName: true },
    orderBy: { stageNo: "asc" },
  });
  const current = new Map<string, { stageNo: number; name: string }>();
  for (const s of stages) if (!current.has(s.documentId)) current.set(s.documentId, { stageNo: s.stageNo, name: s.stageName });
  return { load: tallyStages(current.values()), inProgress: current.size };
}

function tallyStages(current: Iterable<{ stageNo: number; name: string }>): ApprovalStageLoad[] {
  const byStage = new Map<number, ApprovalStageLoad>();
  for (const { stageNo, name } of current) {
    const entry = byStage.get(stageNo) ?? { stageNo, name, pending: 0 };
    entry.pending += 1;
    byStage.set(stageNo, entry);
  }
  return [...byStage.values()].sort((a, b) => a.stageNo - b.stageNo);
}

/**
 * Which categories the user approves in. Null means every category (master, or
 * an actor without permission grants such as a system caller).
 */
async function approvableSourceIds(actor: Actor): Promise<Set<string> | null> {
  if (actor.isMaster || !actor.grants) return null;
  const grants = actor.grants;
  const employeeIds = (await db().employee.findMany({ where: { userId: actor.id }, select: { id: true } })).map((e) => e.id);
  const isMe = { OR: [{ userId: actor.id }, ...(employeeIds.length ? [{ employeeId: { in: employeeIds } }] : [])] };
  const [configured, mine] = await Promise.all([
    db().approvalPipeline.findMany({ select: { feature: true } }),
    db().approvalPipeline.findMany({
      where: {
        OR: [
          { superApproverUserId: actor.id },
          ...(employeeIds.length ? [{ superApproverEmployeeId: { in: employeeIds } }] : []),
          { stages: { some: { approvers: { some: isMe } } } },
        ],
      },
      select: { feature: true },
    }),
  ]);
  const expand = (rows: { feature: string }[]) => new Set(rows.flatMap((r) => [r.feature, ...featureAliases(r.feature)]));
  const hasPipeline = expand(configured);
  const approves = expand(mine);
  return new Set(
    SOURCES.filter((s) =>
      s.pipelineFeature && hasPipeline.has(s.pipelineFeature) ? approves.has(s.pipelineFeature) : grantsAllow(grants, s.href, "approve"),
    ).map((s) => s.id),
  );
}

export async function getApprovalSummary(actor: Actor): Promise<ApprovalSummary> {
  const approvable = await approvableSourceIds(actor);
  const visible = SOURCES.filter((s) => !approvable || approvable.has(s.id));
  const units = await scopedBusinessUnitIds(actor);

  const [pipelines, results] = await Promise.all([
    db().approvalPipeline.findMany({
      select: {
        id: true,
        name: true,
        feature: true,
        superApproverUserId: true,
        superApproverEmployeeId: true,
        _count: { select: { stages: true } },
        stages: { select: { stageNo: true, name: true }, orderBy: { stageNo: "asc" }, take: 1 },
      },
      // Same pipeline the engine uses when a feature has several: the latest updated.
      orderBy: { updatedAt: "desc" },
    }),
    Promise.all(
      visible.map(async (source) => {
        const [statusRows, oldest, stageLoad, engineLoad] = await Promise.all([
          source.counts(units, actor),
          source.oldest(units, OLDEST_PER_SOURCE, actor),
          source.id === "production-order" ? productionStageLoad(units) : Promise.resolve(null),
          source.pipelineFeature && source.id !== "production-order" ? documentStageLoad(source.pipelineFeature, units) : Promise.resolve(null),
        ]);
        return { source, statusRows, oldest, stageLoad, engineLoad };
      }),
    ),
  ]);

  const pipelineByFeature = new Map<string, (typeof pipelines)[number]>();
  for (const p of pipelines) {
    if (!pipelineByFeature.has(p.feature)) pipelineByFeature.set(p.feature, p);
    for (const alias of featureAliases(p.feature)) {
      if (!pipelineByFeature.has(alias)) pipelineByFeature.set(alias, p);
    }
  }

  const categories: ApprovalCategory[] = results.map(({ source, statusRows, stageLoad: productionLoad, engineLoad }) => {
    const pipeline = source.pipelineFeature ? pipelineByFeature.get(source.pipelineFeature) : undefined;
    const counts = bucket(source, statusRows);
    let stageLoad = productionLoad;
    if (engineLoad && pipeline && pipeline._count.stages > 0) {
      // Pending documents nobody has acted on yet are waiting at the pipeline's first stage.
      const notStarted = Math.max(0, counts.pending - engineLoad.inProgress);
      const first = pipeline.stages[0];
      const load = [...engineLoad.load];
      if (notStarted > 0 && first) {
        const at1 = load.find((s) => s.stageNo === 1);
        if (at1) at1.pending += notStarted;
        else load.unshift({ stageNo: 1, name: first.name, pending: notStarted });
      }
      stageLoad = load;
    }
    return {
      id: source.id,
      module: source.module,
      label: source.label,
      href: source.link ?? source.href,
      ...counts,
      pipelineConfigurable: source.pipelineFeature !== null,
      pipeline: pipeline
        ? { id: pipeline.id, name: pipeline.name, stages: pipeline._count.stages, hasSuperApprover: !!(pipeline.superApproverUserId || pipeline.superApproverEmployeeId) }
        : null,
      stageLoad,
    };
  });

  const oldestPending: PendingDocument[] = results
    .flatMap(({ source, oldest }) =>
      oldest.map((doc) => ({
        id: doc.id,
        categoryId: source.id,
        category: source.label,
        module: source.module,
        href: source.link ?? source.href,
        reference: doc.reference,
        createdAt: doc.createdAt.toISOString(),
      })),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(0, OLDEST_TOTAL);

  return { generatedAt: new Date().toISOString(), categories, oldestPending };
}

/** Pending documents of one category, oldest first, for approving from the Multilayer Approval page. */
export async function getPendingDocuments(actor: Actor, categoryId: string): Promise<PendingList> {
  const source = SOURCES.find((s) => s.id === categoryId);
  if (!source) throw notFound("Approval category");
  const approvable = await approvableSourceIds(actor);
  if (approvable && !approvable.has(source.id)) throw notFound("Approval category");
  const units = await scopedBusinessUnitIds(actor);
  const docs = await source.oldest(units, LIST_LIMIT + 1, actor);
  const listed = docs.slice(0, LIST_LIMIT);
  const details = source.details ? await source.details(listed.map((d) => d.id)) : null;
  return {
    categoryId: source.id,
    truncated: docs.length > LIST_LIMIT,
    documents: listed.map((d) => ({ id: d.id, reference: d.reference, createdAt: d.createdAt.toISOString(), version: d.version ?? null, details: details?.get(d.id) ?? null })),
  };
}
