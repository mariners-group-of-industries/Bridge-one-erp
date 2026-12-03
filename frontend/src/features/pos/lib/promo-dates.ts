/**
 * Promotion dates on the setup screens are typed as text in a few shapes:
 * "2026-11-01 01:00 PM", "01/11/2026 01:54 PM" (day first) or "11/01/2026" (month first).
 * These helpers turn them into comparable wall-clock strings "YYYY-MM-DD HH:MM" (Bangladesh time).
 */

export type DateOrder = "DMY" | "MDY";

const pad = (n: number) => String(n).padStart(2, "0");

function clock(hRaw: string | undefined, mRaw: string | undefined, ampm: string | undefined, end: boolean): string | null {
  if (hRaw === undefined) return end ? "23:59" : "00:00";
  let h = Number(hRaw);
  const m = Number(mRaw ?? 0);
  if (ampm) {
    const pm = ampm.toUpperCase() === "PM";
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (pm ? 12 : 0);
  }
  if (h > 23 || m > 59) return null;
  return `${pad(h)}:${pad(m)}`;
}

function valid(y: number, mo: number, d: number): boolean {
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

/**
 * "YYYY-MM-DD HH:MM", or null when the text is not a date. `end` fills a missing time with 23:59.
 * `order` settles a date like 03/04/2026 where both parts could be the month.
 */
export function toWallClock(text: unknown, order: DateOrder, end = false): string | null {
  if (typeof text !== "string") return null;
  const t = text.trim();
  const time = String.raw`(?:[ T]+(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?)?`;
  let m = new RegExp(String.raw`^(\d{4})-(\d{1,2})-(\d{1,2})${time}`, "i").exec(t);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const c = clock(m[4], m[5], m[6], end);
    return valid(y, mo, d) && c ? `${y}-${pad(mo)}-${pad(d)} ${c}` : null;
  }
  m = new RegExp(String.raw`^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})${time}`, "i").exec(t);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = Number(m[3]);
    const dayFirst = a > 12 ? true : b > 12 ? false : order === "DMY";
    const [d, mo] = dayFirst ? [a, b] : [b, a];
    const c = clock(m[4], m[5], m[6], end);
    return valid(y, mo, d) && c ? `${y}-${pad(mo)}-${pad(d)} ${c}` : null;
  }
  return null;
}

/** The current wall-clock time in Bangladesh ("YYYY-MM-DD HH:MM"). */
export function nowWallClock(now: Date = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Dhaka",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/**
 * Whether `now` falls inside [from, to]. A bound that is empty or unreadable is open;
 * an unreadable bound that was filled in makes the window closed (never apply a promotion by accident).
 */
export function inWindow(now: string, from: unknown, to: unknown, order: DateOrder): boolean {
  const blank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && (v.trim() === "" || v.trim() === "-"));
  const f = blank(from) ? "" : toWallClock(from, order, false);
  const e = blank(to) ? "9999-12-31 23:59" : toWallClock(to, order, true);
  if (f === null || e === null) return false;
  return now >= f && now <= e;
}
