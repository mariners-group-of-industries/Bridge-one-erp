/** Formatting shared by the printed sales documents (server PDFs and browser print pages). */

export const TIME_ZONE = "Asia/Dhaka";

export const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** "2026-11-29" -> "29-11-2026". */
export const dmy = (value: string | null | undefined) => (value ? value.split("-").reverse().join("-") : "");
export const round2 = (value: number) => Math.round(value * 100) / 100;

/** Whole packs and loose units, e.g. 300 PCS at 24 a carton -> "12-12". */
export function packs(qty: number, factor: number | null | undefined): string {
  if (!factor) return "";
  const whole = Math.floor(round2(qty / factor) + 1e-9);
  return `${whole}-${Math.round((qty - whole * factor) * 1000) / 1000}`;
}

/** "17:04" -> "05:04 PM". */
export function twelveHour(time: string | null | undefined) {
  if (!time) return "";
  const [h, m] = time.split(":").map(Number);
  return `${String(((h + 11) % 12) + 1).padStart(2, "0")}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

const BANGLA_DIGITS = "০১২৩৪৫৬৭৮৯";
/** Western digits as Bangla digits ("29" -> "২৯"). */
export const banglaDigits = (value: string | number) => String(value).replace(/\d/g, (digit) => BANGLA_DIGITS[Number(digit)]);
