import type { Prisma } from "@/generated/prisma/client";
import { issueMonthlySequenceNumber, resolveOfficeSerialCode } from "@/lib/doc-serial";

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
 * Next transaction number `<PREFIX>-<OFFICE_CODE><YY><MM><00001>`, e.g. "SD-" at office
 * 1104 in Dec 2026 → "SD-1104261200001". One counter per document type, office and month
 * (back to 00001 on the 1st). The office code is the office's own code; an office
 * without one (or no office) falls back as in `resolveOfficeSerialCode` (1100 = company
 * level). Runs in the caller's transaction.
 */
export async function officeDocumentNumber(
  tx: Tx,
  params: { businessUnitId: string; officeId: string | null | undefined; docType: string; prefix: string; date: string },
): Promise<string> {
  const office = params.officeId ? await tx.office.findUnique({ where: { id: params.officeId }, select: { code: true, name: true } }) : null;
  return issueMonthlySequenceNumber(tx, {
    businessUnitId: params.businessUnitId,
    docType: params.docType,
    prefix: params.prefix,
    officeName: resolveOfficeSerialCode(office?.code?.trim() || office?.name),
    date: params.date,
  });
}

/** The office a warehouse belongs to (POS counters number their documents by it). */
export async function warehouseOfficeId(tx: Tx, warehouseId: string): Promise<string | null> {
  return (await tx.warehouse.findUnique({ where: { id: warehouseId }, select: { officeId: true } }))?.officeId ?? null;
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
