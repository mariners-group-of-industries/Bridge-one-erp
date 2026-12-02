import { db } from "@/lib/prisma/client";
import { ensureStandardCoaHierarchy } from "@/lib/accounting/accounts-service";
import { fiscalYearOf } from "@/lib/accounting/posting-rules";
import { nextMonthlyDocNo } from "@/lib/doc-serial";

const DEMO_TAG = "[DEMO_ACC]";
const DEMO_ACTOR = "Md. Roni Mridha (Demo)";
const r2 = (n: number) => Math.round(n * 100) / 100;

interface DemoLineSpec {
  accountId: string;
  accountCode: string;
  accountName: string;
  normalBalance: string;
  debit: number;
  credit: number;
  narration?: string | null;
  partnerType?: "CUSTOMER" | "SUPPLIER" | "EMPLOYEE" | null;
  partnerId?: string | null;
  partnerName?: string | null;
}

export async function clearAccountsDemo() {
  const prisma = db();
  return prisma.$transaction(async (tx) => {
    const demoVouchers = await tx.journalVoucher.findMany({
      where: { createdBy: DEMO_ACTOR },
      include: { lines: true },
    });

    // Reverse posted balances before deleting demo vouchers
    for (const v of demoVouchers) {
      if (v.status === "POSTED") {
        for (const l of v.lines) {
          if (!l.accountId) continue;
          const acc = await tx.account.findUnique({ where: { id: l.accountId }, select: { id: true, normalBalance: true } });
          if (!acc) continue;
          const delta = acc.normalBalance === "DEBIT" ? Number(l.debit) - Number(l.credit) : Number(l.credit) - Number(l.debit);
          if (Math.abs(delta) > 0.001) {
            await tx.account.update({ where: { id: acc.id }, data: { currentBalance: { decrement: delta } } });
          }
        }
      }
    }

    const vouchersDeleted = await tx.journalVoucher.deleteMany({ where: { createdBy: DEMO_ACTOR } });
    const expensesDeleted = await tx.expenseRecord.deleteMany({ where: { description: { contains: DEMO_TAG } } });
    const transfersDeleted = await tx.fundTransfer.deleteMany({ where: { purpose: { contains: DEMO_TAG } } });
    const budgetsDeleted = await tx.budget.deleteMany({ where: { createdBy: DEMO_ACTOR } });

    return {
      vouchersDeleted: vouchersDeleted.count,
      expensesDeleted: expensesDeleted.count,
      transfersDeleted: transfersDeleted.count,
      budgetsDeleted: budgetsDeleted.count,
    };
  });
}

export async function seedAccountsDemo(log: (line: string) => void = () => {}) {
  const prisma = db();

  // Clear previous demo run cleanly first so re-running is 100% idempotent
  const removed = await clearAccountsDemo();
  if (removed.vouchersDeleted > 0) {
    log(`Cleared previous demo data (${removed.vouchersDeleted} vouchers).`);
  }

  // 1. Ensure Standard COA exists
  await ensureStandardCoaHierarchy(prisma);

  // 2. Load real offices (MBB_PLC-HO, SIP_Factory-Nalka, BSCIC Factory-Saydabad, HO-Sales and Marketing)
  const offices = await prisma.office.findMany({
    select: { id: true, name: true, businessUnitId: true },
    orderBy: { name: "asc" },
  });
  if (!offices.length) {
    throw new Error("No offices found in database. Create at least one company / office first.");
  }

  const pickOffice = (keyword: string) =>
    offices.find((o) => o.name.toLowerCase().includes(keyword)) ?? offices[0];
  const mbbOffice = pickOffice("mbb");
  const sipOffice = pickOffice("sip");
  const bscicOffice = pickOffice("bscic");
  const salesOffice = pickOffice("sales");
  const businessUnitId = mbbOffice.businessUnitId;

  log(`Using offices: ${[mbbOffice, sipOffice, bscicOffice, salesOffice].map((o) => o.name).join(" | ")}`);

  // 3. Ensure key GL accounts exist
  async function ensureAccount(spec: {
    code: string;
    name: string;
    accountType: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
    accountSubtype: string;
    normalBalance: "DEBIT" | "CREDIT";
    parentCode?: string;
    altCodes?: string[];
    nameLike?: string;
  }) {
    const candidates = [spec.code, ...(spec.altCodes ?? [])];
    const byCode = await prisma.account.findFirst({
      where: { code: { in: candidates }, isGroup: false },
      orderBy: { code: "asc" },
    });
    if (byCode) return byCode;

    if (spec.nameLike) {
      const byName = await prisma.account.findFirst({
        where: { name: { contains: spec.nameLike, mode: "insensitive" }, isGroup: false },
      });
      if (byName) return byName;
    }

    return prisma.account.create({
      data: {
        code: spec.code,
        name: spec.name,
        parentCode: spec.parentCode ?? null,
        accountType: spec.accountType,
        accountSubtype: spec.accountSubtype,
        tierLevel: "GL",
        normalBalance: spec.normalBalance,
        isGroup: false,
        status: "Active",
      },
    });
  }

  const [
    cashAcc,
    bankAcc,
    arAcc,
    invAcc,
    apAcc,
    vatAcc,
    oldBalAcc,
    revenueAcc,
    cogsAcc,
    rentExpAcc,
    promoExpAcc,
    advEmpAcc,
  ] = await Promise.all([
    ensureAccount({ code: "10101001", altCodes: ["1110"], name: "Cash In Hand - MBB PLC", accountType: "ASSET", accountSubtype: "CASH_IN_HAND", normalBalance: "DEBIT", parentCode: "10101", nameLike: "Cash in Hand" }),
    ensureAccount({ code: "10102001", altCodes: ["1120"], name: "MBBL IBBL: 20503320100198701", accountType: "ASSET", accountSubtype: "CASH_AT_BANK", normalBalance: "DEBIT", parentCode: "10102", nameLike: "IBBL" }),
    ensureAccount({ code: "10201001", altCodes: ["1200"], name: "Accounts receivable", accountType: "ASSET", accountSubtype: "ACCOUNTS_RECEIVABLE", normalBalance: "DEBIT", parentCode: "10201", nameLike: "Accounts receivable" }),
    ensureAccount({ code: "10301001", altCodes: ["1300"], name: "Inventory", accountType: "ASSET", accountSubtype: "INVENTORY", normalBalance: "DEBIT", parentCode: "10301", nameLike: "Inventory" }),
    ensureAccount({ code: "30101001", altCodes: ["2100"], name: "Accounts payable", accountType: "LIABILITY", accountSubtype: "ACCOUNTS_PAYABLE", normalBalance: "CREDIT", parentCode: "30101", nameLike: "Accounts payable" }),
    ensureAccount({ code: "30302001", altCodes: ["2200"], name: "VAT Payable", accountType: "LIABILITY", accountSubtype: "CURRENT_LIABILITY", normalBalance: "CREDIT", parentCode: "303", nameLike: "VAT Payable" }),
    ensureAccount({ code: "30201003", altCodes: ["40101001", "3100"], name: "Partner Old Balance", accountType: "EQUITY", accountSubtype: "EQUITY", normalBalance: "CREDIT", parentCode: "40101" }),
    ensureAccount({ code: "60101001", altCodes: ["4100"], name: "Sales revenue", accountType: "REVENUE", accountSubtype: "OPERATING_REVENUE", normalBalance: "CREDIT", parentCode: "60101", nameLike: "Sales revenue" }),
    ensureAccount({ code: "70101001", altCodes: ["5100"], name: "Cost of Goods Sold", accountType: "EXPENSE", accountSubtype: "COGS", normalBalance: "DEBIT", parentCode: "70101", nameLike: "Cost of Goods" }),
    ensureAccount({ code: "80101001", altCodes: ["5200"], name: "Factory Rent & Utilities", accountType: "EXPENSE", accountSubtype: "OPERATING_EXPENSE", normalBalance: "DEBIT", parentCode: "80101", nameLike: "Rent" }),
    ensureAccount({ code: "80201001", altCodes: ["5300"], name: "Business Promotion Expenses", accountType: "EXPENSE", accountSubtype: "OPERATING_EXPENSE", normalBalance: "DEBIT", parentCode: "80201", nameLike: "Promotion" }),
    ensureAccount({ code: "10501001", altCodes: ["10501"], name: "Advance to Employee", accountType: "ASSET", accountSubtype: "ADVANCE", normalBalance: "DEBIT", parentCode: "10501", nameLike: "Advance" }),
  ]);

  // Ensure a bank account row is linked to bankAcc
  const existingBank = await prisma.bankAccount.findFirst({ where: { accountNumber: "20503320100198701" } });
  if (!existingBank) {
    await prisma.bankAccount.create({
      data: {
        accountNumber: "20503320100198701",
        bankName: "Islami Bank Bangladesh PLC",
        branchName: "Motijheel Corporate Branch",
        accountHolder: "Mariners Bangladesh PLC",
        shortName: "MBBL-IBBL",
        accountType: "CURRENT",
        currency: "BDT",
        glAccountId: bankAcc.id,
        glAccountName: bankAcc.name,
        openingBalance: 1500000,
        currentBalance: 1500000,
        reconciliationStatus: "RECONCILED",
        isActive: true,
      },
    });
  }

  // 4. Ensure Demo Customer Groups, Customers, and Suppliers
  async function ensureCustomerGroup(name: string) {
    const found = await prisma.customerGroup.findFirst({ where: { businessUnitId, name } });
    if (found) return found;
    return prisma.customerGroup.create({ data: { businessUnitId, name } });
  }
  const boguraGroup = await ensureCustomerGroup("Bogura Region");
  const dhakaGroup = await ensureCustomerGroup("Dhaka Region");

  async function ensureCustomer(spec: { code: string; name: string; phone: string; groupId: string; officeId: string }) {
    const found = await prisma.customer.findFirst({ where: { businessUnitId, code: spec.code } });
    if (found) return found;
    return prisma.customer.create({
      data: {
        businessUnitId,
        code: spec.code,
        name: spec.name,
        phone: spec.phone,
        customerGroupId: spec.groupId,
        officeId: spec.officeId,
        isActive: true,
      },
    });
  }

  const eshaCustomer = await ensureCustomer({
    code: "30042507018",
    name: "M/s Esha Enterprise-Sirajganj",
    phone: "01787525326",
    groupId: boguraGroup.id,
    officeId: sipOffice.id,
  });
  const rahimCustomer = await ensureCustomer({
    code: "30042507019",
    name: "M/s Rahim Traders-Dhaka",
    phone: "01711223344",
    groupId: dhakaGroup.id,
    officeId: salesOffice.id,
  });

  async function ensureSupplier(spec: { code: string; name: string; type: string; phone: string }) {
    const found = await prisma.supplier.findFirst({ where: { businessUnitId, code: spec.code } });
    if (found) return found;
    return prisma.supplier.create({
      data: {
        businessUnitId,
        code: spec.code,
        name: spec.name,
        type: spec.type,
        phone: spec.phone,
        isActive: true,
      },
    });
  }

  const packfireSupplier = await ensureSupplier({
    code: "SUP-2611001",
    name: "Packfire Packaging Ltd",
    type: "LOCAL",
    phone: "01819223344",
  });
  const flourSupplier = await ensureSupplier({
    code: "SUP-2611002",
    name: "Bengal Flour Mills Ltd",
    type: "LOCAL",
    phone: "01715889900",
  });

  // Helper to post a balanced demo voucher with exact monthly office-coded serial
  const lineOf = (
    acc: { id: string; code: string; name: string; normalBalance: string },
    debit: number,
    credit: number,
    opts?: { narration?: string; partnerType?: "CUSTOMER" | "SUPPLIER" | "EMPLOYEE"; partnerId?: string; partnerName?: string },
  ): DemoLineSpec => ({
    accountId: acc.id,
    accountCode: acc.code,
    accountName: acc.name,
    normalBalance: acc.normalBalance,
    debit: r2(debit),
    credit: r2(credit),
    narration: opts?.narration ?? null,
    partnerType: opts?.partnerType ?? null,
    partnerId: opts?.partnerId ?? null,
    partnerName: opts?.partnerName ?? null,
  });

  const createdVouchers: string[] = [];

  async function postDemoVoucher(spec: {
    prefix: string;
    date: string;
    office: { id: string; name: string };
    journalType: string;
    transType: string;
    narration: string | ((voucherNo: string) => string);
    referenceNumber?: string;
    status?: "POSTED" | "PENDING";
    lines: DemoLineSpec[];
  }) {
    const txDate = new Date(`${spec.date}T00:00:00.000Z`);
    const totalDebit = r2(spec.lines.reduce((s, l) => s + l.debit, 0));
    const totalCredit = r2(spec.lines.reduce((s, l) => s + l.credit, 0));
    if (Math.abs(totalDebit - totalCredit) > 0.01) {
      throw new Error(`Unbalanced demo voucher (${totalDebit} != ${totalCredit})`);
    }

    const voucher = await prisma.$transaction(async (tx) => {
      const voucherNumber = await nextMonthlyDocNo(spec.prefix, spec.office.name, spec.date, async (stem) =>
        (
          await tx.journalVoucher.findFirst({
            where: { voucherNumber: { startsWith: stem } },
            orderBy: { voucherNumber: "desc" },
            select: { voucherNumber: true },
          })
        )?.voucherNumber,
      );
      const narration = typeof spec.narration === "function" ? spec.narration(voucherNumber) : spec.narration;
      const status = spec.status ?? "POSTED";

      const created = await tx.journalVoucher.create({
        data: {
          voucherNumber,
          transactionDate: txDate,
          officeId: spec.office.id,
          officeName: spec.office.name,
          fiscalYear: fiscalYearOf(txDate),
          journalType: spec.journalType,
          transType: spec.transType,
          narration,
          referenceNumber: spec.referenceNumber ?? null,
          totalDebit,
          totalCredit,
          amount: totalDebit,
          status,
          createdBy: DEMO_ACTOR,
          preparedBy: DEMO_ACTOR,
          approvedBy: status === "POSTED" ? DEMO_ACTOR : null,
          postedAt: status === "POSTED" ? new Date() : null,
          lines: {
            create: spec.lines.map((l, idx) => ({
              lineNo: idx + 1,
              accountId: l.accountId,
              accountCode: l.accountCode,
              accountName: l.accountName,
              debit: l.debit,
              credit: l.credit,
              narration: l.narration,
              partnerType: l.partnerType,
              partnerId: l.partnerId,
              partnerName: l.partnerName,
            })),
          },
        },
      });

      if (status === "POSTED") {
        for (const l of spec.lines) {
          const delta = l.normalBalance === "DEBIT" ? l.debit - l.credit : l.credit - l.debit;
          if (Math.abs(delta) > 0.001) {
            await tx.account.update({ where: { id: l.accountId }, data: { currentBalance: { increment: delta } } });
          }
        }
      }
      return created;
    });

    createdVouchers.push(`${voucher.voucherNumber} (${spec.transType})`);
    return voucher;
  }

  // ── 5. Seed Complete End-to-End Balanced Accounting Flow ──────────────────

  // A. Opening Balances (Cash, Bank, Inventory)
  await postDemoVoucher({
    prefix: "JV",
    date: "2026-11-01",
    office: mbbOffice,
    journalType: "OPENING",
    transType: "Opening Journal",
    narration: "Opening Cash, Bank & Inventory Balance Brought Forward - FY 2026-2027",
    referenceNumber: "OB-1101261100001",
    lines: [
      lineOf(cashAcc, 850000, 0),
      lineOf(bankAcc, 1500000, 0),
      lineOf(invAcc, 950000, 0),
      lineOf(oldBalAcc, 0, 3300000),
    ],
  });

  // B. Customer 1: M/s Esha Enterprise-Sirajganj (exact iBOS Customer Ledger flow → Closing 42,047.61)
  await postDemoVoucher({
    prefix: "JV",
    date: "2026-11-05",
    office: mbbOffice,
    journalType: "SYSTEM",
    transType: "Opening Journal",
    narration: "Partner Opening Balance. Reference - POB-1101261100001",
    referenceNumber: "POB-1101261100001",
    lines: [
      lineOf(arAcc, 15698.95, 0, { partnerType: "CUSTOMER", partnerId: eshaCustomer.id, partnerName: eshaCustomer.name }),
      lineOf(oldBalAcc, 0, 15698.95),
    ],
  });

  await postDemoVoucher({
    prefix: "JV",
    date: "2026-11-12",
    office: sipOffice,
    journalType: "SYSTEM",
    transType: "SALES_DELIVERY",
    narration: `Sales to ${eshaCustomer.name} Sales Invoice :SD-1102261100014, Sales Order:SO-1102261100086`,
    referenceNumber: "SD-1102261100014",
    lines: [
      lineOf(arAcc, 85849.92, 0, { partnerType: "CUSTOMER", partnerId: eshaCustomer.id, partnerName: eshaCustomer.name }),
      lineOf(revenueAcc, 0, 74652.10),
      lineOf(vatAcc, 0, 11197.82),
      lineOf(cogsAcc, 58200.00, 0),
      lineOf(invAcc, 0, 58200.00),
    ],
  });

  await postDemoVoucher({
    prefix: "BR",
    date: "2026-11-18",
    office: sipOffice,
    journalType: "SYSTEM",
    transType: "SALES_COLLECTION",
    narration: (vNo) => `Bank Receive- ${vNo} TrId-34261118007764`,
    referenceNumber: "34261118007764",
    lines: [
      lineOf(bankAcc, 60000.00, 0),
      lineOf(arAcc, 0, 60000.00, { partnerType: "CUSTOMER", partnerId: eshaCustomer.id, partnerName: eshaCustomer.name }),
    ],
  });

  await postDemoVoucher({
    prefix: "JV",
    date: "2026-12-01",
    office: sipOffice,
    journalType: "SYSTEM",
    transType: "SALES_DELIVERY",
    narration: `Sales Confirm to ${eshaCustomer.name} Sales Invoice :SD-1102261200059, Sales Order:SO-1102261200039`,
    referenceNumber: "SD-1102261200059",
    lines: [
      lineOf(arAcc, 53194.40, 0, { partnerType: "CUSTOMER", partnerId: eshaCustomer.id, partnerName: eshaCustomer.name }),
      lineOf(revenueAcc, 0, 46256.00),
      lineOf(vatAcc, 0, 6938.40),
      lineOf(cogsAcc, 36400.00, 0),
      lineOf(invAcc, 0, 36400.00),
    ],
  });

  await postDemoVoucher({
    prefix: "JV",
    date: "2026-12-01",
    office: sipOffice,
    journalType: "SYSTEM",
    transType: "SALES_RETURN",
    narration: `Sales Return to ${eshaCustomer.name} with Receive code:RWF-1102261200044`,
    referenceNumber: "RWF-1102261200044",
    lines: [
      lineOf(revenueAcc, 12695.65, 0),
      lineOf(vatAcc, 1904.35, 0),
      lineOf(arAcc, 0, 14600.00, { partnerType: "CUSTOMER", partnerId: eshaCustomer.id, partnerName: eshaCustomer.name }),
      lineOf(invAcc, 9800.00, 0),
      lineOf(cogsAcc, 0, 9800.00),
    ],
  });

  await postDemoVoucher({
    prefix: "BR",
    date: "2026-12-01",
    office: sipOffice,
    journalType: "SYSTEM",
    transType: "SALES_COLLECTION",
    narration: (vNo) => `Bank Receive- ${vNo} TrId-34261201006111`,
    referenceNumber: "34261201006111",
    lines: [
      lineOf(bankAcc, 38095.66, 0),
      lineOf(arAcc, 0, 38095.66, { partnerType: "CUSTOMER", partnerId: eshaCustomer.id, partnerName: eshaCustomer.name }),
    ],
  });

  // C. Customer 2: M/s Rahim Traders-Dhaka (Sales + Cash Receive)
  await postDemoVoucher({
    prefix: "JV",
    date: "2026-12-01",
    office: salesOffice,
    journalType: "SYSTEM",
    transType: "SALES_DELIVERY",
    narration: `Sales Confirm to ${rahimCustomer.name} Sales Invoice :SD-1104261200001, Sales Order:SO-1104261200001`,
    referenceNumber: "SD-1104261200001",
    lines: [
      lineOf(arAcc, 120000.00, 0, { partnerType: "CUSTOMER", partnerId: rahimCustomer.id, partnerName: rahimCustomer.name }),
      lineOf(revenueAcc, 0, 104347.83),
      lineOf(vatAcc, 0, 15652.17),
      lineOf(cogsAcc, 82000.00, 0),
      lineOf(invAcc, 0, 82000.00),
    ],
  });

  await postDemoVoucher({
    prefix: "CR",
    date: "2026-12-01",
    office: salesOffice,
    journalType: "RECEIPT",
    transType: "Cash Receive",
    narration: (vNo) => `Cash Receive- ${vNo}`,
    lines: [
      lineOf(cashAcc, 75000.00, 0),
      lineOf(arAcc, 0, 75000.00, { partnerType: "CUSTOMER", partnerId: rahimCustomer.id, partnerName: rahimCustomer.name }),
    ],
  });

  // D. Suppliers & Purchase Flow (GRN + Due Payment Cash & Bank)
  await postDemoVoucher({
    prefix: "JV",
    date: "2026-11-25",
    office: bscicOffice,
    journalType: "SYSTEM",
    transType: "PURCHASE_RECEIPT",
    narration: `Purchase From ${flourSupplier.name} GRN :GRN-1103261100001, PO:PO-1103261100001`,
    referenceNumber: "GRN-1103261100001",
    lines: [
      lineOf(invAcc, 216700.00, 0),
      lineOf(apAcc, 0, 216700.00, { partnerType: "SUPPLIER", partnerId: flourSupplier.id, partnerName: flourSupplier.name }),
    ],
  });

  await postDemoVoucher({
    prefix: "JV",
    date: "2026-12-01",
    office: bscicOffice,
    journalType: "SYSTEM",
    transType: "PURCHASE_RECEIPT",
    narration: `Purchase From ${packfireSupplier.name} GRN :GRN-1103261200001, PO:PO-1103261200001`,
    referenceNumber: "GRN-1103261200001",
    lines: [
      lineOf(invAcc, 104745.00, 0),
      lineOf(apAcc, 0, 104745.00, { partnerType: "SUPPLIER", partnerId: packfireSupplier.id, partnerName: packfireSupplier.name }),
    ],
  });

  await postDemoVoucher({
    prefix: "CP",
    date: "2026-12-01",
    office: mbbOffice,
    journalType: "SYSTEM",
    transType: "SUPPLIER_PAYMENT",
    narration: `Due Payment for: GRN-1103261200001 (${packfireSupplier.name})`,
    referenceNumber: "GRN-1103261200001",
    lines: [
      lineOf(apAcc, 50000.00, 0, { partnerType: "SUPPLIER", partnerId: packfireSupplier.id, partnerName: packfireSupplier.name }),
      lineOf(cashAcc, 0, 50000.00),
    ],
  });

  await postDemoVoucher({
    prefix: "BP",
    date: "2026-12-01",
    office: mbbOffice,
    journalType: "PAYMENT",
    transType: "Bank Payment",
    narration: `Due Payment for: GRN-1103261100001 (${flourSupplier.name}) Ref-CHQ-884210`,
    referenceNumber: "CHQ-884210",
    lines: [
      lineOf(apAcc, 150000.00, 0, { partnerType: "SUPPLIER", partnerId: flourSupplier.id, partnerName: flourSupplier.name }),
      lineOf(bankAcc, 0, 150000.00),
    ],
  });

  // E. Contra Voucher, Operating Expense & 1 Pending Voucher (for Pending Voucher tab)
  await postDemoVoucher({
    prefix: "CV",
    date: "2026-12-01",
    office: mbbOffice,
    journalType: "CONTRA",
    transType: "Contra Voucher",
    narration: "Cash Deposit to MBBL IBBL Bank Account from Head Office Cash",
    lines: [lineOf(bankAcc, 100000.00, 0), lineOf(cashAcc, 0, 100000.00)],
  });

  await postDemoVoucher({
    prefix: "JV",
    date: "2026-12-01",
    office: mbbOffice,
    journalType: "ADJUSTMENT",
    transType: "Adjustment Journal",
    narration: "Monthly Factory Rent & Utilities Payment - December 2026",
    lines: [lineOf(rentExpAcc, 45000.00, 0), lineOf(cashAcc, 0, 45000.00)],
  });

  await postDemoVoucher({
    prefix: "JV",
    date: "2026-12-01",
    office: salesOffice,
    journalType: "GENERAL",
    transType: "Journal Voucher",
    status: "PENDING",
    narration: "Regional Dealer Trade Promotion Campaign (Pending Approval)",
    lines: [lineOf(promoExpAcc, 18500.00, 0), lineOf(cashAcc, 0, 18500.00)],
  });

  // F. Expense / Advance / Provision Records
  const expNo = await nextMonthlyDocNo("EXP", mbbOffice.name, "2026-12-01", async (stem) =>
    (await prisma.expenseRecord.findFirst({ where: { expenseNumber: { startsWith: stem } }, orderBy: { expenseNumber: "desc" }, select: { expenseNumber: true } }))?.expenseNumber,
  );
  await prisma.expenseRecord.create({
    data: {
      expenseNumber: expNo,
      recordKind: "EXPENSE",
      officeId: mbbOffice.id,
      officeName: mbbOffice.name,
      expenseType: "Utilities & Rent",
      accountId: rentExpAcc.id,
      accountCode: rentExpAcc.code,
      accountName: rentExpAcc.name,
      payeeName: "DESCO / Factory Maintenance",
      amount: 45000,
      date: new Date("2026-12-01T00:00:00.000Z"),
      paymentMethod: "CASH",
      description: `${DEMO_TAG} Monthly factory electricity and utility bill`,
      status: "PAID",
      approvedBy: DEMO_ACTOR,
      paidAt: new Date(),
    },
  });

  const advNo = await nextMonthlyDocNo("ADV", sipOffice.name, "2026-12-01", async (stem) =>
    (await prisma.expenseRecord.findFirst({ where: { expenseNumber: { startsWith: stem } }, orderBy: { expenseNumber: "desc" }, select: { expenseNumber: true } }))?.expenseNumber,
  );
  await prisma.expenseRecord.create({
    data: {
      expenseNumber: advNo,
      recordKind: "ADVANCE",
      officeId: sipOffice.id,
      officeName: sipOffice.name,
      expenseType: "Travel & Field Advance",
      accountId: advEmpAcc.id,
      accountCode: advEmpAcc.code,
      accountName: advEmpAcc.name,
      payeeName: "Md. Shafiqul Islam",
      amount: 25000,
      settledAmount: 10000,
      date: new Date("2026-12-01T00:00:00.000Z"),
      paymentMethod: "CASH",
      description: `${DEMO_TAG} Field conveyance & delivery advance`,
      status: "APPROVED",
      approvedBy: DEMO_ACTOR,
    },
  });

  // G. Fund Transfer
  const ftNo = await nextMonthlyDocNo("FT", mbbOffice.name, "2026-12-01", async (stem) =>
    (await prisma.fundTransfer.findFirst({ where: { transferNumber: { startsWith: stem } }, orderBy: { transferNumber: "desc" }, select: { transferNumber: true } }))?.transferNumber,
  );
  await prisma.fundTransfer.create({
    data: {
      transferNumber: ftNo,
      requestCode: ftNo,
      requestDate: new Date("2026-12-01T00:00:00.000Z"),
      expectedDate: new Date("2026-12-02T00:00:00.000Z"),
      fromOfficeId: mbbOffice.id,
      fromOfficeName: mbbOffice.name,
      toOfficeId: sipOffice.id,
      toOfficeName: sipOffice.name,
      fromAccountId: bankAcc.id,
      fromAccountName: bankAcc.name,
      toAccountId: cashAcc.id,
      toAccountName: cashAcc.name,
      requestedAmount: 250000,
      approvedAmount: 250000,
      transferredAmount: 250000,
      receivedAmount: 250000,
      responsiblePerson: "Md. Roni Mridha",
      purpose: `${DEMO_TAG} SIP Factory Nalka weekly operational disbursement`,
      status: "COMPLETED",
    },
  });

  // H. Budget
  const bgtNo = await nextMonthlyDocNo("BGT", mbbOffice.name, "2026-12-01", async (stem) =>
    (await prisma.budget.findFirst({ where: { budgetCode: { startsWith: stem } }, orderBy: { budgetCode: "desc" }, select: { budgetCode: true } }))?.budgetCode,
  );
  await prisma.budget.create({
    data: {
      budgetCode: bgtNo,
      budgetName: "Q4 2026 Factory & Sales Operating Budget",
      budgetYear: "2026-2027",
      createDate: "2026-12-01",
      financialPeriod: "2026-11-01 to 2027-01-31",
      fromPeriod: new Date("2026-11-01T00:00:00.000Z"),
      toPeriod: new Date("2027-01-31T00:00:00.000Z"),
      remarks: `${DEMO_TAG} Operating overhead budget across offices`,
      officeId: mbbOffice.id,
      officeName: mbbOffice.name,
      budgetType: "OverHeads/Expense Budget",
      accountId: rentExpAcc.id,
      accountName: rentExpAcc.name,
      allocatedAmount: 600000,
      totalBudgetAmount: 600000,
      revisedAmount: 600000,
      utilizedAmount: 45000,
      remainingAmount: 555000,
      approvalStatus: "Approved",
      status: "Approved",
      createdBy: DEMO_ACTOR,
      items: {
        create: [
          {
            accountCode: rentExpAcc.code,
            accountName: rentExpAcc.name,
            allocatedAmount: 420000,
            utilizedAmount: 45000,
            remainingAmount: 375000,
            headCode: "801",
            headName: "Administrative & Factory Expenses",
            monthlyAmounts: { "2026-11": 140000, "2026-12": 140000, "2027-01": 140000 },
          },
          {
            accountCode: promoExpAcc.code,
            accountName: promoExpAcc.name,
            allocatedAmount: 180000,
            utilizedAmount: 0,
            remainingAmount: 180000,
            headCode: "802",
            headName: "Selling Expenses",
            monthlyAmounts: { "2026-11": 60000, "2026-12": 60000, "2027-01": 60000 },
          },
        ],
      },
    },
  });

  log(`Seeded ${createdVouchers.length} vouchers, 2 expense/advance records, 1 fund transfer, and 1 budget.`);

  return {
    vouchers: createdVouchers,
    expenseNumber: expNo,
    advanceNumber: advNo,
    fundTransferNumber: ftNo,
    budgetCode: bgtNo,
    customers: [eshaCustomer.name, rahimCustomer.name],
    suppliers: [packfireSupplier.name, flourSupplier.name],
  };
}
