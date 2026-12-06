/**
 * Safety for the customer-demo reset: it wipes every table, so it must never
 * reach the live ERP database.
 *
 * 1. It only ever reads DEMO_DATABASE_URL (never DATABASE_URL from .env) and
 *    points the Prisma client at it before the first query.
 * 2. Before resetting, the target must be empty (no company yet) or hold nothing
 *    but the demo company. Any other company (e.g. the live one) → refuse.
 */
import { db } from "@/lib/prisma/client";

export const DEMO_COMPANY = "BridgeOne Demo";

export function selectDemoDatabase(): string {
  const url = process.env.DEMO_DATABASE_URL;
  if (!url) throw new Error("DEMO_DATABASE_URL is not set. It must point at the demo database, never the live one.");
  if (process.env.DATABASE_URL && process.env.DATABASE_URL === url && process.env.DEMO_ALLOW_SAME_URL !== "1") {
    // Running with the app's .env loaded and the same URL is a sign of a mix-up.
    throw new Error("DEMO_DATABASE_URL equals DATABASE_URL. Run without --env-file=.env (see docs/demo-site.md).");
  }
  process.env.DATABASE_URL = url;
  process.env.DIRECT_URL = url;
  const host = (() => { try { return new URL(url).host; } catch { return "(unparsable url)"; } })();
  return host;
}

/** Throws unless the database is empty or contains only the demo company. */
export async function assertDemoTarget(): Promise<void> {
  const companies = await db().company.findMany({ select: { name: true } });
  const others = companies.filter((c) => c.name !== DEMO_COMPANY);
  if (others.length > 0) {
    throw new Error(
      `Refusing to reset: this database has other companies (${others.map((c) => c.name).join(", ")}). ` +
        "The demo reset only runs on an empty database or one holding just the demo company.",
    );
  }
}

/** True when the schema exists but no company has been created yet (fresh after `prisma migrate reset`). */
export async function isFreshDatabase(): Promise<boolean> {
  return (await db().company.count()) === 0;
}
