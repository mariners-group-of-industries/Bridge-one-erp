import { NextResponse } from "next/server";
import { db } from "@/lib/prisma/client";
import { apiHandler } from "@/lib/api/handler";
import { isoDateOrNull } from "@/lib/accounting/ids";
import type { Actor } from "@/lib/auth/actor";
import { scopedOfficeIds } from "@/lib/auth/business-unit-scope";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";

/**
 * Accounts › Other Reports connected to live database records:
 *   COLLECTION        customer collections (Sales › Collection)
 *   SUPPLIER_PAYMENT  supplier payments (Purchase › Supplier Payment)
 *   CASH_EQUIVALENT   Cash in Hand (GL cash accounts) + Cash At Bank (BankAccounts) up to toDate
 *   CLEAR_INVOICE     Cleared supplier bills/GRNs (SupplierPayment) & customer invoices (SalesCollectionAllocation)
 *   DAILY_SUMMARY     Opening Balance, Sales & Purchase, Collection & Payment, Closing Balance
 */

const num = (v: unknown) => Number(v ?? 0);
const day = (d: Date) => d.toISOString().slice(0, 10);
const isBankMethod = (m: string) => /bank|cheque|beftn|npsb|rtgs|card|mobile|wallet|online/i.test(m);
const POSTED_STATUSES = ["POSTED", "APPROVED"];

async function handleGET(request: Request, _context: unknown, actor: Actor) {
  const params = new URL(request.url).searchParams;
  const type = params.get("type");
  const from = isoDateOrNull(params.get("fromDate"));
  const to = isoDateOrNull(params.get("toDate"));
  const range = from || to ? { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } : undefined;
  const prisma = db();
  const [unitIds, officeIds] = await Promise.all([scopedBusinessUnitIds(actor), scopedOfficeIds(actor)]);
  const buWhere = { businessUnitId: { in: unitIds } };
  const officeWhere = officeIds ? { officeId: { in: officeIds } } : {};

  if (type === "COLLECTION") {
    const rows = await prisma.salesCollection.findMany({
      where: { status: "SUBMITTED", ...buWhere, ...(range ? { collectionDate: range } : {}) },
      select: { number: true, collectionDate: true, customerId: true, officeId: true, method: true, reference: true, amount: true },
      orderBy: [{ collectionDate: "asc" }, { number: "asc" }],
    });
    const [customers, offices] = await Promise.all([
      prisma.customer.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.customerId))] } }, select: { id: true, code: true, name: true } }),
      prisma.office.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.officeId).filter((id): id is string => Boolean(id)))] } }, select: { id: true, name: true } }),
    ]);
    const customer = new Map(customers.map((c) => [c.id, `${c.code} - ${c.name}`]));
    const office = new Map(offices.map((o) => [o.id, o.name]));

    const grouped = new Map<string, { date: string; office: string; cash: number; bank: number; total: number }>();
    const details = rows.map((r) => {
      const d = day(r.collectionDate);
      const off = (r.officeId && office.get(r.officeId)) || "—";
      const amt = num(r.amount);
      const key = `${d}|${off}`;
      const g = grouped.get(key) ?? { date: d, office: off, cash: 0, bank: 0, total: 0 };
      if (isBankMethod(r.method)) g.bank += amt;
      else g.cash += amt;
      g.total += amt;
      grouped.set(key, g);

      return {
        date: d,
        number: r.number,
        party: customer.get(r.customerId) ?? "—",
        office: off,
        method: r.method,
        reference: r.reference ?? "",
        amount: amt,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        summary: [...grouped.values()].sort((a, b) => a.date.localeCompare(b.date) || a.office.localeCompare(b.office)),
        details,
      },
    });
  }

  if (type === "SUPPLIER_PAYMENT") {
    const rows = await prisma.supplierPayment.findMany({
      where: { status: "PAID", ...buWhere, ...(range ? { paymentDate: range } : {}) },
      select: {
        number: true,
        paymentDate: true,
        method: true,
        referenceNumber: true,
        amount: true,
        isAdvance: true,
        supplier: { select: { code: true, name: true } },
        office: { select: { name: true } },
        receipt: { select: { number: true } },
        bill: { select: { number: true } },
      },
      orderBy: [{ paymentDate: "asc" }, { number: "asc" }],
    });

    const grouped = new Map<string, { date: string; office: string; cash: number; bank: number; total: number }>();
    const details = rows.map((r) => {
      const d = day(r.paymentDate);
      const off = r.office?.name ?? "—";
      const amt = num(r.amount);
      const key = `${d}|${off}`;
      const g = grouped.get(key) ?? { date: d, office: off, cash: 0, bank: 0, total: 0 };
      if (isBankMethod(r.method)) g.bank += amt;
      else g.cash += amt;
      g.total += amt;
      grouped.set(key, g);

      return {
        date: d,
        number: r.number,
        party: `${r.supplier.code} - ${r.supplier.name}`,
        office: off,
        method: r.method,
        reference: r.referenceNumber ?? "",
        settles: r.bill?.number ?? r.receipt?.number ?? (r.isAdvance ? "Advance" : "On account"),
        amount: amt,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        summary: [...grouped.values()].sort((a, b) => a.date.localeCompare(b.date) || a.office.localeCompare(b.office)),
        details,
      },
    });
  }

  if (type === "CASH_EQUIVALENT") {
    const [accounts, rawBankAccounts, voucherLines] = await Promise.all([
      prisma.account.findMany({
        where: { accountType: "ASSET", isGroup: false, status: "ACTIVE", ...officeWhere },
        select: { id: true, code: true, name: true, accountSubtype: true, openingBalance: true, officeId: true },
        orderBy: [{ code: "asc" }],
      }),
      prisma.bankAccount.findMany({
        where: { isActive: true },
        select: { id: true, shortName: true, bankName: true, accountNumber: true, glAccountId: true, openingBalance: true, currentBalance: true },
        orderBy: [{ bankName: "asc" }, { accountNumber: "asc" }],
      }),
      prisma.journalVoucherLine.findMany({
        where: {
          voucher: {
            status: { in: POSTED_STATUSES },
            ...officeWhere,
            ...(to ? { transactionDate: { lte: to } } : {}),
          },
        },
        select: { accountId: true, debit: true, credit: true },
      }),
    ]);

    const accIdSet = new Set(accounts.map((a) => a.id));
    const bankAccounts = officeIds ? rawBankAccounts.filter((b) => b.glAccountId && accIdSet.has(b.glAccountId)) : rawBankAccounts;

    const netByAccountId = new Map<string, number>();
    for (const l of voucherLines) {
      if (!l.accountId) continue;
      netByAccountId.set(l.accountId, (netByAccountId.get(l.accountId) ?? 0) + num(l.debit) - num(l.credit));
    }

    const linkedBankGlIds = new Set(bankAccounts.map((b) => b.glAccountId).filter((id): id is string => Boolean(id)));
    const cashAccounts = accounts.filter(
      (a) => !linkedBankGlIds.has(a.id) && /cash/i.test(`${a.name} ${a.accountSubtype}`) && !/bank/i.test(a.accountSubtype),
    );

    const cashRows = cashAccounts.map((a) => ({
      section: "Cash Account",
      accountName: `${a.name} (${a.code})`,
      amount: num(a.openingBalance) + (netByAccountId.get(a.id) ?? 0),
    }));

    const bankRows = bankAccounts.map((b) => {
      const label = b.shortName ? `${b.shortName}: ${b.accountNumber}` : `${b.bankName}: ${b.accountNumber}`;
      const glAcc = b.glAccountId ? accounts.find((a) => a.id === b.glAccountId) : undefined;
      const amount = glAcc
        ? num(glAcc.openingBalance) + (netByAccountId.get(glAcc.id) ?? 0)
        : num(b.currentBalance);
      return {
        section: "Cash At Bank",
        accountName: label,
        amount,
      };
    });

    return NextResponse.json({
      success: true,
      data: { cashRows, bankRows },
    });
  }

  if (type === "CLEAR_INVOICE") {
    const [supplierPayments, collectionAllocations] = await Promise.all([
      prisma.supplierPayment.findMany({
        where: {
          status: "PAID",
          ...buWhere,
          OR: [{ billId: { not: null } }, { receiptId: { not: null } }],
          ...(range ? { paymentDate: range } : {}),
        },
        select: {
          paymentDate: true,
          number: true,
          referenceNumber: true,
          amount: true,
          createdBy: true,
          supplier: { select: { name: true } },
          bill: { select: { number: true } },
          receipt: { select: { number: true } },
        },
        orderBy: [{ paymentDate: "desc" }, { number: "desc" }],
      }),
      prisma.salesCollectionAllocation.findMany({
        where: {
          collection: {
            status: "SUBMITTED",
            ...buWhere,
            ...(range ? { collectionDate: range } : {}),
          },
        },
        select: {
          amount: true,
          collection: {
            select: {
              collectionDate: true,
              number: true,
              reference: true,
              createdBy: true,
              customer: { select: { name: true } },
            },
          },
          delivery: { select: { number: true } },
        },
      }),
    ]);

    const rows = [
      ...supplierPayments.map((p) => ({
        clearDate: day(p.paymentDate),
        referenceNo: p.referenceNumber || p.number,
        invoiceNo: p.bill?.number ?? p.receipt?.number ?? p.number,
        partyName: p.supplier.name,
        clearedBy: p.createdBy ?? "—",
        clearedAmount: num(p.amount),
      })),
      ...collectionAllocations.map((a) => ({
        clearDate: day(a.collection.collectionDate),
        referenceNo: a.collection.reference || a.collection.number,
        invoiceNo: a.delivery.number,
        partyName: a.collection.customer.name,
        clearedBy: a.collection.createdBy ?? "—",
        clearedAmount: num(a.amount),
      })),
    ].sort((a, b) => b.clearDate.localeCompare(a.clearDate) || a.invoiceNo.localeCompare(b.invoiceNo));

    return NextResponse.json({ success: true, data: rows });
  }

  if (type === "DAILY_SUMMARY") {
    const fromDate = from ?? new Date(`${day(new Date()).slice(0, 8)}01T00:00:00.000Z`);
    const toDate = to ?? new Date();
    const openingCutoff = new Date(fromDate.getTime() - 1);

    const [
      accounts,
      rawBankAccounts,
      linesBeforeFrom,
      linesUpToTo,
      stockBeforeFrom,
      stockUpToTo,
      receiptsInPeriod,
      purchaseReturnsInPeriod,
      deliveriesInPeriod,
      salesReturnsInPeriod,
      collectionsInPeriod,
      supplierPaymentsInPeriod,
      expensesPaidInPeriod,
    ] = await Promise.all([
      prisma.account.findMany({
        where: { isGroup: false, status: "ACTIVE", ...officeWhere },
        select: { id: true, code: true, name: true, accountType: true, accountSubtype: true, openingBalance: true },
      }),
      prisma.bankAccount.findMany({
        where: { isActive: true },
        select: { id: true, glAccountId: true, openingBalance: true, currentBalance: true },
      }),
      prisma.journalVoucherLine.findMany({
        where: { voucher: { status: { in: POSTED_STATUSES }, ...officeWhere, transactionDate: { lte: openingCutoff } } },
        select: { accountId: true, debit: true, credit: true },
      }),
      prisma.journalVoucherLine.findMany({
        where: { voucher: { status: { in: POSTED_STATUSES }, ...officeWhere, transactionDate: { lte: toDate } } },
        select: { accountId: true, debit: true, credit: true },
      }),
      prisma.stockEntry.aggregate({
        where: { ...buWhere, postingDate: { lte: openingCutoff } },
        _sum: { qty: true },
      }),
      prisma.stockEntry.aggregate({
        where: { ...buWhere, postingDate: { lte: toDate } },
        _sum: { qty: true },
      }),
      prisma.goodsReceipt.findMany({
        where: { ...buWhere, status: { not: "CANCELLED" }, receiveDate: { gte: fromDate, lte: toDate } },
        select: { totalAmount: true, payments: { where: { status: "PAID" }, select: { amount: true } } },
      }),
      prisma.purchaseReturn.aggregate({
        where: { ...buWhere, status: { not: "CANCELLED" }, returnDate: { gte: fromDate, lte: toDate } },
        _sum: { totalAmount: true },
      }),
      prisma.salesDelivery.findMany({
        where: { ...buWhere, status: "SUBMITTED", deliveryDate: { gte: fromDate, lte: toDate } },
        select: { totalAmount: true, paidAmount: true, paymentMethod: true },
      }),
      prisma.salesReturn.aggregate({
        where: { ...buWhere, status: "SUBMITTED", returnDate: { gte: fromDate, lte: toDate } },
        _sum: { totalAmount: true },
      }),
      prisma.salesCollection.aggregate({
        where: { ...buWhere, status: "SUBMITTED", collectionDate: { gte: fromDate, lte: toDate } },
        _sum: { amount: true },
      }),
      prisma.supplierPayment.aggregate({
        where: { ...buWhere, status: "PAID", paymentDate: { gte: fromDate, lte: toDate } },
        _sum: { amount: true },
      }),
      prisma.expenseRecord.aggregate({
        where: { ...officeWhere, status: "PAID", date: { gte: fromDate, lte: toDate } },
        _sum: { amount: true },
      }),
    ]);

    const accIdSet = new Set(accounts.map((a) => a.id));
    const bankAccounts = officeIds ? rawBankAccounts.filter((b) => b.glAccountId && accIdSet.has(b.glAccountId)) : rawBankAccounts;

    const netBefore = new Map<string, number>();
    for (const l of linesBeforeFrom) {
      if (l.accountId) netBefore.set(l.accountId, (netBefore.get(l.accountId) ?? 0) + num(l.debit) - num(l.credit));
    }
    const netClosing = new Map<string, number>();
    for (const l of linesUpToTo) {
      if (l.accountId) netClosing.set(l.accountId, (netClosing.get(l.accountId) ?? 0) + num(l.debit) - num(l.credit));
    }

    const linkedBankGlIds = new Set(bankAccounts.map((b) => b.glAccountId).filter((id): id is string => Boolean(id)));
    const balAt = (acc: { id: string; openingBalance: unknown }, netMap: Map<string, number>) =>
      num(acc.openingBalance) + (netMap.get(acc.id) ?? 0);

    const cashAccounts = accounts.filter(
      (a) => a.accountType === "ASSET" && !linkedBankGlIds.has(a.id) && /cash/i.test(`${a.name} ${a.accountSubtype}`) && !/bank/i.test(a.accountSubtype),
    );
    const arAccounts = accounts.filter((a) => a.accountType === "ASSET" && /receivable/i.test(`${a.name} ${a.accountSubtype}`));
    const apAccounts = accounts.filter((a) => a.accountType === "LIABILITY" && /payable/i.test(`${a.name} ${a.accountSubtype}`));

    const bankBalAt = (netMap: Map<string, number>) =>
      bankAccounts.reduce((s, b) => {
        const gl = b.glAccountId ? accounts.find((a) => a.id === b.glAccountId) : undefined;
        return s + (gl ? balAt(gl, netMap) : num(b.currentBalance));
      }, 0);

    const openingCash = cashAccounts.reduce((s, a) => s + balAt(a, netBefore), 0);
    const closingCash = cashAccounts.reduce((s, a) => s + balAt(a, netClosing), 0);
    const openingAr = arAccounts.reduce((s, a) => s + balAt(a, netBefore), 0);
    const closingAr = arAccounts.reduce((s, a) => s + balAt(a, netClosing), 0);
    const openingAp = apAccounts.reduce((s, a) => s + balAt(a, netBefore), 0);
    const closingAp = apAccounts.reduce((s, a) => s + balAt(a, netClosing), 0);
    const openingBank = bankBalAt(netBefore);
    const closingBank = bankBalAt(netClosing);

    let purchaseCash = 0;
    let purchaseCredit = 0;
    for (const grn of receiptsInPeriod) {
      const total = num(grn.totalAmount);
      const paid = Math.min(total, grn.payments.reduce((s, p) => s + num(p.amount), 0));
      purchaseCash += paid;
      purchaseCredit += Math.max(0, total - paid);
    }

    let salesCash = 0;
    let salesCredit = 0;
    for (const sd of deliveriesInPeriod) {
      const total = num(sd.totalAmount);
      const paid = sd.paymentMethod === "CASH" && num(sd.paidAmount) === 0 ? total : Math.min(total, num(sd.paidAmount));
      salesCash += paid;
      salesCredit += Math.max(0, total - paid);
    }

    return NextResponse.json({
      success: true,
      data: {
        fromDate: day(fromDate),
        toDate: day(toDate),
        opening: {
          balance: openingCash,
          receivable: openingAr,
          payable: openingAp,
          bankBalance: openingBank,
          stockQty: num(stockBeforeFrom._sum.qty),
        },
        salesPurchase: {
          purchaseCash,
          purchaseCredit,
          purchaseReturn: num(purchaseReturnsInPeriod._sum.totalAmount),
          salesCash,
          salesCredit,
          salesReturn: num(salesReturnsInPeriod._sum.totalAmount),
        },
        collectionPayment: {
          salesCollection: num(collectionsInPeriod._sum.amount),
          otherCollection: 0,
          purchasePayment: num(supplierPaymentsInPeriod._sum.amount),
          otherPayment: num(expensesPaidInPeriod._sum.amount),
        },
        closing: {
          balance: closingCash,
          receivable: closingAr,
          payable: closingAp,
          bankBalance: closingBank,
          stockQty: num(stockUpToTo._sum.qty),
        },
      },
    });
  }

  return NextResponse.json({ success: false, error: "Unknown report." }, { status: 400 });
}

export const GET = apiHandler("accounts:read", handleGET);
