import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { can, type Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { resolvePurchaseOrgScope } from "@/lib/purchase-store/governance";

/**
 * ERP records that can be shared into a Connect chat. Cards are always built on the
 * server from the database — never taken from the browser — and only for records the
 * user may view: page permission, their business units and (under Org Access) offices.
 */

export type ErpCardType = "PURCHASE_ORDER" | "REQUISITION";

export interface ErpCard {
  id: string;
  type: ErpCardType;
  code: string;
  title: string;
  subtitle: string;
  amount: string;
  status: string;
  link: string;
}

const money = (v: unknown) => Number(v ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function scopeWhere(actor: Actor) {
  const [unitIds, org] = await Promise.all([scopedBusinessUnitIds(actor), resolvePurchaseOrgScope(actor)]);
  const units = org.restricted && org.businessUnitIds ? unitIds.filter((u) => org.businessUnitIds!.includes(u)) : unitIds;
  return {
    businessUnitId: { in: units },
    ...(org.restricted && org.officeIds ? { officeId: { in: org.officeIds } } : {}),
  };
}

const orderSelect = { id: true, number: true, status: true, totalAmount: true, createdBy: true } as const;
const requisitionSelect = { id: true, number: true, status: true, totalEstimated: true, department: true, requestedBy: true } as const;

type OrderRow = { id: string; number: string; status: string; totalAmount: unknown; createdBy: string | null };
type RequisitionRow = { id: string; number: string; status: string; totalEstimated: unknown; department: string | null; requestedBy: string | null };

const orderCard = (po: OrderRow): ErpCard => ({
  id: po.id,
  type: "PURCHASE_ORDER",
  code: po.number,
  title: `Purchase Order • BDT ${money(po.totalAmount)}`,
  subtitle: `Status: ${po.status} • Created by: ${po.createdBy || "System"}`,
  amount: `৳ ${money(po.totalAmount)}`,
  status: po.status,
  link: "/purchase/orders",
});

const requisitionCard = (pr: RequisitionRow): ErpCard => ({
  id: pr.id,
  type: "REQUISITION",
  code: pr.number,
  title: `Requisition • ${pr.department || "Procurement"}`,
  subtitle: `Status: ${pr.status} • Requested by: ${pr.requestedBy || "User"}`,
  amount: `৳ ${money(pr.totalEstimated)}`,
  status: pr.status,
  link: "/purchase/requisitions",
});

/** Recent records the user may share (up to 20 of each kind). */
export async function listErpCards(actor: Actor): Promise<ErpCard[]> {
  const where = await scopeWhere(actor);
  const [orders, requisitions] = await Promise.all([
    can(actor, "/purchase/orders")
      ? db().purchaseOrder.findMany({ where, orderBy: { createdAt: "desc" }, take: 20, select: orderSelect })
      : [],
    can(actor, "/purchase/requisitions")
      ? db().purchaseRequisition.findMany({ where, orderBy: { createdAt: "desc" }, take: 20, select: requisitionSelect })
      : [],
  ]);
  return [...orders.map((o) => orderCard(o as OrderRow)), ...requisitions.map((r) => requisitionCard(r as RequisitionRow))];
}

/** One record as a card, or null when it does not exist or the user may not see it. */
export async function loadErpCard(actor: Actor, type: unknown, id: unknown): Promise<ErpCard | null> {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const where = { ...(await scopeWhere(actor)), id };
  if (type === "PURCHASE_ORDER" && can(actor, "/purchase/orders")) {
    const po = await db().purchaseOrder.findFirst({ where, select: orderSelect });
    return po ? orderCard(po as OrderRow) : null;
  }
  if (type === "REQUISITION" && can(actor, "/purchase/requisitions")) {
    const pr = await db().purchaseRequisition.findFirst({ where, select: requisitionSelect });
    return pr ? requisitionCard(pr as RequisitionRow) : null;
  }
  return null;
}
