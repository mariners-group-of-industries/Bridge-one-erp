import { describe, expect, it } from "vitest";
import {
  DEFAULT_OFFICE_SERIAL_CODE,
  formatMonthlySerial,
  journalPrefixFor,
  monthlyPeriodNumber,
  monthlySerialStem,
  nextMonthlyDocNo,
  parseSerialYearMonth,
  resolveOfficeSerialCode,
} from "@/lib/doc-serial";

describe("monthly office-coded document serials", () => {
  it("maps the 4 offices to their exact 4-digit codes and falls back to 1100", () => {
    expect(resolveOfficeSerialCode("MBB_PLC-HO")).toBe("1101");
    expect(resolveOfficeSerialCode("MBB PLC")).toBe("1101");
    expect(resolveOfficeSerialCode("SIP_Factory-Nalka")).toBe("1102");
    expect(resolveOfficeSerialCode("SIP Factory Nalka")).toBe("1102");
    expect(resolveOfficeSerialCode("BSCIC Factory-Saydabad")).toBe("1103");
    expect(resolveOfficeSerialCode("BSCIC Factory")).toBe("1103");
    expect(resolveOfficeSerialCode("HO-Sales and Marketing")).toBe("1104");
    expect(resolveOfficeSerialCode("HO Sales and Marketing")).toBe("1104");
    expect(resolveOfficeSerialCode("1103")).toBe("1103");
    expect(resolveOfficeSerialCode("")).toBe(DEFAULT_OFFICE_SERIAL_CODE);
    expect(resolveOfficeSerialCode(null)).toBe("1100");
    expect(resolveOfficeSerialCode("Other Test Office")).toBe("1100");
  });

  it("produces the exact PO serial format and resets to 00001 on the 1st of next month", async () => {
    const issued: string[] = [];
    const findLast = async (stem: string) =>
      issued
        .filter((n) => n.startsWith(stem))
        .sort()
        .at(-1);

    // December 2026 — MBB PLC (1101)
    const dec1 = await nextMonthlyDocNo("PO", "MBB_PLC-HO", "2026-12-01", findLast);
    issued.push(dec1);
    const dec2 = await nextMonthlyDocNo("PO", "MBB_PLC-HO", "2026-12-31", findLast);
    issued.push(dec2);

    expect(dec1).toBe("PO-1101261200001");
    expect(dec2).toBe("PO-1101261200002");

    // January 2027 (1st of next month) — automatically resets to 00001
    const jan1 = await nextMonthlyDocNo("PO", "MBB_PLC-HO", "2027-01-01", findLast);
    issued.push(jan1);
    const jan2 = await nextMonthlyDocNo("PO", "MBB_PLC-HO", "2027-01-15", findLast);
    issued.push(jan2);
    const jan3 = await nextMonthlyDocNo("PO", "MBB_PLC-HO", "2027-01-31", findLast);
    issued.push(jan3);

    expect(jan1).toBe("PO-1101270100001");
    expect(jan2).toBe("PO-1101270100002");
    expect(jan3).toBe("PO-1101270100003");
  });

  it("keeps independent counters per office and per transaction prefix", async () => {
    const issued: string[] = [];
    const findLast = async (stem: string) =>
      issued
        .filter((n) => n.startsWith(stem))
        .sort()
        .at(-1);

    const bscicPo = await nextMonthlyDocNo("PO", "BSCIC Factory-Saydabad", "2026-12-05", findLast);
    issued.push(bscicPo);
    const salesPr = await nextMonthlyDocNo("PR", "HO-Sales and Marketing", "2026-12-05", findLast);
    issued.push(salesPr);
    const nalkaTr = await nextMonthlyDocNo("TR-", "SIP_Factory-Nalka", "2026-12-05", findLast);
    issued.push(nalkaTr);
    const bscicPo2 = await nextMonthlyDocNo("PO", "BSCIC Factory-Saydabad", "2026-12-10", findLast);
    issued.push(bscicPo2);

    expect(bscicPo).toBe("PO-1103261200001");
    expect(salesPr).toBe("PR-1104261200001");
    expect(nalkaTr).toBe("TR-1102261200001");
    expect(bscicPo2).toBe("PO-1103261200002");
  });

  it("parses ISO dates, YYYY-MM periods, DD/MM/YYYY strings, and Prisma midnight-UTC Dates cleanly", () => {
    expect(parseSerialYearMonth("2026-12-01")).toEqual({ year: 2026, month: 12 });
    expect(parseSerialYearMonth("2027-01")).toEqual({ year: 2027, month: 1 });
    expect(parseSerialYearMonth("01/12/2026")).toEqual({ year: 2026, month: 12 });
    expect(parseSerialYearMonth(new Date("2026-12-01T00:00:00.000Z"))).toEqual({ year: 2026, month: 12 });
    expect(parseSerialYearMonth(new Date("2027-01-01T00:00:00.000Z"))).toEqual({ year: 2027, month: 1 });
    expect(monthlyPeriodNumber("2026-12-15")).toBe(202612);
    expect(monthlyPeriodNumber("2027-01-01")).toBe(202701);
    expect(monthlySerialStem("GRN", "SIP_Factory-Nalka", "2026-12-01")).toBe("GRN-11022612");
    expect(formatMonthlySerial("ARQ", "MBB_PLC-HO", "2026-12-01", 7)).toBe("ARQ-1101261200007");
  });

  it("maps accounting voucher types to expected short prefixes", () => {
    expect(journalPrefixFor("Journal Voucher", "GENERAL")).toBe("JV");
    expect(journalPrefixFor("Adjustment Journal", "ADJUSTMENT")).toBe("JV");
    expect(journalPrefixFor("Cash Payment", "PAYMENT")).toBe("CP");
    expect(journalPrefixFor("Cash Receive", "RECEIPT")).toBe("CR");
    expect(journalPrefixFor("Bank Payment", "PAYMENT")).toBe("BP");
    expect(journalPrefixFor("Bank Receive", "RECEIPT")).toBe("BR");
    expect(journalPrefixFor("Contra Voucher", "CONTRA")).toBe("CV");
  });
});
