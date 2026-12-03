import { describe, expect, it } from "vitest";
import { breakPairs, clockMinutes } from "@/features/hrm/reports/server/payroll-report.service";
import { PAYROLL_REPORT_IDS, PAYROLL_REPORT_TYPES } from "@/features/hrm/reports/types";

describe("payroll report", () => {
  it("lists the 33 iPOS report types once each", () => {
    expect(PAYROLL_REPORT_TYPES).toHaveLength(33);
    expect(new Set(PAYROLL_REPORT_IDS).size).toBe(33);
  });

  it("reads 12-hour clock times, including narrow no-break spaces", () => {
    expect(clockMinutes("09:12 AM")).toBe(9 * 60 + 12);
    expect(clockMinutes("12:05 AM")).toBe(5);
    expect(clockMinutes("12:30 PM")).toBe(12 * 60 + 30);
    expect(clockMinutes("06:45 PM")).toBe(18 * 60 + 45);
    expect(clockMinutes(null)).toBeNull();
    expect(clockMinutes("bad")).toBeNull();
  });

  it("pairs the punches between in and out as breaks", () => {
    const t = (hm: string) => new Date(`2026-12-01T${hm}:00+06:00`);
    expect(breakPairs([t("09:00"), t("18:00")]).pairs).toHaveLength(0);
    const one = breakPairs([t("09:00"), t("13:00"), t("13:45"), t("18:00")]);
    expect(one.pairs).toHaveLength(1);
    expect(one.minutes).toBe(45);
    const two = breakPairs([t("09:00"), t("11:00"), t("11:15"), t("13:00"), t("13:30"), t("18:00")]);
    expect(two.minutes).toBe(45);
    // An odd punch left over (forgot to punch back in) is not counted.
    expect(breakPairs([t("09:00"), t("13:00"), t("18:00")]).minutes).toBe(0);
  });
});
