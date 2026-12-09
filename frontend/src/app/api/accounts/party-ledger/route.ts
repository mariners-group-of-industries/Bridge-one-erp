import { NextResponse } from "next/server";
import { db } from "@/lib/prisma/client";
import { apiHandler } from "@/lib/api/handler";
import { isoDateOrNull, isUuid } from "@/lib/accounting/ids";
import type { Actor } from "@/lib/auth/actor";
import { scopedOfficeIds } from "@/lib/auth/business-unit-scope";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";

/**
 * Supplier and customer ledgers for Accounts › Financial Report (Ledger Type
 * Supplier / Customer). Combines:
 *   1. Posted JournalVoucherLines tagged with `partnerType` + `partnerId` (including
 *      Opening Balances, auto-posted Sales/Purchase/Collection/Payment vouchers, and
 *      manual partner journals) with full Contra Account Name & rich narration.
 *   2. Any submitted Sales/Purchase documents not yet posted to GL (`sourceId` deduped),
 *      with auto-generated iBOS-style narrations.
 *
 * GET ?list=SUPPLIER|CUSTOMER                         → party dropdown options (+ group & phone)
 * GET ?summary=SUPPLIER|CUSTOMER&office=&fromDate=&toDate=&group=&partyId=
 *                                                     → party summary rows (Opening/Debit/Credit/Closing)
 * GET ?type=SUPPLIER|CUSTOMER&partyId=&office=&fromDate=&toDate=
 *                                                     → opening balance & detailed entries with Contra Account + Voucher ID
 */

type PartyType = "SUPPLIER" | "CUSTOMER";

interface Entry {
  date: Date;
  officeName: string;
  number: string;
  voucherId?: string | null;
  contraAccountName: string;
  particulars: string;
  debit: number;
  credit: number;
}

const num = (v: unknown) => Number(v ?? 0);
const r2 = (n: number) => Math.round(n * 100) / 100;
const day = (d: Date) => d.toISOString().slice(0, 10);

async function voucherPartnerEntries(
  type: PartyType,
  partyId: string,
  officeFilter: string | null,
  allowedOfficeIds: string[] | null,
): Promise<{ entries: Entry[]; postedSourceIds: Set<string> }> {
  const prisma = db();
  const lines = await prisma.journalVoucherLine.findMany({
    where: {
      partnerType: type,
      partnerId: partyId,
      voucher: {
        status: { in: ["POSTED", "APPROVED"] },
        ...(allowedOfficeIds ? { officeId: { in: allowedOfficeIds } } : {}),
        ...(officeFilter && officeFilter !== "ALL" ? { officeName: officeFilter } : {}),
      },
    },
    include: {
      voucher: {
        include: {
          lines: { orderBy: { lineNo: "asc" } },
        },
      },
    },
    orderBy: [{ voucher: { transactionDate: "asc" } }, { voucher: { voucherNumber: "asc" } }],
  });

  const postedSourceIds = new Set<string>();
  const entries: Entry[] = [];

  for (const line of lines) {
    const v = line.voucher;
    if (v.sourceId) postedSourceIds.add(v.sourceId);
    const contraNames = [
      ...new Set(
        v.lines
          .filter((other) => other.id !== line.id && other.accountId !== line.accountId)
          .map((other) => other.accountName)
          .filter(Boolean),
      ),
    ].join(", ");

    entries.push({
      date: v.transactionDate,
      officeName: v.officeName ?? "",
      number: v.voucherNumber,
      voucherId: v.id,
      contraAccountName: contraNames || "N/A",
      particulars: line.narration || v.narration || "Journal Entry",
      debit: num(line.debit),
      credit: num(line.credit),
    });
  }

  return { entries, postedSourceIds };
}

async function supplierEntries(partyId: string, officeFilter: string | null, unitIds: string[], allowedOfficeIds: string[] | null): Promise<Entry[]> {
  const prisma = db();
  const [{ entries: jvEntries, postedSourceIds }, receipts, returns, payments, bills] = await Promise.all([
    voucherPartnerEntries("SUPPLIER", partyId, officeFilter, allowedOfficeIds),
    prisma.goodsReceipt.findMany({
      where: {
        supplierId: partyId,
        businessUnitId: { in: unitIds },
        status: { in: ["RECEIVED", "INSPECTED"] },
        ...(officeFilter && officeFilter !== "ALL" ? { office: { name: officeFilter } } : {}),
      },
      select: {
        id: true,
        number: true,
        receiveDate: true,
        totalAmount: true,
        supplier: { select: { name: true } },
        order: { select: { number: true } },
        office: { select: { name: true } },
      },
    }),
    prisma.purchaseReturn.findMany({
      where: {
        supplierId: partyId,
        status: "COMPLETED",
        ...(officeFilter && officeFilter !== "ALL" ? { office: { name: officeFilter } } : {}),
      },
      select: {
        id: true,
        number: true,
        returnDate: true,
        totalAmount: true,
        supplier: { select: { name: true } },
        receipt: { select: { number: true } },
        office: { select: { name: true } },
      },
    }),
    prisma.supplierPayment.findMany({
      where: {
        supplierId: partyId,
        status: "PAID",
        ...(officeFilter && officeFilter !== "ALL" ? { office: { name: officeFilter } } : {}),
      },
      select: {
        id: true,
        number: true,
        paymentDate: true,
        amount: true,
        method: true,
        referenceNumber: true,
        supplier: { select: { name: true } },
        receipt: { select: { number: true } },
        bill: { select: { number: true } },
        office: { select: { name: true } },
      },
    }),
    prisma.supplierBill.findMany({
      where: { supplierId: partyId, receiptId: null, status: { not: "CANCELLED" } },
      select: {
        id: true,
        number: true,
        billDate: true,
        amount: true,
        supplier: { select: { name: true } },
      },
    }),
  ]);

  const docEntries: Entry[] = [
    ...receipts
      .filter((g) => !postedSourceIds.has(g.id))
      .map((g) => ({
        date: g.receiveDate,
        officeName: g.office?.name ?? "",
        number: g.number,
        contraAccountName: "Inventory",
        particulars: `Purchase From ${g.supplier.name} GRN :${g.number}${g.order?.number ? `, PO:${g.order.number}` : ""}`,
        debit: 0,
        credit: num(g.totalAmount),
      })),
    ...bills
      .filter((b) => !postedSourceIds.has(b.id) && (!officeFilter || officeFilter === "ALL"))
      .map((b) => ({
        date: b.billDate,
        officeName: "",
        number: b.number,
        contraAccountName: "Purchase Expense",
        particulars: `Supplier Bill from ${b.supplier.name} Bill :${b.number}`,
        debit: 0,
        credit: num(b.amount),
      })),
    ...returns
      .filter((r) => !postedSourceIds.has(r.id))
      .map((r) => ({
        date: r.returnDate,
        officeName: r.office?.name ?? "",
        number: r.number,
        contraAccountName: "Inventory",
        particulars: `Purchase Return to ${r.supplier.name} Return :${r.number}${r.receipt?.number ? `, GRN:${r.receipt.number}` : ""}`,
        debit: num(r.totalAmount),
        credit: 0,
      })),
    ...payments
      .filter((p) => !postedSourceIds.has(p.id))
      .map((p) => {
        const refDoc = p.receipt?.number ?? p.bill?.number ?? p.number;
        const trRef = p.referenceNumber ? ` Ref-${p.referenceNumber}` : "";
        return {
          date: p.paymentDate,
          officeName: p.office?.name ?? "",
          number: p.number,
          contraAccountName: p.method === "CASH" ? "Cash in Hand" : "Cash at Bank",
          particulars: `Due Payment for: ${refDoc} (${p.supplier.name})${trRef}`,
          debit: num(p.amount),
          credit: 0,
        };
      }),
  ];

  return [...jvEntries, ...docEntries];
}

async function customerEntries(partyId: string, officeFilter: string | null, unitIds: string[], allowedOfficeIds: string[] | null): Promise<Entry[]> {
  const prisma = db();
  const [{ entries: jvEntries, postedSourceIds }, deliveries, returns, collections] = await Promise.all([
    voucherPartnerEntries("CUSTOMER", partyId, officeFilter, allowedOfficeIds),
    prisma.salesDelivery.findMany({
      where: {
        customerId: partyId,
        businessUnitId: { in: unitIds },
        status: "SUBMITTED",
        ...(officeFilter && officeFilter !== "ALL" ? { office: { name: officeFilter } } : {}),
      },
      select: {
        id: true,
        number: true,
        deliveryDate: true,
        confirmation: true,
        totalAmount: true,
        customer: { select: { name: true } },
        salesOrder: { select: { number: true } },
        office: { select: { name: true } },
      },
    }),
    prisma.salesReturn.findMany({
      where: {
        customerId: partyId,
        status: "SUBMITTED",
        ...(officeFilter && officeFilter !== "ALL" ? { office: { name: officeFilter } } : {}),
      },
      select: {
        id: true,
        number: true,
        returnDate: true,
        totalAmount: true,
        customer: { select: { name: true } },
        delivery: { select: { number: true } },
        office: { select: { name: true } },
      },
    }),
    prisma.salesCollection.findMany({
      where: {
        customerId: partyId,
        status: "SUBMITTED",
        ...(officeFilter && officeFilter !== "ALL" ? { office: { name: officeFilter } } : {}),
      },
      select: {
        id: true,
        number: true,
        collectionDate: true,
        amount: true,
        method: true,
        reference: true,
        moneyReceiptNo: true,
        bankName: true,
        office: { select: { name: true } },
      },
    }),
  ]);

  const docEntries: Entry[] = [
    ...deliveries
      .filter((d) => !postedSourceIds.has(d.id))
      .map((d) => {
        const verb = d.confirmation === "CONFIRMED" ? "Sales Confirm to" : "Sales to";
        const soPart = d.salesOrder?.number ? `, Sales Order:${d.salesOrder.number}` : "";
        return {
          date: d.deliveryDate,
          officeName: d.office?.name ?? "",
          number: d.number,
          contraAccountName: "Inventory, Sales revenue",
          particulars: `${verb} ${d.customer.name} Sales Invoice :${d.number}${soPart}`,
          debit: num(d.totalAmount),
          credit: 0,
        };
      }),
    ...returns
      .filter((r) => !postedSourceIds.has(r.id))
      .map((r) => ({
        date: r.returnDate,
        officeName: r.office?.name ?? "",
        number: r.number,
        contraAccountName: "Inventory, Sales revenue",
        particulars: `Sales Return to ${r.customer.name} with Receive code:${r.number}${r.delivery?.number ? `, Sales Invoice:${r.delivery.number}` : ""}`,
        debit: 0,
        credit: num(r.totalAmount),
      })),
    ...collections
      .filter((c) => !postedSourceIds.has(c.id))
      .map((c) => {
        const isCash = c.method === "CASH";
        const modeLabel = isCash ? "Cash Receive" : "Bank Receive";
        const trRef = (c.reference || c.moneyReceiptNo || "").trim();
        return {
          date: c.collectionDate,
          officeName: c.office?.name ?? "",
          number: c.number,
          contraAccountName: isCash ? "Cash in Hand" : c.bankName || "Cash at Bank",
          particulars: `${modeLabel}- ${c.number}${trRef ? ` TrId-${trRef}` : ""}`,
          debit: 0,
          credit: num(c.amount),
        };
      }),
  ];

  return [...jvEntries, ...docEntries];
}

function summarizeEntries(all: Entry[], from: Date | null, to: Date | null) {
  let opening = 0;
  let debit = 0;
  let credit = 0;
  for (const e of all) {
    if (to && e.date > to) continue;
    if (from && e.date < from) {
      opening += e.debit - e.credit;
    } else {
      debit += e.debit;
      credit += e.credit;
    }
  }
  const closing = opening + debit - credit;
  return { opening: r2(opening), debit: r2(debit), credit: r2(credit), closing: r2(closing) };
}

async function handleGET(request: Request, _context: unknown, actor: Actor) {
  const params = new URL(request.url).searchParams;
  const prisma = db();
  const [unitIds, allowedOfficeIds] = await Promise.all([scopedBusinessUnitIds(actor), scopedOfficeIds(actor)]);

  const list = params.get("list");
  if (list === "SUPPLIER" || list === "CUSTOMER") {
    const data =
      list === "SUPPLIER"
        ? (
            await prisma.supplier.findMany({
              where: { businessUnitId: { in: unitIds } },
              select: { id: true, code: true, name: true, phone: true, type: true, group: { select: { name: true } } },
              orderBy: { name: "asc" },
            })
          ).map((s) => ({
            id: s.id,
            code: s.code,
            name: s.name,
            phone: s.phone ?? "",
            partnerGroup: s.group?.name ?? s.type ?? "General",
          }))
        : (
            await prisma.customer.findMany({
              where: { businessUnitId: { in: unitIds } },
              select: { id: true, code: true, name: true, phone: true, customerGroup: { select: { name: true } } },
              orderBy: { name: "asc" },
            })
          ).map((c) => ({
            id: c.id,
            code: c.code,
            name: c.name,
            phone: c.phone ?? "",
            partnerGroup: c.customerGroup?.name ?? "General",
          }));
    return NextResponse.json({ success: true, data });
  }

  const summary = params.get("summary") as PartyType | null;
  if (summary === "SUPPLIER" || summary === "CUSTOMER") {
    const officeFilter = params.get("office");
    const from = isoDateOrNull(params.get("fromDate"));
    const to = isoDateOrNull(params.get("toDate"));
    const partyIdFilter = params.get("partyId");
    const groupFilter = params.get("group")?.trim() || "";

    const parties =
      summary === "CUSTOMER"
        ? (
            await prisma.customer.findMany({
              where: {
                businessUnitId: { in: unitIds },
                ...(isUuid(partyIdFilter) ? { id: partyIdFilter! } : {}),
                ...(groupFilter ? { customerGroup: { name: groupFilter } } : {}),
              },
              select: { id: true, code: true, name: true, phone: true, customerGroup: { select: { name: true } } },
              orderBy: { name: "asc" },
            })
          ).map((c) => ({
            id: c.id,
            code: c.code,
            name: c.name,
            phone: c.phone ?? "",
            partnerGroup: c.customerGroup?.name ?? "General",
          }))
        : (
            await prisma.supplier.findMany({
              where: {
                businessUnitId: { in: unitIds },
                ...(isUuid(partyIdFilter) ? { id: partyIdFilter! } : {}),
                ...(groupFilter ? { OR: [{ group: { name: groupFilter } }, { type: groupFilter }] } : {}),
              },
              select: { id: true, code: true, name: true, phone: true, type: true, group: { select: { name: true } } },
              orderBy: { name: "asc" },
            })
          ).map((s) => ({
            id: s.id,
            code: s.code,
            name: s.name,
            phone: s.phone ?? "",
            partnerGroup: s.group?.name ?? s.type ?? "General",
          }));

    const rows = await Promise.all(
      parties.map(async (p) => {
        const all = summary === "CUSTOMER"
          ? await customerEntries(p.id, officeFilter, unitIds, allowedOfficeIds)
          : await supplierEntries(p.id, officeFilter, unitIds, allowedOfficeIds);
        const totals = summarizeEntries(all, from, to);
        return {
          partyId: p.id,
          code: p.code,
          name: p.name,
          phone: p.phone,
          partnerGroup: p.partnerGroup,
          ...totals,
          txCount: all.length,
        };
      }),
    );

    // Show selected party always; otherwise show parties that have any balance or movement.
    const visible = isUuid(partyIdFilter)
      ? rows
      : rows.filter(
          (r) =>
            r.txCount > 0 ||
            Math.abs(r.opening) > 0.005 ||
            Math.abs(r.debit) > 0.005 ||
            Math.abs(r.credit) > 0.005 ||
            Math.abs(r.closing) > 0.005,
        );

    return NextResponse.json({ success: true, data: visible });
  }

  const type = params.get("type") as PartyType | null;
  const partyId = params.get("partyId");
  if ((type !== "SUPPLIER" && type !== "CUSTOMER") || !isUuid(partyId)) {
    return NextResponse.json({ success: false, error: "Select the supplier or customer." }, { status: 400 });
  }
  const owned = type === "CUSTOMER"
    ? await prisma.customer.findFirst({ where: { id: partyId!, businessUnitId: { in: unitIds } }, select: { id: true } })
    : await prisma.supplier.findFirst({ where: { id: partyId!, businessUnitId: { in: unitIds } }, select: { id: true } });
  if (!owned) {
    return NextResponse.json({ success: false, error: "Partner not found in this business unit." }, { status: 404 });
  }
  const officeFilter = params.get("office");
  const from = isoDateOrNull(params.get("fromDate"));
  const to = isoDateOrNull(params.get("toDate"));

  const all = (type === "SUPPLIER"
    ? await supplierEntries(partyId!, officeFilter, unitIds, allowedOfficeIds)
    : await customerEntries(partyId!, officeFilter, unitIds, allowedOfficeIds)).sort(
    (a, b) => a.date.getTime() - b.date.getTime() || a.number.localeCompare(b.number),
  );
  // Balance is debit minus credit: positive means the party owes us (Dr), negative that we owe them (Cr).
  let opening = 0;
  for (const e of all) if (from && e.date < from) opening += e.debit - e.credit;
  let balance = opening;
  const entries = all
    .filter((e) => (!from || e.date >= from) && (!to || e.date <= to))
    .map((e) => {
      balance += e.debit - e.credit;
      return {
        date: day(e.date),
        officeName: e.officeName,
        voucherNumber: e.number,
        voucherId: e.voucherId ?? null,
        contraAccountName: e.contraAccountName,
        particulars: e.particulars,
        debit: e.debit,
        credit: e.credit,
        balance: r2(balance),
      };
    });
  return NextResponse.json({ success: true, data: { opening: r2(opening), entries, closing: r2(balance) } });
}

export const GET = apiHandler("accounts:read", handleGET);
