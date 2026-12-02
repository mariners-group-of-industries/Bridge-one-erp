import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;

export const SERIAL_PADDING = 5;
export const DEFAULT_OFFICE_SERIAL_CODE = "1100";

export const OFFICE_SERIAL_CODES = {
  MBB_PLC: "1101",
  SIP_FACTORY_NALKA: "1102",
  BSCIC_FACTORY: "1103",
  HO_SALES_MARKETING: "1104",
} as const;

/**
 * Maps an office name to its 4-digit serial prefix code:
 * - MBB PLC (`MBB_PLC-HO`)             -> 1101
 * - SIP Factory Nalka                  -> 1102
 * - BSCIC Factory (`BSCIC Factory-*`)  -> 1103
 * - HO Sales and Marketing             -> 1104
 * - Fallback (company-level / unmapped)-> 1100
 */
export function resolveOfficeSerialCode(officeName?: string | null): string {
  const raw = (officeName ?? "").trim();
  if (!raw) return DEFAULT_OFFICE_SERIAL_CODE;
  if (/^\d{4}$/.test(raw)) return raw;

  const normalized = raw.toLowerCase();
  if (normalized.includes("bscic") || normalized.includes("saydabad")) {
    return OFFICE_SERIAL_CODES.BSCIC_FACTORY;
  }
  if (
    (normalized.includes("sales") && normalized.includes("marketing")) ||
    normalized.includes("ho-sales") ||
    normalized.includes("ho sales")
  ) {
    return OFFICE_SERIAL_CODES.HO_SALES_MARKETING;
  }
  if (normalized.includes("mbb")) {
    return OFFICE_SERIAL_CODES.MBB_PLC;
  }
  if (normalized.includes("sip") || normalized.includes("nalka")) {
    return OFFICE_SERIAL_CODES.SIP_FACTORY_NALKA;
  }
  return DEFAULT_OFFICE_SERIAL_CODE;
}

/**
 * Extracts `{ year, month }` (1-12) for monthly serial numbering.
 * - Date-only strings (`YYYY-MM-DD`, `YYYY-MM`, `DD/MM/YYYY`) are parsed directly
 *   without timezone shifting.
 * - `Date` instances use `Asia/Dhaka` (UTC+6) so both Prisma `@db.Date` midnight-UTC
 *   values and `new Date()` business timestamps reset cleanly on the 1st of each month.
 */
export function parseSerialYearMonth(date?: Date | string | null): { year: number; month: number } {
  if (typeof date === "string") {
    const trimmed = date.trim();
    const iso = /^(\d{4})-(\d{1,2})/.exec(trimmed);
    if (iso) {
      const year = Number(iso[1]);
      const month = Number(iso[2]);
      if (year >= 1900 && month >= 1 && month <= 12) return { year, month };
    }
    const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
    if (dmy) {
      const year = Number(dmy[3]);
      const month = Number(dmy[2]);
      if (year >= 1900 && month >= 1 && month <= 12) return { year, month };
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return parseSerialYearMonth(parsed);
    }
  }

  const target = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(target);
  const year = Number(parts.find((p) => p.type === "year")?.value ?? target.getUTCFullYear());
  const month = Number(parts.find((p) => p.type === "month")?.value ?? target.getUTCMonth() + 1);
  return { year, month };
}

/** Numeric `YYYYMM` key (e.g. `202612`, `202701`) used to reset sequences every month. */
export function monthlyPeriodNumber(date?: Date | string | null): number {
  const { year, month } = parseSerialYearMonth(date);
  return year * 100 + month;
}

/**
 * Builds the monthly serial stem `<PREFIX>-<OFFICE_CODE><YY><MM>`, e.g. `PO-11012612`.
 */
export function monthlySerialStem(
  prefix: string,
  officeName?: string | null,
  date?: Date | string | null,
): string {
  const cleanPrefix = prefix.trim().replace(/-+$/, "").toUpperCase();
  const officeCode = resolveOfficeSerialCode(officeName);
  const { year, month } = parseSerialYearMonth(date);
  const yy = String(year).slice(-2);
  const mm = String(month).padStart(2, "0");
  return `${cleanPrefix}-${officeCode}${yy}${mm}`;
}

/**
 * Formats a full monthly document serial: `<PREFIX>-<OFFICE_CODE><YY><MM><00001>`.
 * Example: `PO-1101261200001`, resetting on the 1st of next month to `PO-1101270100001`.
 */
export function formatMonthlySerial(
  prefix: string,
  officeName: string | null | undefined,
  date: Date | string | null | undefined,
  sequence: number,
  pad = SERIAL_PADDING,
): string {
  const stem = monthlySerialStem(prefix, officeName, date);
  return `${stem}${String(sequence).padStart(pad, "0")}`;
}

/** Resolves an office's display name from its ID using a Prisma client or transaction. */
export async function resolveOfficeNameById(
  client: { office: { findUnique: (args: { where: { id: string }; select: { name: true } }) => Promise<{ name: string } | null> } },
  officeId?: string | null,
): Promise<string | null> {
  if (!officeId) return null;
  const office = await client.office.findUnique({ where: { id: officeId }, select: { name: true } });
  return office?.name ?? null;
}

/**
 * Atomically issues the next monthly office-coded serial via `DocumentSequence`.
 * Sequences reset automatically to `00001` on the 1st of every month per `(docType, officeCode)`.
 */
export async function issueMonthlySequenceNumber(
  tx: Tx,
  params: {
    businessUnitId: string;
    docType: string;
    prefix: string;
    officeName?: string | null;
    date?: Date | string | null;
    pad?: number;
    taken?: (candidate: string) => Promise<boolean>;
  },
): Promise<string> {
  const officeCode = resolveOfficeSerialCode(params.officeName);
  const period = monthlyPeriodNumber(params.date);
  const stem = monthlySerialStem(params.prefix, officeCode, params.date);
  const seqDocType = `${params.docType}_${officeCode}`;
  const pad = params.pad ?? SERIAL_PADDING;

  while (true) {
    const seq = await tx.documentSequence.upsert({
      where: {
        businessUnitId_docType_year: {
          businessUnitId: params.businessUnitId,
          docType: seqDocType,
          year: period,
        },
      },
      create: {
        businessUnitId: params.businessUnitId,
        docType: seqDocType,
        year: period,
        lastNumber: 1,
      },
      update: { lastNumber: { increment: 1 } },
      select: { lastNumber: true },
    });

    const candidate = `${stem}${String(seq.lastNumber).padStart(pad, "0")}`;
    if (!params.taken || !(await params.taken(candidate))) {
      return candidate;
    }
  }
}

/**
 * Returns `{ stem, nextSeq }` based on the highest existing serial with that monthly stem.
 * Automatically starts at `1` (`00001`) on the 1st of every month.
 */
export async function nextMonthlyDocStart(
  prefix: string,
  officeName: string | null | undefined,
  date: Date | string | null | undefined,
  findLast: (stem: string) => Promise<string | null | undefined>,
): Promise<{ stem: string; nextSeq: number }> {
  const stem = monthlySerialStem(prefix, officeName, date);
  const last = await findLast(stem);
  const suffix = last && last.startsWith(stem) ? last.slice(stem.length) : "";
  const parsed = /^\d+$/.test(suffix) ? Number(suffix) : 0;
  return { stem, nextSeq: parsed + 1 };
}

/**
 * Computes the next monthly office-coded serial from `findLast(stem)`:
 * `<PREFIX>-<OFFICE_CODE><YY><MM><00001>`.
 */
export async function nextMonthlyDocNo(
  prefix: string,
  officeName: string | null | undefined,
  date: Date | string | null | undefined,
  findLast: (stem: string) => Promise<string | null | undefined>,
  pad = SERIAL_PADDING,
): Promise<string> {
  const { stem, nextSeq } = await nextMonthlyDocStart(prefix, officeName, date, findLast);
  return `${stem}${String(nextSeq).padStart(pad, "0")}`;
}

/**
 * Maps an Accounting Journal transaction/voucher type to its short serial prefix.
 */
export function journalPrefixFor(transType?: string | null, journalType?: string | null): string {
  const tt = (transType ?? "").trim().toLowerCase();
  const jt = (journalType ?? "").trim().toUpperCase();

  if (tt.includes("bank payment")) return "BP";
  if (tt.includes("bank receive") || tt.includes("bank receipt")) return "BR";
  if (tt.includes("cash payment") || tt.includes("due payment")) return "CP";
  if (tt.includes("cash receive") || tt.includes("cash receipt")) return "CR";
  if (tt.includes("contra") || jt === "CONTRA") return "CV";
  if (jt === "PAYMENT") return "CP";
  if (jt === "RECEIPT") return "CR";
  return "JV";
}
