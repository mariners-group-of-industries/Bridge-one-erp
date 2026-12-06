/**
 * The business unit chosen in the top bar's switcher, kept in a cookie (no server
 * imports, so client components can use it). See business-unit-scope.ts for how
 * the server narrows data to it.
 */
export const BUSINESS_UNIT_COOKIE = "erp_bu";

/** Cookie value for an explicit "All Business Units" choice (no cookie = the default unit). */
export const ALL_BUSINESS_UNITS = "all";

/** Business unit every page opens in until the user picks another one. */
export const DEFAULT_BUSINESS_UNIT_NAME = "Mariners Group";

/** The top bar's business unit id in the browser; null for "All Business Units" or on the server. */
export function activeBusinessUnitId(): string | null {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === BUSINESS_UNIT_COOKIE) {
      const value = decodeURIComponent(rest.join("=")).trim();
      return value && value !== ALL_BUSINESS_UNITS ? value : null;
    }
  }
  return null;
}

/** The top bar's unit when it is in `units`, else the first unit. */
export function defaultUnitId<T extends { id: string }>(units: readonly T[]): string {
  const active = activeBusinessUnitId();
  return (active && units.some((u) => u.id === active) ? active : units[0]?.id) ?? "";
}
