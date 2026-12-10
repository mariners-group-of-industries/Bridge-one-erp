import { NextResponse } from "next/server";
import { db } from "@/lib/prisma/client";
import { apiHandler } from "@/lib/api/handler";
import { can, type Actor } from "@/lib/auth/actor";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { isPlaceInOrgScope, resolvePurchaseOrgScope } from "@/lib/purchase-store/governance";
import { accountsInOffices, bankUnitWhere } from "@/lib/accounting/unit-scope";

/** The accounts overview and reports read everything; other pages only their own data. */
const REPORTS = ["/accounts", "/accounts/financial-reports", "/accounts/other-reports"];

/** Pages that may load each section of the shared accounting store. */
const SECTION_PAGES = {
  budgets: ["/accounts/budget"],
  vouchers: ["/accounts/journal", "/accounts/chart-of-accounts"],
  coaPermissions: ["/accounts/chart-of-accounts"],
  bankAccounts: ["/accounts/banking", "/accounts/cheque-setup", "/accounts/cheque-issue", "/accounts/fund-transfers", "/accounts/expenses"],
  facilities: ["/accounts/banking"],
  chequeBooks: ["/accounts/banking", "/accounts/cheque-setup", "/accounts/cheque-issue"],
  chequeIssues: ["/accounts/banking", "/accounts/cheque-issue"],
  receivedCheques: ["/accounts/banking", "/accounts/cheque-issue"],
  expenses: ["/accounts/expenses"],
  fundTransfers: ["/accounts/fund-transfers"],
} as const;

async function handleGET(_request: Request, _context: unknown, actor: Actor) {
  try {
    const prisma = db();
    const may = (section: keyof typeof SECTION_PAGES) =>
      [...REPORTS, ...SECTION_PAGES[section]].some((page) => can(actor, page));
    const none = Promise.resolve([]);

    // Resolve Business Unit & Org Access offices first so every Accounts table is strictly isolated per BU.
    const [unitIds, orgScope, allOffices] = await Promise.all([
      scopedBusinessUnitIds(actor),
      resolvePurchaseOrgScope(actor),
      prisma.office.findMany({ select: { id: true, name: true, businessUnitId: true }, orderBy: { name: "asc" } }),
    ]);
    const allowedOffices = allOffices
      .filter((o) => unitIds.includes(o.businessUnitId) && isPlaceInOrgScope(orgScope, { officeId: o.id, businessUnitId: o.businessUnitId }))
      .map(({ id, name }) => ({ id, name }));
    const buScoped = Boolean(actor.businessUnitScope);
    const allowedOfficeIds = allowedOffices.map((o) => o.id);
    const allowedOfficeSet = new Set(allowedOfficeIds);
    const officeWhere = buScoped ? { officeId: { in: allowedOfficeIds } } : {};
    const transferWhere = buScoped
      ? { OR: [{ fromOfficeId: { in: allowedOfficeIds } }, { toOfficeId: { in: allowedOfficeIds } }] }
      : {};

    const [
      rawAccounts,
      costCenters,
      budgets,
      vouchers,
      rawCoaPermissions,
      rawBankAccounts,
      facilities,
      rawChequeBooks,
      rawChequeIssues,
      rawReceivedCheques,
      expenses,
      fundTransfers,
      employees,
    ] = await Promise.all([
      // Shared heads plus this unit's own offices' accounts (not another unit's).
      prisma.account.findMany({ where: buScoped ? accountsInOffices(allowedOfficeIds) : {}, orderBy: { code: "asc" } }),
      prisma.costCenter.findMany({ where: officeWhere, orderBy: { code: "asc" } }),
      may("budgets") ? prisma.budget.findMany({ where: officeWhere, include: { items: true }, orderBy: { createdAt: "desc" } }) : none,
      may("vouchers") ? prisma.journalVoucher.findMany({ where: officeWhere, include: { lines: true }, orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }] }) : none,
      may("coaPermissions") ? prisma.coaPermission.findMany({ orderBy: [{ employeeName: "asc" }, { accountHeadCode: "asc" }] }) : none,
      may("bankAccounts") ? prisma.bankAccount.findMany({ where: bankUnitWhere(actor), orderBy: { bankName: "asc" } }) : none,
      may("facilities") ? prisma.bankFacility.findMany({ where: officeWhere, orderBy: { createdAt: "desc" } }) : none,
      may("chequeBooks") ? prisma.chequeBook.findMany({ where: bankUnitWhere(actor), orderBy: { createdAt: "desc" } }) : none,
      may("chequeIssues") ? prisma.chequeIssue.findMany({ where: bankUnitWhere(actor), orderBy: { issueDate: "desc" } }) : none,
      may("receivedCheques") ? prisma.receivedCheque.findMany({ where: bankUnitWhere(actor), orderBy: { receivedDate: "desc" } }) : none,
      may("expenses") ? prisma.expenseRecord.findMany({ where: officeWhere, include: { lines: { orderBy: { lineNo: "asc" } } }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] }) : none,
      may("fundTransfers") ? prisma.fundTransfer.findMany({ where: transferWhere, orderBy: [{ requestDate: "desc" }, { createdAt: "desc" }] }) : none,
      prisma.employee.findMany({
        where: { isActive: true, ...officeWhere },
        select: { id: true, employeeCode: true, name: true, designation: true, department: true, officeId: true },
        orderBy: { name: "asc" },
      }),
    ]);

    const rawAccById = new Map(rawAccounts.map((a) => [a.id, a]));
    const bankAccounts = buScoped
      ? rawBankAccounts.filter((b) => {
          const gl = b.glAccountId ? rawAccById.get(b.glAccountId) : undefined;
          return Boolean(gl?.officeId && allowedOfficeSet.has(gl.officeId));
        })
      : rawBankAccounts;
    const allowedBankIds = new Set(bankAccounts.map((b) => b.id));
    const chequeBooks = buScoped ? rawChequeBooks.filter((c) => c.bankAccountId && allowedBankIds.has(c.bankAccountId)) : rawChequeBooks;
    const chequeIssues = buScoped ? rawChequeIssues.filter((c) => c.bankAccountId && allowedBankIds.has(c.bankAccountId)) : rawChequeIssues;
    const allowedBankNames = new Set(bankAccounts.map((b) => b.bankName.toLowerCase()));
    const receivedCheques = buScoped
      ? rawReceivedCheques.filter((c) => allowedBankNames.has(c.bankName.toLowerCase()))
      : rawReceivedCheques;

    const allowedEmployeeIds = new Set(employees.map((e) => e.id));
    const coaPermissions = buScoped
      ? rawCoaPermissions.filter((p) => allowedEmployeeIds.has(p.employeeId))
      : rawCoaPermissions;

    // When a single Business Unit is selected, recompute COA balances strictly from that BU's posted vouchers
    // so balances from other Business Units never leak into this BU.
    let accounts = rawAccounts;
    if (buScoped) {
      const balByAccount = new Map<string, number>();
      const typeById = new Map(rawAccounts.map((a) => [a.id, a.accountType]));
      for (const v of vouchers) {
        if (v.status !== "POSTED" && v.status !== "APPROVED") continue;
        for (const l of v.lines) {
          if (!l.accountId) continue;
          const t = typeById.get(l.accountId);
          const debit = Number(l.debit ?? 0);
          const credit = Number(l.credit ?? 0);
          const creditNormal = t === "LIABILITY" || t === "EQUITY" || t === "REVENUE" || t === "INCOME";
          const delta = creditNormal ? credit - debit : debit - credit;
          balByAccount.set(l.accountId, (balByAccount.get(l.accountId) ?? 0) + delta);
        }
      }
      accounts = rawAccounts.map((a) => {
        const includeOpening = !a.officeId || allowedOfficeSet.has(a.officeId);
        const opening = includeOpening ? Number(a.openingBalance ?? 0) : 0;
        const total = opening + (balByAccount.get(a.id) ?? 0);
        return {
          ...a,
          openingBalance: Number(opening.toFixed(2)) as unknown as typeof a.openingBalance,
          currentBalance: Number(total.toFixed(2)) as unknown as typeof a.currentBalance,
        };
      });
    }

    return NextResponse.json({
      success: true,
      data: {
        accounts,
        costCenters,
        budgets,
        vouchers,
        coaPermissions,
        bankAccounts,
        facilities,
        chequeBooks,
        chequeIssues,
        receivedCheques,
        expenses,
        fundTransfers,
        offices: allowedOffices,
        employees,
      },
    });
  } catch (error) {
    console.error("Failed to fetch all accounts data:", error);
    return NextResponse.json({ success: false, error: "Failed to fetch all accounts data" }, { status: 500 });
  }
}

export const GET = apiHandler("accounts:read", handleGET);
