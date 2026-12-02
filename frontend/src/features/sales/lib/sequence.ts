import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;

/**
 * Issues the next number of a sequence inside the caller's transaction. The
 * upsert runs as one INSERT … ON CONFLICT DO UPDATE, so concurrent requests
 * get distinct numbers.
 */
export async function nextNumber(tx: Tx, businessUnitId: string, docType: string, year: number): Promise<number> {
  const sequence = await tx.documentSequence.upsert({
    where: { businessUnitId_docType_year: { businessUnitId, docType, year } },
    create: { businessUnitId, docType, year, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
    select: { lastNumber: true },
  });
  return sequence.lastNumber;
}

/** "SQ" + 2026 + 7 → "SQ-2026-00007"; year 0 → "CUST-00007". */
export function formatNumber(prefix: string, year: number, value: number): string {
  const serial = String(value).padStart(5, "0");
  return year ? `${prefix}-${year}-${serial}` : `${prefix}-${serial}`;
}

export const HEAD_OFFICE_CODE = "1101";

/**
 * Next document number: prefix + company initials + 2-digit year + 7-digit serial per
 * business unit and year, e.g. "SQ-" → "SQ-MG260000001". Runs in the caller's transaction.
 */
export async function companyDocumentNumber(tx: Tx, businessUnitId: string, docType: string, prefix: string, date: string): Promise<string> {
  const year = Number(date.slice(0, 4));
  const unit = await tx.businessUnit.findUniqueOrThrow({ where: { id: businessUnitId }, select: { company: { select: { name: true } } } });
  const initials =
    unit.company.name
      .split(/\s+/)
      .map((word) => word.replace(/[^A-Za-z]/g, "").charAt(0))
      .join("")
      .slice(0, 3)
      .toUpperCase() || "BO";
  const serial = await nextNumber(tx, businessUnitId, docType, year);
  return `${prefix}${initials}${String(year).slice(-2)}${String(serial).padStart(7, "0")}`;
}

/**
 * Monthly document number formatted as `<PREFIX>-<OFFICE_CODE><YY><MM><00001>`.
 * Looks up the office's `code` (falling back to Head Office Code `"1101"` when unset)
 * and increments a per-office, per-month counter that resets to `00001` each month.
 */
export async function salesOrderNumber(
  tx: Tx,
  businessUnitId: string,
  officeId: string,
  date: string,
  prefix = "SO",
): Promise<string> {
  const office = await tx.office.findUnique({
    where: { id: officeId },
    select: { code: true },
  });
  const trimmedCode = office?.code?.trim();
  const officeCode = trimmedCode || HEAD_OFFICE_CODE;
  const year = date.slice(0, 4);
  const month = date.slice(5, 7);
  const yearMonth = Number(`${year}${month}`);
  const docType = trimmedCode ? `${prefix}:${trimmedCode}` : "SALES_ORDER";
  const serial = await nextNumber(tx, businessUnitId, docType, yearMonth);
  return `${prefix}-${officeCode}${year.slice(-2)}${month}${String(serial).padStart(5, "0")}`;
}
