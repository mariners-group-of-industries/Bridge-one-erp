import { Prisma } from "@/generated/prisma/client";
import { badRequest } from "@/lib/api/errors";
import { nextMonthlyDocNo } from "@/lib/doc-serial";
import { applyVoucherLinesToAccounts } from "./accounts-service";
import { db } from "@/lib/prisma/client";
import {
  POSTING_KEYS,
  assetCapitalizationLines,
  assetDepreciationLines,
  assetDisposalLines,
  assetMaintenanceLines,
  assetPurchaseLines,
  assetRevaluationLines,
  billLines,
  clean,
  collectionLines,
  fiscalYearOf,
  isBalanced,
  payrollLines,
  periodEndDate,
  expenseIssueLines,
  productionIssueLines,
  productionLines,
  receiptLines,
  reverse,
  saleLines,
  stockValueLines,
  supplierPaymentLines,
  type Journal,
  type PostingKey,
  type RuleLine,
} from "./posting-rules";

/**
 * Posts documents of every module to the general ledger. Each document makes
 * one voucher (JournalVoucher.sourceType + sourceId, unique), so running the
 * sweep again posts only what is new; a document whose roles are not mapped yet
 * waits until they are. A cancelled document that was posted gets a reversing
 * voucher ("<TYPE>_CANCEL").
 */

const num = (value: unknown) => Number(value ?? 0);
const cost = (lines: { qty: unknown; item: { purchasePrice: unknown } }[]) =>
  lines.reduce((t, l) => t + num(l.qty) * num(l.item.purchasePrice), 0);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BATCH = 500;

interface Pending {
  id: string;
  journal: Journal;
}

interface SourceDef {
  type: string;
  label: string;
  /** Documents to post, other than those already posted. */
  pending: (posted: string[]) => Promise<Pending[]>;
  /** Posted documents that have since been cancelled. */
  cancelled?: (posted: string[]) => Promise<string[]>;
}

const COLLECTION_SELECT = {
  id: true,
  number: true,
  collectionDate: true,
  officeId: true,
  amount: true,
  method: true,
  reference: true,
  moneyReceiptNo: true,
  narration: true,
  cashAccountId: true,
  adjustAccountId: true,
  customer: { select: { id: true, name: true } },
  deductions: { select: { accountId: true, amount: true } },
} as const;
type CollectionForJournal = Prisma.SalesCollectionGetPayload<{
  select: typeof COLLECTION_SELECT;
}>;

/** A customer collection's voucher: cash / bank debit, receivable credit (less bank deductions). */
function collectionJournal(c: CollectionForJournal): Journal {
  const isCash = c.method === "CASH";
  const modeLabel = isCash ? "Cash Receive" : "Bank Receive";
  const trRef = (c.reference || c.moneyReceiptNo || "").trim();
  // The transaction id the user typed in Narration follows the voucher number, labelled "ID"
  // (e.g. "Bank Receive- BR-1104261200004 ID 537770628"); not doubled when they typed "ID" themselves.
  const typed = (c.narration ?? "").trim();
  const id = typed && !/^ID\b/i.test(typed) ? `ID ${typed}` : typed;
  const tail = `${id ? ` ${id}` : ""}${trRef ? ` TrId-${trRef}` : ""}`;
  return {
    date: c.collectionDate,
    number: c.number,
    voucherPrefix: isCash ? "CR" : "BR",
    narration: `${modeLabel}- ${c.number}${tail}`,
    narrationForVoucher: (voucherNo) => `${modeLabel}- ${voucherNo}${tail}`,
    officeId: c.officeId,
    partner: {
      type: "CUSTOMER" as const,
      id: c.customer.id,
      name: c.customer.name,
    },
    lines: collectionLines({
      amount: num(c.amount),
      method: c.method,
      cashAccountId: c.cashAccountId,
      adjustAccountId: c.adjustAccountId,
      deductions: c.deductions.map((d) => ({
        accountId: d.accountId,
        amount: num(d.amount),
      })),
    }),
  };
}

const notIn = (posted: string[]) =>
  posted.length ? { id: { notIn: posted } } : {};
const itemCost = {
  select: { qty: true, item: { select: { purchasePrice: true } } },
} as const;

/** Default (HO or first) office per Business Unit so BU-level bills/payments stay scoped to their BU. */
async function buDefaultOfficeMap(): Promise<Map<string, string>> {
  const offices = await db().office.findMany({
    select: { id: true, name: true, businessUnitId: true },
    orderBy: [{ name: "asc" }],
  });
  const map = new Map<string, string>();
  for (const o of offices) {
    const prev = map.get(o.businessUnitId);
    const isHo = /(?:^|[^a-z])ho(?:[^a-z]|$)/i.test(o.name);
    if (!prev || isHo) map.set(o.businessUnitId, o.id);
  }
  return map;
}

/** Equity opening offset account (Partner Old Balance / Retained Earnings) for OB-* supplier bills. */
async function openingPayableOffsetAccountId(): Promise<string | null> {
  const candidates = await db().account.findMany({
    where: {
      isGroup: false,
      status: "ACTIVE",
      OR: [{ code: "30201003" }, { code: "3020" }, { accountType: "EQUITY" }],
    },
    select: { id: true, code: true },
    orderBy: { code: "asc" },
  });
  return (
    candidates.find((a) => a.code === "30201003")?.id ??
    candidates.find((a) => a.code === "3020")?.id ??
    candidates[0]?.id ??
    null
  );
}

const isOpeningPayableBill = (b: { number: string; remarks: string | null }) =>
  /^OB-/i.test(b.number) || (b.remarks ?? "").toLowerCase().includes("opening payable balance");

const SOURCES: SourceDef[] = [
  {
    type: "SALES_DELIVERY",
    label: "Sales invoices (deliveries)",
    pending: async (posted) =>
      (
        await db().salesDelivery.findMany({
          where: { status: "SUBMITTED", ...notIn(posted) },
          select: {
            id: true,
            number: true,
            deliveryDate: true,
            officeId: true,
            confirmation: true,
            totalAmount: true,
            vatAmount: true,
            customer: { select: { id: true, name: true } },
            salesOrder: { select: { number: true } },
            lines: itemCost,
          },
          take: BATCH,
        })
      ).map((d) => {
        const verb =
          d.confirmation === "CONFIRMED" ? "Sales Confirm to" : "Sales to";
        const soPart = d.salesOrder?.number
          ? `, Sales Order:${d.salesOrder.number}`
          : "";
        return {
          id: d.id,
          journal: {
            date: d.deliveryDate,
            number: d.number,
            narration: `${verb} ${d.customer.name} Sales Invoice :${d.number}${soPart}`,
            officeId: d.officeId,
            partner: {
              type: "CUSTOMER" as const,
              id: d.customer.id,
              name: d.customer.name,
            },
            lines: saleLines({
              total: num(d.totalAmount),
              vat: num(d.vatAmount),
              cost: cost(d.lines),
            }),
          },
        };
      }),
    cancelled: async (posted) =>
      posted.length
        ? (
            await db().salesDelivery.findMany({
              where: { id: { in: posted }, status: "CANCELLED" },
              select: { id: true },
            })
          ).map((d) => d.id)
        : [],
  },
  {
    type: "SALES_RETURN",
    label: "Sales returns",
    pending: async (posted) =>
      (
        await db().salesReturn.findMany({
          where: { status: "SUBMITTED", ...notIn(posted) },
          select: {
            id: true,
            number: true,
            returnDate: true,
            officeId: true,
            totalAmount: true,
            vatAmount: true,
            customer: { select: { id: true, name: true } },
            delivery: { select: { number: true } },
            lines: itemCost,
          },
          take: BATCH,
        })
      ).map((r) => ({
        id: r.id,
        journal: {
          date: r.returnDate,
          number: r.number,
          narration: `Sales Return to ${r.customer.name} with Receive code:${r.number}${r.delivery?.number ? `, Sales Invoice:${r.delivery.number}` : ""}`,
          officeId: r.officeId,
          partner: {
            type: "CUSTOMER" as const,
            id: r.customer.id,
            name: r.customer.name,
          },
          lines: reverse(
            saleLines({
              total: num(r.totalAmount),
              vat: num(r.vatAmount),
              cost: cost(r.lines),
            }),
          ),
        },
      })),
    cancelled: async (posted) =>
      posted.length
        ? (
            await db().salesReturn.findMany({
              where: { id: { in: posted }, status: "CANCELLED" },
              select: { id: true },
            })
          ).map((d) => d.id)
        : [],
  },
  {
    type: "SALES_COLLECTION",
    label: "Customer collections",
    pending: async (posted) =>
      (
        await db().salesCollection.findMany({
          where: { status: "SUBMITTED", ...notIn(posted) },
          select: COLLECTION_SELECT,
          take: BATCH,
        })
      ).map((c) => ({ id: c.id, journal: collectionJournal(c) })),
    cancelled: async (posted) =>
      posted.length
        ? (
            await db().salesCollection.findMany({
              where: { id: { in: posted }, status: "CANCELLED" },
              select: { id: true },
            })
          ).map((d) => d.id)
        : [],
  },
  {
    type: "PURCHASE_RECEIPT",
    label: "Goods receipts",
    pending: async (posted) => {
      const [receipts, officeByBu] = await Promise.all([
        db().goodsReceipt.findMany({
          where: { status: "RECEIVED", ...notIn(posted) },
          select: {
            id: true,
            number: true,
            receiveDate: true,
            businessUnitId: true,
            officeId: true,
            totalAmount: true,
            supplier: { select: { id: true, name: true } },
            order: { select: { number: true } },
          },
          take: BATCH,
        }),
        buDefaultOfficeMap(),
      ]);
      return receipts.map((g) => ({
        id: g.id,
        journal: {
          date: g.receiveDate,
          number: g.number,
          narration: `Purchase From ${g.supplier.name} GRN :${g.number}${g.order?.number ? `, PO:${g.order.number}` : ""}`,
          officeId: g.officeId ?? officeByBu.get(g.businessUnitId) ?? null,
          partner: {
            type: "SUPPLIER" as const,
            id: g.supplier.id,
            name: g.supplier.name,
          },
          lines: receiptLines(num(g.totalAmount)),
        },
      }));
    },
    cancelled: async (posted) =>
      posted.length
        ? (
            await db().goodsReceipt.findMany({
              where: { id: { in: posted }, status: "CANCELLED" },
              select: { id: true },
            })
          ).map((d) => d.id)
        : [],
  },
  {
    type: "PURCHASE_RETURN",
    label: "Purchase returns",
    pending: async (posted) => {
      const [returns, officeByBu] = await Promise.all([
        db().purchaseReturn.findMany({
          where: { status: "COMPLETED", ...notIn(posted) },
          select: {
            id: true,
            number: true,
            returnDate: true,
            businessUnitId: true,
            officeId: true,
            totalAmount: true,
            supplier: { select: { id: true, name: true } },
            receipt: { select: { number: true } },
          },
          take: BATCH,
        }),
        buDefaultOfficeMap(),
      ]);
      return returns.map((r) => ({
        id: r.id,
        journal: {
          date: r.returnDate,
          number: r.number,
          narration: `Purchase Return to ${r.supplier.name} Return :${r.number}${r.receipt?.number ? `, GRN:${r.receipt.number}` : ""}`,
          officeId: r.officeId ?? officeByBu.get(r.businessUnitId) ?? null,
          partner: {
            type: "SUPPLIER" as const,
            id: r.supplier.id,
            name: r.supplier.name,
          },
          lines: reverse(receiptLines(num(r.totalAmount))),
        },
      }));
    },
    cancelled: async (posted) =>
      posted.length
        ? (
            await db().purchaseReturn.findMany({
              where: { id: { in: posted }, status: "CANCELLED" },
              select: { id: true },
            })
          ).map((r) => r.id)
        : [],
  },
  {
    type: "SUPPLIER_BILL",
    label: "Supplier bills without goods",
    pending: async (posted) => {
      const [bills, officeByBu, openingOffsetId] = await Promise.all([
        db().supplierBill.findMany({
          where: {
            receiptId: null,
            status: { not: "CANCELLED" },
            ...notIn(posted),
          },
          select: {
            id: true,
            businessUnitId: true,
            number: true,
            billDate: true,
            amount: true,
            remarks: true,
            supplier: { select: { id: true, name: true } },
          },
          take: BATCH,
        }),
        buDefaultOfficeMap(),
        openingPayableOffsetAccountId(),
      ]);
      return bills.map((b) => {
        const amt = Math.round(num(b.amount) * 100) / 100;
        const lines =
          isOpeningPayableBill(b) && openingOffsetId
            ? clean([
                { accountId: openingOffsetId, debit: amt, credit: 0, narration: "Opening payable offset" },
                { key: "PAYABLE", debit: 0, credit: amt },
              ])
            : billLines(amt);
        return {
          id: b.id,
          journal: {
            date: b.billDate,
            number: b.number,
            narration: isOpeningPayableBill(b)
              ? `Opening Payable Balance (${b.supplier.name}) Bill :${b.number}`
              : `Supplier Bill from ${b.supplier.name} Bill :${b.number}`,
            officeId: officeByBu.get(b.businessUnitId) ?? null,
            partner: {
              type: "SUPPLIER" as const,
              id: b.supplier.id,
              name: b.supplier.name,
            },
            lines,
          },
        };
      });
    },
    cancelled: async (posted) =>
      posted.length
        ? (
            await db().supplierBill.findMany({
              where: { id: { in: posted }, status: "CANCELLED" },
              select: { id: true },
            })
          ).map((d) => d.id)
        : [],
  },
  {
    type: "SUPPLIER_PAYMENT",
    label: "Supplier payments",
    pending: async (posted) => {
      const [payments, officeByBu] = await Promise.all([
        db().supplierPayment.findMany({
          where: { status: "PAID", ...notIn(posted) },
          select: {
            id: true,
            businessUnitId: true,
            number: true,
            paymentDate: true,
            officeId: true,
            amount: true,
            method: true,
            referenceNumber: true,
            cashAccountId: true,
            supplier: { select: { id: true, name: true } },
            receipt: { select: { number: true } },
            bill: { select: { number: true } },
            bankAccount: { select: { glAccountId: true } },
          },
          take: BATCH,
        }),
        buDefaultOfficeMap(),
      ]);
      return payments.map((p) => {
        const refDoc = p.receipt?.number ?? p.bill?.number ?? p.number;
        const trRef = p.referenceNumber ? ` Ref-${p.referenceNumber}` : "";
        return {
          id: p.id,
          journal: {
            date: p.paymentDate,
            number: p.number,
            voucherPrefix: p.method === "CASH" ? "CP" : "BP",
            narration: `Due Payment for: ${refDoc} (${p.supplier.name})${trRef}`,
            officeId: p.officeId ?? officeByBu.get(p.businessUnitId) ?? null,
            partner: {
              type: "SUPPLIER" as const,
              id: p.supplier.id,
              name: p.supplier.name,
            },
            lines: supplierPaymentLines(
              num(p.amount),
              p.method,
              p.cashAccountId ?? p.bankAccount?.glAccountId,
            ),
          },
        };
      });
    },
    cancelled: async (posted) =>
      posted.length
        ? (
            await db().supplierPayment.findMany({
              where: { id: { in: posted }, status: "CANCELLED" },
              select: { id: true },
            })
          ).map((d) => d.id)
        : [],
  },
  {
    type: "POS_SALE",
    label: "POS sales",
    // Every sale posts when made; a void posts its own reversal (POS_SALE_CANCEL).
    pending: async (posted) => {
      const [sales, hasPosRevenue] = await Promise.all([
        db().posSale.findMany({
          where: notIn(posted),
          select: {
            id: true,
            number: true,
            saleDate: true,
            total: true,
            vatAmount: true,
            paymentMethod: true,
            promotions: true,
            lines: { select: { qty: true, item: { select: { purchasePrice: true, itemType: true } } } },
            warehouse: { select: { officeId: true } },
          },
          take: BATCH,
        }),
        db().postingAccount.findUnique({ where: { key: "POS_SALES_REVENUE" }, select: { key: true } }),
      ]);
      const revenueKey: PostingKey = hasPosRevenue ? "POS_SALES_REVENUE" : "SALES_REVENUE";
      return sales.map((s) => {
        // Service items (e.g. restaurant dishes) are sold without stock entries, so skip COGS/Inventory lines for them.
        const stockedLines = s.lines.filter((l) => (l.item.itemType ?? "").trim().toLowerCase() !== "service");
        const promo = (s.promotions && typeof s.promotions === "object" && !Array.isArray(s.promotions)
          ? s.promotions
          : {}) as { netPaymentSplits?: Array<{ method?: string; amount?: number }>; amountDue?: number; voucherAmount?: number; pointsAmount?: number; stockCost?: number; recipeCost?: number };
        let debitLines: { key: PostingKey; amount: number }[] | undefined;
        let label = String(s.paymentMethod);
        if (Array.isArray(promo.netPaymentSplits) && promo.netPaymentSplits.length > 0) {
          let cashAmt = 0;
          let bankAmt = 0;
          let dueAmt = 0;
          let voucherAmt = 0;
          for (const sp of promo.netPaymentSplits) {
            const amt = num(sp.amount);
            if (sp.method === "CASH") cashAmt += amt;
            else if (sp.method === "DUE") dueAmt += amt;
            else if (sp.method === "VOUCHER") voucherAmt += amt;
            else bankAmt += amt;
          }
          debitLines = [];
          if (cashAmt > 0.004) debitLines.push({ key: "CASH", amount: cashAmt });
          if (bankAmt > 0.004) debitLines.push({ key: "BANK", amount: bankAmt });
          if (dueAmt > 0.004) debitLines.push({ key: "RECEIVABLE", amount: dueAmt });
          if (voucherAmt > 0.004) debitLines.push({ key: "POS_VOUCHER_LIABILITY", amount: voucherAmt });
          if (promo.netPaymentSplits.length > 1) label = "SPLIT";
        }
        if (!debitLines) debitLines = [{
          key: s.paymentMethod === "CASH" ? "CASH" : s.paymentMethod === "DUE" ? "RECEIVABLE" : s.paymentMethod === "VOUCHER" ? "POS_VOUCHER_LIABILITY" : "BANK",
          amount: promo.amountDue === undefined ? num(s.total) : num(promo.amountDue),
        }];
        return {
          id: s.id,
          journal: {
            date: s.saleDate,
            number: s.number,
            narration: `POS sale ${s.number} (${label})`,
            officeId: s.warehouse.officeId,
            lines: saleLines({
              total: num(s.total),
              vat: num(s.vatAmount),
              cost: promo.stockCost === undefined ? cost(stockedLines) + num(promo.recipeCost) : num(promo.stockCost),
              debitKey: s.paymentMethod === "CASH" ? "CASH" : s.paymentMethod === "DUE" ? "RECEIVABLE" : "BANK",
              debitLines,
              redemptionLines: [
                { key: "POS_VOUCHER_LIABILITY", amount: num(promo.voucherAmount) },
                { key: "POS_LOYALTY_EXPENSE", amount: num(promo.pointsAmount) },
              ],
              revenueKey,
            }),
          },
        };
      });
    },
    cancelled: async (posted) =>
      posted.length
        ? (
            await db().posSale.findMany({
              where: { id: { in: posted }, status: "VOIDED" },
              select: { id: true },
            })
          ).map((d) => d.id)
        : [],
  },
  {
    type: "POS_SALE_RETURN",
    label: "POS part returns (credit notes)",
    // The bill's own journal, reversed for the returned share: revenue and VAT back, the refund out,
    // restocked goods back into inventory. Store credit goes to the gift voucher liability.
    pending: async (posted) => {
      const [rows, hasPosRevenue] = await Promise.all([
        db().posSaleReturn.findMany({
          where: notIn(posted),
          select: {
            id: true,
            number: true,
            returnDate: true,
            total: true,
            vatAmount: true,
            refundAmount: true,
            refundMethod: true,
            restockCost: true,
            dueReduced: true,
            voucherRestored: true,
            pointsRestored: true,
            sale: { select: { number: true, total: true, promotions: true, warehouse: { select: { officeId: true } } } },
          },
          take: BATCH,
        }),
        db().postingAccount.findUnique({ where: { key: "POS_SALES_REVENUE" }, select: { key: true } }),
      ]);
      const revenueKey: PostingKey = hasPosRevenue ? "POS_SALES_REVENUE" : "SALES_REVENUE";
      return rows.map((r) => {
        const promo = (r.sale.promotions && typeof r.sale.promotions === "object" && !Array.isArray(r.sale.promotions)
          ? r.sale.promotions
          : {}) as { voucherAmount?: number; pointsAmount?: number };
        const total = num(r.total);
        const refund = num(r.refundAmount);
        // Part of the share that cut the customer's Due: it comes off the receivable, not the till.
        const due = num(r.dueReduced);
        // What vouchers / points paid of the returned share: it reverses their lines (the voucher
        // value goes back on the voucher, the points back to the customer).
        const kept = Math.round((total - refund - due) * 100) / 100;
        const voucher = num(promo.voucherAmount);
        const points = num(promo.pointsAmount);
        const exact = num(r.voucherRestored) > 0 || r.pointsRestored > 0;
        const voucherShare = exact
          ? Math.min(kept, num(r.voucherRestored))
          : voucher + points > 0
            ? Math.round(((kept * voucher) / (voucher + points)) * 100) / 100
            : 0;
        const refundKey: PostingKey =
          r.refundMethod === "CASH" ? "CASH" : r.refundMethod === "VOUCHER" ? "POS_VOUCHER_LIABILITY" : r.refundMethod === "DUE" ? "RECEIVABLE" : "BANK";
        const promos = voucher + points > 0;
        const debitLines = [
          { key: refundKey, amount: promos ? refund : Math.round((total - due) * 100) / 100 },
          { key: "RECEIVABLE" as PostingKey, amount: due },
        ]; // zero lines are dropped by saleLines (an empty list would fall back to Receivable)
        return {
          id: r.id,
          journal: {
            date: r.returnDate,
            number: r.number,
            narration: `POS return ${r.number} of ${r.sale.number} (${r.refundMethod === "VOUCHER" ? "store credit" : r.refundMethod})`,
            officeId: r.sale.warehouse.officeId,
            lines: reverse(
              saleLines({
                total,
                vat: num(r.vatAmount),
                cost: num(r.restockCost),
                debitLines,
                redemptionLines:
                  promos
                    ? [
                        { key: "POS_VOUCHER_LIABILITY", amount: voucherShare },
                        { key: "POS_LOYALTY_EXPENSE", amount: kept - voucherShare },
                      ]
                    : [],
                revenueKey,
              }),
            ),
          },
        };
      });
    },
  },
  {
    type: "POS_GIFT_CARD",
    label: "POS gift cards sold",
    // Money taken for a card is owed to the holder until it is spent (gift voucher liability).
    pending: async (posted) => {
      const rows = await db().posGiftCardTxn.findMany({
        where: { type: "ISSUE", ...notIn(posted) },
        select: { id: true, amount: true, paymentMethod: true, createdAt: true, businessUnitId: true, counterId: true, card: { select: { code: true } } },
        take: BATCH,
      });
      if (!rows.length) return [];
      const counterIds = [...new Set(rows.map((r) => r.counterId).filter((id): id is string => Boolean(id)))];
      const [counters, officeByBu] = await Promise.all([
        counterIds.length
          ? db().posCounter.findMany({ where: { id: { in: counterIds } }, select: { id: true, warehouse: { select: { officeId: true } } } })
          : Promise.resolve([]),
        buDefaultOfficeMap(),
      ]);
      const officeByCounter = new Map(counters.map((c) => [c.id, c.warehouse.officeId]));
      return rows.map((r) => {
        const cash = (r.paymentMethod ?? "CASH") === "CASH";
        const amount = num(r.amount);
        return {
          id: r.id,
          journal: {
            date: r.createdAt,
            number: `GC-${r.card.code}`,
            voucherPrefix: cash ? "CR" : "BR",
            narration: `Gift card ${r.card.code} sold (${r.paymentMethod ?? "CASH"})`,
            officeId: (r.counterId ? officeByCounter.get(r.counterId) : undefined) ?? officeByBu.get(r.businessUnitId) ?? null,
            lines: [
              { key: (cash ? "CASH" : "BANK") as PostingKey, debit: Math.round(amount * 100) / 100, credit: 0 },
              { key: "POS_VOUCHER_LIABILITY" as PostingKey, debit: 0, credit: Math.round(amount * 100) / 100 },
            ],
          },
        };
      });
    },
  },
  {
    type: "POS_DUE_COLLECTION",
    label: "POS customer due collections",
    pending: async (posted) => {
      const logs = await db().posActivityLog.findMany({
        where: { type: "DUE_COLLECTION", ...notIn(posted) },
        select: {
          id: true,
          businessUnitId: true,
          counterId: true,
          createdAt: true,
          amount: true,
          customer: true,
          reference: true,
          reason: true,
        },
        take: BATCH,
      });
      if (!logs.length) return [];
      const counterIds = [...new Set(logs.map((l) => l.counterId).filter((id): id is string => Boolean(id)))];
      const [counters, officeByBu] = await Promise.all([
        counterIds.length
          ? db().posCounter.findMany({
              where: { id: { in: counterIds } },
              select: { id: true, warehouse: { select: { officeId: true } } },
            })
          : Promise.resolve([]),
        buDefaultOfficeMap(),
      ]);
      const officeByCounter = new Map(counters.map((c) => [c.id, c.warehouse.officeId]));
      return logs.map((l) => {
        const method = String(l.reason ?? "").split("·")[0].trim().toUpperCase() || "CASH";
        const isCash = method === "CASH";
        return {
          id: l.id,
          journal: {
            date: l.createdAt,
            number: l.reference || l.id.slice(0, 8).toUpperCase(),
            voucherPrefix: isCash ? "CR" : "BR",
            narration: `POS Due Collection (${l.customer || "Customer"}) · ${method}`,
            officeId: (l.counterId ? officeByCounter.get(l.counterId) : undefined) ?? officeByBu.get(l.businessUnitId) ?? null,
            lines: collectionLines({ amount: num(l.amount), method, deductions: [] }),
          },
        };
      });
    },
  },
  {
    type: "INVENTORY",
    label: "Stock updates, store issues and conversions",
    pending: async (posted) => {
      const docs = await db().inventoryDocument.findMany({
        where: {
          type: { in: ["STOCK_UPDATE", "STORE_ISSUE", "CONVERSION"] },
          status: "COMPLETED",
          ...notIn(posted),
        },
        select: {
          id: true,
          type: true,
          number: true,
          docDate: true,
          meta: true,
          warehouse: { select: { officeId: true } },
          request: { select: { meta: true } },
          lines: {
            select: {
              qty: true,
              toQty: true,
              item: { select: { purchasePrice: true } },
              toItem: { select: { purchasePrice: true } },
            },
          },
        },
        take: BATCH,
      });
      // A store issue is charged to its "Issue For" expense account when that is a ledger account.
      const issueFor = (d: (typeof docs)[number]) => {
        const id = (d.meta as { issueForId?: unknown } | null)?.issueForId;
        return d.type === "STORE_ISSUE" && typeof id === "string" ? id : null;
      };
      const wanted = [
        ...new Set(
          docs
            .map(issueFor)
            .filter((id): id is string => !!id && UUID.test(id)),
        ),
      ];
      const ledgers = new Set(
        wanted.length
          ? (
              await db().account.findMany({
                where: { id: { in: wanted }, isGroup: false },
                select: { id: true },
              })
            ).map((a) => a.id)
          : [],
      );
      return docs.map((d) => {
        // At cost: updates add (or remove) their value, issues remove it, conversions post the difference.
        const value = d.lines.reduce((t, l) => {
          const out = num(l.qty) * num(l.item.purchasePrice);
          if (d.type === "STORE_ISSUE") return t - out;
          if (d.type === "CONVERSION")
            return t + num(l.toQty) * num(l.toItem?.purchasePrice) - out;
          return t + out;
        }, 0);
        // An issue against a production order's requisition moves the materials into work in progress, not to expense.
        const meta = d.request?.meta as
          { productionOrderId?: unknown } | null | undefined;
        const toProduction =
          d.type === "STORE_ISSUE" &&
          typeof meta?.productionOrderId === "string";
        return {
          id: d.id,
          journal: {
            date: d.docDate,
            number: d.number,
            narration: toProduction
              ? `Store issue ${d.number} to production`
              : `Inventory ${d.number}`,
            officeId: d.warehouse?.officeId,
            lines: toProduction
              ? productionIssueLines(-value)
              : ledgers.has(issueFor(d) ?? "")
                ? expenseIssueLines(issueFor(d)!, -value)
                : stockValueLines(value),
          },
        };
      });
    },
  },
  {
    type: "PRODUCTION_ENTRY",
    label: "Production entries",
    pending: async (posted) => {
      const entries = await db().productionEntry.findMany({
        where: { status: "POSTED", ...notIn(posted) },
        select: {
          id: true,
          number: true,
          productionDate: true,
          officeId: true,
          materials: {
            select: {
              itemId: true,
              actualQty: true,
              item: { select: { purchasePrice: true } },
            },
          },
        },
        take: BATCH,
      });
      if (!entries.length) return [];
      // What the entry took straight from the warehouse (beyond what was issued to the order). Cancellations add positive rows: skip them.
      const directRows = await db().stockEntry.findMany({
        where: {
          source: "PRODUCTION_CONSUMPTION",
          sourceId: { in: entries.map((e) => e.id) },
          qty: { lt: 0 },
        },
        select: { sourceId: true, itemId: true, qty: true },
      });
      const directQty = new Map<string, number>();
      for (const row of directRows)
        directQty.set(
          `${row.sourceId}:${row.itemId}`,
          (directQty.get(`${row.sourceId}:${row.itemId}`) ?? 0) - num(row.qty),
        );
      return entries.map((e) => {
        let fromWip = 0;
        let direct = 0;
        for (const m of e.materials) {
          const used = num(m.actualQty);
          const fromStock = Math.min(
            used,
            directQty.get(`${e.id}:${m.itemId}`) ?? 0,
          );
          const price = num(m.item.purchasePrice);
          direct += fromStock * price;
          fromWip += (used - fromStock) * price;
        }
        return {
          id: e.id,
          journal: {
            date: e.productionDate,
            number: e.number,
            narration: `Production entry ${e.number}`,
            officeId: e.officeId,
            lines: productionLines({ fromWip, direct }),
          },
        };
      });
    },
    cancelled: async (posted) =>
      posted.length
        ? (
            await db().productionEntry.findMany({
              where: { id: { in: posted }, status: "CANCELLED" },
              select: { id: true },
            })
          ).map((e) => e.id)
        : [],
  },
  {
    type: "PAYROLL",
    label: "Processed payroll",
    // Legacy processed runs, and salary batches once their last approval stage is done.
    pending: async (posted) => [
      ...(
        await db().payrollRun.findMany({
          where: notIn(posted),
          select: {
            id: true,
            month: true,
            toDate: true,
            officeId: true,
            netAmount: true,
          },
          take: BATCH,
        })
      ).map((p) => ({
        id: p.id,
        journal: {
          date: p.toDate,
          number: `PAY-${p.month}`,
          narration: `Payroll ${p.month}`,
          officeId: p.officeId,
          lines: payrollLines(num(p.netAmount)),
        },
      })),
      ...(
        await db().payrollBatch.findMany({
          where: { status: "Approved", ...notIn(posted) },
          select: {
            id: true,
            reference: true,
            month: true,
            payrollDate: true,
            officeId: true,
            totalNet: true,
          },
          take: BATCH,
        })
      ).map((p) => ({
        id: p.id,
        journal: {
          date: p.payrollDate,
          number: p.reference,
          narration: `Payroll ${p.month} (${p.reference})`,
          officeId: p.officeId,
          lines: payrollLines(num(p.totalNet)),
        },
      })),
    ],
  },
  // ── Asset management ──
  {
    // Assets registered from an asset purchase order receipt: the asset against the supplier.
    type: "ASSET_PURCHASE",
    label: "Asset purchases (asset PO receipts)",
    pending: async (posted) =>
      (
        await db().asset.findMany({
          where: { acquisitionType: "PO_GRN", ...notIn(posted) },
          select: {
            id: true,
            assetTag: true,
            assetName: true,
            poNumber: true,
            purchaseCost: true,
            officeId: true,
            supplierId: true,
            supplierName: true,
            createdAt: true,
          },
          take: BATCH,
        })
      ).map((a) => ({
        id: a.id,
        journal: {
          date: a.createdAt,
          number: a.assetTag,
          narration: `Asset ${a.assetTag} (${a.assetName}) received${a.poNumber ? ` on ${a.poNumber}` : ""}${a.supplierName ? ` from ${a.supplierName}` : ""}`,
          officeId: a.officeId,
          ...(a.supplierId && a.supplierName
            ? {
                partner: {
                  type: "SUPPLIER" as const,
                  id: a.supplierId,
                  name: a.supplierName,
                },
              }
            : {}),
          lines: assetPurchaseLines(num(a.purchaseCost)),
        },
      })),
    // An asset deleted after posting (a mistaken entry with no history) is reversed.
    cancelled: async (posted) => {
      if (!posted.length) return [];
      const alive = new Set(
        (
          await db().asset.findMany({
            where: { id: { in: posted } },
            select: { id: true },
          })
        ).map((a) => a.id),
      );
      return posted.filter((id) => !alive.has(id));
    },
  },
  {
    type: "ASSET_CAPITALIZATION",
    label: "Asset capitalizations",
    pending: async (posted) => {
      const caps = await db().assetCapitalization.findMany({
        where: { status: "POSTED", ...notIn(posted) },
        select: {
          id: true,
          capitalizationNo: true,
          assetId: true,
          assetTag: true,
          capitalizationDate: true,
          capitalizedValue: true,
          additionalCosts: true,
        },
        take: BATCH,
      });
      const assets = await assetInfo(caps.map((c) => c.assetId));
      return caps.map((c) => {
        const asset = assets.get(c.assetId);
        // A PO asset is already in fixed assets at its purchase cost: only the extra costs are added.
        const amount =
          asset?.acquisitionType === "PO_GRN"
            ? num(c.additionalCosts)
            : num(c.capitalizedValue);
        return {
          id: c.id,
          journal: {
            date: c.capitalizationDate,
            number: c.capitalizationNo,
            narration: `Asset capitalization ${c.capitalizationNo} (${c.assetTag})`,
            officeId: asset?.officeId ?? null,
            lines: assetCapitalizationLines(amount),
          },
        };
      });
    },
  },
  {
    // Financial book only; the tax book is a memo.
    type: "ASSET_DEPRECIATION",
    label: "Asset depreciation runs",
    pending: async (posted) => {
      const runs = await db().assetDepreciationRun.findMany({
        where: { status: "POSTED", bookType: "FINANCIAL", ...notIn(posted) },
        select: {
          id: true,
          runNo: true,
          periodKey: true,
          totalDepreciation: true,
          entries: { select: { assetId: true } },
        },
        take: BATCH,
      });
      const assets = await assetInfo(
        runs.flatMap((r) => r.entries.map((e) => e.assetId)),
      );
      return runs.map((r) => {
        const offices = [
          ...new Set(
            r.entries
              .map((e) => assets.get(e.assetId)?.officeId)
              .filter((id): id is string => !!id),
          ),
        ];
        return {
          id: r.id,
          journal: {
            date: periodEndDate(r.periodKey),
            number: r.runNo,
            narration: `Depreciation ${r.periodKey} (${r.runNo})`,
            officeId: offices.length === 1 ? offices[0] : null,
            lines: assetDepreciationLines(num(r.totalDepreciation)),
          },
        };
      });
    },
    // Reversed, or replaced by a new run of the same period (the reversed run is then deleted).
    cancelled: async (posted) => {
      if (!posted.length) return [];
      const live = new Set(
        (
          await db().assetDepreciationRun.findMany({
            where: { id: { in: posted }, status: "POSTED" },
            select: { id: true },
          })
        ).map((r) => r.id),
      );
      return posted.filter((id) => !live.has(id));
    },
  },
  {
    type: "ASSET_REVALUATION",
    label: "Asset revaluations & impairments",
    pending: async (posted) => {
      const rows = await db().assetValuation.findMany({
        where: { status: "POSTED", ...notIn(posted) },
        select: {
          id: true,
          valuationNo: true,
          valuationType: true,
          assetId: true,
          assetTag: true,
          valuationDate: true,
          previousNbv: true,
          newValue: true,
        },
        take: BATCH,
      });
      const assets = await assetInfo(rows.map((v) => v.assetId));
      return rows.map((v) => ({
        id: v.id,
        journal: {
          date: v.valuationDate,
          number: v.valuationNo,
          narration: `${v.valuationType.replace(/_/g, " ")} ${v.valuationNo} (${v.assetTag})`,
          officeId: assets.get(v.assetId)?.officeId ?? null,
          lines: assetRevaluationLines(num(v.newValue) - num(v.previousNbv)),
        },
      }));
    },
  },
  {
    type: "ASSET_DISPOSAL",
    label: "Asset disposals",
    pending: async (posted) => {
      const rows = await db().assetDisposal.findMany({
        where: { status: "APPROVED", ...notIn(posted) },
        select: {
          id: true,
          disposalNo: true,
          disposalMethod: true,
          assetId: true,
          assetTag: true,
          disposalDate: true,
          netBookValue: true,
          saleProceeds: true,
          disposalExpenses: true,
        },
        take: BATCH,
      });
      const assets = await assetInfo(rows.map((d) => d.assetId));
      return rows.map((d) => ({
        id: d.id,
        journal: {
          date: d.disposalDate,
          number: d.disposalNo,
          narration: `Asset disposal ${d.disposalNo} (${d.assetTag}, ${d.disposalMethod.replace(/_/g, " ").toLowerCase()})`,
          officeId: assets.get(d.assetId)?.officeId ?? null,
          lines: assetDisposalLines({
            netBookValue: num(d.netBookValue),
            accumulated: num(assets.get(d.assetId)?.accumulatedDepreciation),
            proceeds: num(d.saleProceeds),
            expenses: num(d.disposalExpenses),
          }),
        },
      }));
    },
  },
  {
    type: "ASSET_MAINTENANCE",
    label: "Asset maintenance (completed work orders)",
    pending: async (posted) => {
      const rows = await db().assetMaintenance.findMany({
        where: {
          status: { in: ["COMPLETED", "VERIFIED", "CLOSED"] },
          totalCost: { gt: 0 },
          ...notIn(posted),
        },
        select: {
          id: true,
          workOrderNo: true,
          assetId: true,
          assetTag: true,
          completionDate: true,
          scheduledDate: true,
          totalCost: true,
          serviceVendor: true,
        },
        take: BATCH,
      });
      const assets = await assetInfo(rows.map((m) => m.assetId));
      return rows.map((m) => ({
        id: m.id,
        journal: {
          date: m.completionDate ?? m.scheduledDate,
          number: m.workOrderNo,
          narration: `Maintenance ${m.workOrderNo} (${m.assetTag})${m.serviceVendor ? ` by ${m.serviceVendor}` : ""}`,
          officeId: assets.get(m.assetId)?.officeId ?? null,
          lines: assetMaintenanceLines(num(m.totalCost)),
        },
      }));
    },
  },
];

/** Office, acquisition type and accumulated depreciation of assets, for their documents' vouchers. */
async function assetInfo(ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length)
    return new Map<
      string,
      {
        officeId: string | null;
        acquisitionType: string;
        accumulatedDepreciation: unknown;
      }
    >();
  return new Map(
    (
      await db().asset.findMany({
        where: { id: { in: unique } },
        select: {
          id: true,
          officeId: true,
          acquisitionType: true,
          accumulatedDepreciation: true,
        },
      })
    ).map((a) => [a.id, a]),
  );
}

export const POSTING_SOURCES = SOURCES.map((s) => ({
  type: s.type,
  label: s.label,
}));

type Tx = Prisma.TransactionClient;

class MissingRoles extends Error {
  constructor(readonly keys: PostingKey[]) {
    super("Posting roles not mapped");
  }
}

async function mapping(): Promise<Map<string, string>> {
  return new Map(
    (await db().postingAccount.findMany()).map((p) => [p.key, p.accountId]),
  );
}

async function postedIds(type: string): Promise<string[]> {
  return (
    await db().journalVoucher.findMany({
      where: { sourceType: type },
      select: { sourceId: true },
    })
  )
    .map((v) => v.sourceId!)
    .filter(Boolean);
}

/** Writes one voucher and moves the account balances, in one transaction. */
async function writeVoucher(
  type: string,
  sourceId: string,
  journal: Journal,
  roles: Map<string, string>,
  createdBy: string,
) {
  return db().$transaction((tx: Tx) =>
    writeVoucherTx(tx, type, sourceId, journal, roles, createdBy, "POSTED"),
  );
}

/**
 * Writes one voucher in the caller's transaction. POSTED moves the account
 * balances now; PENDING waits for approval (Journal Voucher queue) and moves
 * them only when posted (postPendingVoucher).
 */
async function writeVoucherTx(
  tx: Tx,
  type: string,
  sourceId: string,
  journal: Journal,
  roles: Map<string, string>,
  createdBy: string,
  status: "POSTED" | "PENDING",
) {
  const missing = [
    ...new Set(
      journal.lines
        .filter((l) => l.key && !roles.has(l.key))
        .map((l) => l.key!),
    ),
  ];
  if (missing.length) throw new MissingRoles(missing);
  if (!isBalanced(journal.lines)) return "skipped" as const; // nothing to post (zero amounts)

  const posted = status === "POSTED";
  const lines = journal.lines.map((l) => ({
    ...l,
    accountId: l.accountId ?? roles.get(l.key!)!,
  }));
  {
    const accounts = new Map(
      (
        await tx.account.findMany({
          where: { id: { in: [...new Set(lines.map((l) => l.accountId))] } },
          select: { id: true, code: true, name: true, normalBalance: true },
        })
      ).map((a) => [a.id, a]),
    );
    const office = journal.officeId
      ? await tx.office.findUnique({
          where: { id: journal.officeId },
          select: { name: true },
        })
      : null;
    const debit = lines.reduce((t, l) => t + l.debit, 0);
    const prefix =
      journal.voucherPrefix ??
      (type.startsWith("SUPPLIER_PAYMENT")
        ? "CP"
        : type.startsWith("SALES_COLLECTION")
          ? "BR"
          : "JV");
    const voucherNumber = await nextMonthlyDocNo(
      prefix,
      office?.name,
      journal.date,
      async (stem) =>
        (
          await tx.journalVoucher.findFirst({
            where: { voucherNumber: { startsWith: stem } },
            orderBy: { voucherNumber: "desc" },
            select: { voucherNumber: true },
          })
        )?.voucherNumber,
    );
    const narration = journal.narrationForVoucher
      ? journal.narrationForVoucher(voucherNumber)
      : journal.narration;
    const partnerForLine = (l: (typeof lines)[number]) => {
      if (l.partnerId && l.partnerType) {
        return {
          partnerType: l.partnerType,
          partnerId: l.partnerId,
          partnerName: l.partnerName ?? null,
        };
      }
      if (journal.partner && (l.key === "RECEIVABLE" || l.key === "PAYABLE")) {
        return {
          partnerType: journal.partner.type,
          partnerId: journal.partner.id,
          partnerName: journal.partner.name,
        };
      }
      return { partnerType: null, partnerId: null, partnerName: null };
    };
    await tx.journalVoucher.create({
      data: {
        voucherNumber,
        transactionDate: journal.date,
        officeId: journal.officeId ?? null,
        officeName: office?.name ?? null,
        fiscalYear: fiscalYearOf(journal.date),
        journalType: "SYSTEM",
        transType: type,
        narration,
        referenceNumber: journal.number,
        totalDebit: debit,
        totalCredit: debit,
        amount: debit,
        status,
        createdBy,
        preparedBy: createdBy,
        approvedBy: posted ? createdBy : null,
        postedAt: posted ? new Date() : null,
        sourceType: type,
        sourceId,
        lines: {
          create: lines.map((l, i) => {
            const account = accounts.get(l.accountId);
            const partner = partnerForLine(l);
            return {
              lineNo: i + 1,
              accountId: l.accountId,
              accountCode: account?.code ?? "",
              accountName: account?.name ?? "",
              debit: l.debit,
              credit: l.credit,
              narration: l.narration ?? null,
              ...partner,
            };
          }),
        },
      },
    });
    if (posted) {
      for (const l of lines) {
        const account = accounts.get(l.accountId);
        if (!account) continue;
        const change =
          account.normalBalance === "DEBIT"
            ? l.debit - l.credit
            : l.credit - l.debit;
        await tx.account.update({
          where: { id: l.accountId },
          data: { currentBalance: { increment: change } },
        });
      }
    }
  }
  return "posted" as const;
}

/**
 * An advance collection waiting for approval: its voucher is written PENDING so
 * it shows in Multilayer Approval › Journal Voucher. Returns false when the
 * posting roles are not mapped yet (the advance still waits; the voucher is
 * posted by the sweep once it is approved).
 */
export async function createPendingCollectionVoucher(
  tx: Tx,
  collectionId: string,
  createdBy: string,
): Promise<boolean> {
  const collection = await tx.salesCollection.findUniqueOrThrow({
    where: { id: collectionId },
    select: COLLECTION_SELECT,
  });
  const roles = new Map(
    (await tx.postingAccount.findMany()).map((p) => [p.key, p.accountId]),
  );
  try {
    return (
      (await writeVoucherTx(
        tx,
        "SALES_COLLECTION",
        collectionId,
        collectionJournal(collection),
        roles,
        createdBy,
        "PENDING",
      )) === "posted"
    );
  } catch (error) {
    if (error instanceof MissingRoles) return false;
    throw error;
  }
}

/** Posts a document's PENDING voucher (after its last approval): balances move now. */
export async function postPendingVoucher(
  tx: Tx,
  sourceType: string,
  sourceId: string,
  approvedBy: string,
): Promise<void> {
  const voucher = await tx.journalVoucher.findUnique({
    where: { sourceType_sourceId: { sourceType, sourceId } },
    select: { id: true, status: true },
  });
  if (!voucher || voucher.status !== "PENDING") return;
  const res = await tx.journalVoucher.update({
    where: { id: voucher.id },
    data: { status: "POSTED", approvedBy, postedAt: new Date() },
    include: { lines: true },
  });
  await applyVoucherLinesToAccounts(tx, res.lines, 1);
}

/** Drops a document's PENDING voucher (rejected before it was posted). */
export async function dropPendingVoucher(
  tx: Tx,
  sourceType: string,
  sourceId: string,
): Promise<void> {
  await tx.journalVoucher.deleteMany({
    where: { sourceType, sourceId, status: "PENDING" },
  });
}

export interface PostingRun {
  posted: Record<string, number>;
  /** Roles that stopped documents from posting. */
  missing: { key: PostingKey; label: string }[];
  failed: number;
}

/** Posts every document not posted yet (and reverses cancelled ones). Safe to run at any time. */
export async function postPendingDocuments(
  createdBy = "System (auto-posting)",
): Promise<PostingRun> {
  const roles = await mapping();
  const result: PostingRun = { posted: {}, missing: [], failed: 0 };
  const missing = new Set<PostingKey>();

  for (const source of SOURCES) {
    const posted = await postedIds(source.type);
    let count = 0;
    for (const doc of await source.pending(posted)) {
      try {
        if (
          (await writeVoucher(
            source.type,
            doc.id,
            doc.journal,
            roles,
            createdBy,
          )) === "posted"
        )
          count++;
      } catch (error) {
        if (error instanceof MissingRoles)
          error.keys.forEach((k) => missing.add(k));
        // Another sweep posted it first (unique source): nothing to do.
        else if (!(
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        )) {
          result.failed++;
          console.error("[posting]", source.type, doc.id, error);
        }
      }
    }
    if (source.cancelled) {
      const reversed = new Set(await postedIds(`${source.type}_CANCEL`));
      for (const id of (await source.cancelled(posted)).filter(
        (id) => !reversed.has(id),
      )) {
        const original = await db().journalVoucher.findUnique({
          where: {
            sourceType_sourceId: { sourceType: source.type, sourceId: id },
          },
          include: { lines: true },
        });
        if (!original) continue;
        const lines: RuleLine[] = reverse(
          original.lines.map((l) => ({
            accountId: l.accountId ?? undefined,
            debit: num(l.debit),
            credit: num(l.credit),
            narration: l.narration ?? undefined,
          })),
        );
        try {
          await writeVoucher(
            `${source.type}_CANCEL`,
            id,
            {
              date: new Date(),
              number: original.referenceNumber ?? original.voucherNumber,
              narration: `Cancelled: ${original.narration}`,
              officeId: original.officeId,
              lines,
            },
            roles,
            createdBy,
          );
          count++;
        } catch (error) {
          if (!(
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2002"
          )) {
            result.failed++;
            console.error("[posting]", `${source.type}_CANCEL`, id, error);
          }
        }
      }
    }
    if (count) result.posted[source.type] = count;
  }
  result.missing = [...missing].map((key) => ({
    key,
    label: POSTING_KEYS[key],
  }));
  return result;
}

/** What Posting Setup shows: the mapping and how many documents wait per type. */
export async function postingStatus() {
  const [roles, accounts] = await Promise.all([
    db().postingAccount.findMany(),
    db().account.findMany({
      where: { isGroup: false, status: "ACTIVE" },
      select: { id: true, code: true, name: true, accountType: true },
      orderBy: { code: "asc" },
    }),
  ]);
  const waiting: {
    type: string;
    label: string;
    waiting: number;
    posted: number;
  }[] = [];
  for (const source of SOURCES) {
    const posted = await postedIds(source.type);
    waiting.push({
      type: source.type,
      label: source.label,
      waiting: (await source.pending(posted)).length,
      posted: posted.length,
    });
  }
  return {
    roles: (Object.keys(POSTING_KEYS) as PostingKey[]).map((key) => ({
      key,
      label: POSTING_KEYS[key],
      accountId: roles.find((r) => r.key === key)?.accountId ?? null,
    })),
    accounts,
    sources: waiting,
  };
}

export async function savePostingRoles(
  input: Record<string, string | null>,
  updatedBy: string,
) {
  const keys = Object.keys(input).filter(
    (k): k is PostingKey => k in POSTING_KEYS,
  );
  const accountIds = [
    ...new Set(keys.map((k) => input[k]).filter((v): v is string => !!v)),
  ];
  const found = await db().account.count({
    where: { id: { in: accountIds }, isGroup: false },
  });
  if (found !== accountIds.length)
    throw badRequest("Choose ledger accounts (not group accounts).");
  await db().$transaction(
    keys.map((key) =>
      input[key]
        ? db().postingAccount.upsert({
            where: { key },
            create: { key, accountId: input[key]!, updatedBy },
            update: { accountId: input[key]!, updatedBy },
          })
        : db().postingAccount.deleteMany({ where: { key } }),
    ),
  );
}
