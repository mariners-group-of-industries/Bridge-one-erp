/**
 * Accounts setup for the customer demo: the standard chart of accounts, a ledger
 * for every auto-posting role (Accounts › Posting Setup), a demo bank account,
 * an opening-balance voucher and a month of everyday vouchers. Dates are
 * relative to the day the seed runs, so a nightly reset always looks current.
 */
import type { PostingKey } from "@/lib/accounting/posting-rules";
import { createVoucherInTx, ensureStandardCoaHierarchy } from "@/lib/accounting/accounts-service";
import { savePostingRoles } from "@/lib/accounting/posting.service";
import { db } from "@/lib/prisma/client";
import type { DemoMaster } from "./master";

export const DEMO_ACCOUNTS_ACTOR = "Demo Accountant";

type Kind = "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
const LEDGERS: { code: string; name: string; parent: string; type: Kind; subtype: string; roles?: PostingKey[] }[] = [
  { code: "10101001", name: "Cash In Hand", parent: "10101", type: "ASSET", subtype: "CASH_IN_HAND", roles: ["CASH"] },
  { code: "10102001", name: "Demo Bank Ltd - Current A/C", parent: "10102", type: "ASSET", subtype: "CASH_AT_BANK", roles: ["BANK"] },
  { code: "10201001", name: "Trade Receivables - Customers", parent: "10201", type: "ASSET", subtype: "ACCOUNTS_RECEIVABLE", roles: ["RECEIVABLE", "ASSET_DISPOSAL_PROCEEDS"] },
  { code: "10301001", name: "Finished Goods & Material Inventory", parent: "10301", type: "ASSET", subtype: "INVENTORY", roles: ["INVENTORY"] },
  { code: "10301002", name: "Work In Progress", parent: "10301", type: "ASSET", subtype: "INVENTORY", roles: ["WORK_IN_PROGRESS"] },
  { code: "20101001", name: "Plant & Machinery", parent: "20101", type: "ASSET", subtype: "FIXED_ASSET", roles: ["FIXED_ASSET"] },
  { code: "20101002", name: "Accumulated Depreciation", parent: "20101", type: "ASSET", subtype: "FIXED_ASSET", roles: ["ACCUMULATED_DEPRECIATION"] },
  { code: "20101003", name: "Asset Clearing", parent: "20101", type: "ASSET", subtype: "FIXED_ASSET", roles: ["ASSET_CLEARING"] },
  { code: "30101001", name: "Trade Payables - Suppliers", parent: "30101", type: "LIABILITY", subtype: "ACCOUNTS_PAYABLE", roles: ["PAYABLE", "ASSET_MAINTENANCE_PAYABLE"] },
  { code: "30201", name: "VAT & Withholding Tax", parent: "302", type: "LIABILITY", subtype: "TAX_PAYABLE", roles: ["VAT_PAYABLE"] },
  { code: "30301", name: "Salary & Utility Provisions", parent: "303", type: "LIABILITY", subtype: "ACCRUED_LIABILITY", roles: ["SALARY_PAYABLE"] },
  { code: "40101", name: "Term Bank Loan", parent: "401", type: "LIABILITY", subtype: "LONG_TERM_LOAN" },
  { code: "50101001", name: "Paid-Up Capital", parent: "50101", type: "EQUITY", subtype: "CAPITAL" },
  { code: "50201001", name: "Revaluation Reserve", parent: "502", type: "EQUITY", subtype: "RETAINED_EARNINGS", roles: ["REVALUATION_RESERVE"] },
  { code: "60101001", name: "Product Sales Revenue", parent: "60101", type: "REVENUE", subtype: "SALES_REVENUE", roles: ["SALES_REVENUE"] },
  { code: "60201", name: "Miscellaneous Income", parent: "602", type: "REVENUE", subtype: "OTHER_INCOME", roles: ["ASSET_DISPOSAL_GAIN_LOSS"] },
  { code: "70101001", name: "Cost Of Goods Sold", parent: "70101", type: "EXPENSE", subtype: "COGS", roles: ["COGS"] },
  { code: "70101002", name: "Direct Purchase Expense", parent: "70101", type: "EXPENSE", subtype: "COGS", roles: ["PURCHASE_EXPENSE"] },
  { code: "70101003", name: "Stock Adjustment & Consumption", parent: "70101", type: "EXPENSE", subtype: "COGS", roles: ["STOCK_ADJUSTMENT"] },
  { code: "80101001", name: "Administrative & Operating Expense", parent: "80101", type: "EXPENSE", subtype: "OPERATING_EXPENSE" },
  { code: "80101002", name: "Salary & Allowances", parent: "80101", type: "EXPENSE", subtype: "OPERATING_EXPENSE", roles: ["SALARY_EXPENSE"] },
  { code: "80101003", name: "Office Rent", parent: "80101", type: "EXPENSE", subtype: "OPERATING_EXPENSE" },
  { code: "80101004", name: "Utilities (Electricity, Gas, Water)", parent: "80101", type: "EXPENSE", subtype: "OPERATING_EXPENSE" },
  { code: "80101005", name: "Transport & Distribution", parent: "80101", type: "EXPENSE", subtype: "OPERATING_EXPENSE" },
  { code: "80101006", name: "Marketing & Promotion", parent: "80101", type: "EXPENSE", subtype: "OPERATING_EXPENSE" },
  { code: "80101007", name: "Depreciation Expense", parent: "80101", type: "EXPENSE", subtype: "OPERATING_EXPENSE", roles: ["DEPRECIATION_EXPENSE"] },
  { code: "80101008", name: "Repair & Maintenance", parent: "80101", type: "EXPENSE", subtype: "OPERATING_EXPENSE", roles: ["ASSET_MAINTENANCE_EXPENSE"] },
  { code: "80101009", name: "Impairment Loss", parent: "80101", type: "EXPENSE", subtype: "OPERATING_EXPENSE", roles: ["IMPAIRMENT_LOSS"] },
];

const normal = (t: Kind) => (t === "ASSET" || t === "EXPENSE" ? "DEBIT" : "CREDIT");
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** `today` (YYYY-MM-DD) moved by `days`. */
function shift(today: string, days: number): Date {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export async function seedDemoAccounts(master: DemoMaster, today: string, log: (line: string) => void) {
  const prisma = db();
  await ensureStandardCoaHierarchy(prisma);

  const ids: Record<string, string> = {};
  for (const l of LEDGERS) {
    const row = await prisma.account.upsert({
      where: { code: l.code },
      create: { code: l.code, name: l.name, parentCode: l.parent, accountType: l.type, accountSubtype: l.subtype, tierLevel: "GL", normalBalance: normal(l.type), isGroup: false },
      update: { name: l.name },
    });
    ids[l.code] = row.id;
  }

  const roles: Record<string, string> = {};
  for (const l of LEDGERS) for (const r of l.roles ?? []) roles[r] = ids[l.code];
  await savePostingRoles(roles, DEMO_ACCOUNTS_ACTOR);
  log(`Chart of accounts ready; ${Object.keys(roles).length} posting roles mapped.`);

  await prisma.bankAccount.create({
    data: {
      accountNumber: "0000-1234-5678-01",
      bankName: "Demo Bank Ltd",
      branchName: "Gulshan Branch",
      accountHolder: "BridgeOne Demo Foods",
      shortName: "DBL-Current",
      accountType: "CURRENT",
      currency: "BDT",
      glAccountId: ids["10102001"],
      glAccountName: "Demo Bank Ltd - Current A/C",
      openingBalance: 0,
      currentBalance: 0,
    },
  });

  const monthStart = `${today.slice(0, 7)}-01`;
  const opening = shift(monthStart, -1);
  const head = master.offices.head;
  const vouchers: { date: Date; type: string; trans: string; narration: string; office: { id: string; name: string }; lines: [string, number, number][] }[] = [
    {
      date: opening, type: "JOURNAL", trans: "Journal", office: head,
      narration: "Opening balances brought forward",
      lines: [
        ["10101001", 450000, 0], ["10102001", 6500000, 0], ["10301001", 0, 0], ["20101001", 12000000, 0],
        ["40101", 0, 5000000], ["50101001", 0, 13950000],
      ],
    },
    { date: shift(monthStart, 0), type: "PAYMENT", trans: "Bank Payment", office: head, narration: "Office rent for the month - Head Office", lines: [["80101003", 180000, 0], ["10102001", 0, 180000]] },
    { date: shift(monthStart, 2), type: "PAYMENT", trans: "Cash Payment", office: master.offices.factory, narration: "Factory electricity bill", lines: [["80101004", 96500, 0], ["10101001", 0, 96500]] },
    { date: shift(monthStart, 4), type: "PAYMENT", trans: "Bank Payment", office: master.offices.sales, narration: "Trade marketing - retailer display campaign", lines: [["80101006", 125000, 0], ["10102001", 0, 125000]] },
    { date: shift(monthStart, 6), type: "PAYMENT", trans: "Cash Payment", office: master.offices.chattogram, narration: "Depot delivery fuel & tolls", lines: [["80101005", 38400, 0], ["10101001", 0, 38400]] },
    { date: shift(monthStart, 8), type: "CONTRA", trans: "Contra", office: head, narration: "Cash withdrawn from bank for petty cash", lines: [["10101001", 200000, 0], ["10102001", 0, 200000]] },
    { date: shift(monthStart, 9), type: "PAYMENT", trans: "Cash Payment", office: head, narration: "Stationery & office supplies", lines: [["80101001", 14750, 0], ["10101001", 0, 14750]] },
  ];

  const todayDate = new Date(`${today}T00:00:00Z`);
  let count = 0;
  for (const v of vouchers) {
    if (v.date > todayDate) continue; // never post into the future
    const lines = v.lines.filter(([, d, c]) => d || c).map(([code, debit, credit]) => ({ accountId: ids[code], accountCode: code, accountName: LEDGERS.find((l) => l.code === code)!.name, debit, credit }));
    await prisma.$transaction((tx) =>
      createVoucherInTx(tx, {
        transactionDate: v.date,
        officeId: v.office.id,
        officeName: v.office.name,
        journalType: v.type,
        transType: v.trans,
        narration: v.narration,
        status: "POSTED",
        createdBy: DEMO_ACCOUNTS_ACTOR,
        lines,
      }),
    );
    count++;
  }
  log(`Vouchers: ${count} (opening balance on ${isoDay(opening)}).`);
}
