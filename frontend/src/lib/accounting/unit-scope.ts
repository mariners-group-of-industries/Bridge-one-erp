import { scopedOfficeIds } from "@/lib/auth/business-unit-scope";

/**
 * Business-unit isolation for Accounts tables that are not tied to an office
 * (bank accounts, cheque books, issued and received cheques): with a unit picked
 * in the top bar only that unit's rows; under All Business Units everything.
 */
export function bankUnitWhere(actor: { businessUnitScope?: string }): { businessUnitId?: string } {
  return actor.businessUnitScope ? { businessUnitId: actor.businessUnitScope } : {};
}

/** The unit a new banking record belongs to: the one picked in the top bar. */
export function bankUnitOf(actor: { businessUnitScope?: string }): string | null {
  return actor.businessUnitScope ?? null;
}

/** Accounts shared by every unit (no office) or owned by one of these offices; empty = all accounts. */
export function accountsInOffices(officeIds: readonly string[] | null): { OR?: ({ officeId: null } | { officeId: { in: string[] } })[] } {
  return officeIds ? { OR: [{ officeId: null }, { officeId: { in: [...officeIds] } }] } : {};
}

/**
 * Current balances from these vouchers alone (posted or approved), so a unit's
 * chart of accounts never shows another unit's money. Liability, equity and
 * income accounts grow with credits; the rest with debits.
 */
export function balancesFromVouchers<A extends { id: string; accountType: string; currentBalance: unknown }>(
  accounts: A[],
  vouchers: { status: string; lines: { accountId: string | null; debit: unknown; credit: unknown }[] }[],
): A[] {
  const type = new Map(accounts.map((a) => [a.id, a.accountType]));
  const balance = new Map<string, number>();
  for (const v of vouchers) {
    if (v.status !== "POSTED" && v.status !== "APPROVED") continue;
    for (const l of v.lines) {
      if (!l.accountId) continue;
      const t = type.get(l.accountId);
      const debit = Number(l.debit ?? 0);
      const credit = Number(l.credit ?? 0);
      const delta = t === "LIABILITY" || t === "EQUITY" || t === "INCOME" ? credit - debit : debit - credit;
      balance.set(l.accountId, (balance.get(l.accountId) ?? 0) + delta);
    }
  }
  return accounts.map((a) => ({ ...a, currentBalance: Number((balance.get(a.id) ?? 0).toFixed(2)) as unknown as A["currentBalance"] }));
}

/**
 * Whether an Accounts record of these offices is in the business unit picked in
 * the top bar (always true under All Business Units). Used to 404 another unit's record.
 */
export async function inPickedUnit(
  actor: { businessUnitScope?: string; officeAccess?: readonly string[] },
  ...officeIds: (string | null | undefined)[]
): Promise<boolean> {
  const allowed = await scopedOfficeIds(actor);
  if (!allowed) return true;
  return officeIds.some((id) => !!id && allowed.includes(id));
}
