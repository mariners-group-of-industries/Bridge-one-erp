/**
 * delete-customers-except.ts
 * Deletes every customer except the ones named with --keep (by exact name), together
 * with everything that references them. DRY RUN by default: prints the counts only.
 *
 * Step 1 (dry run) lists every table that points at customers — found from the
 * database's foreign keys, so nothing is missed — plus journal voucher lines whose
 * partner is a customer (no FK there).
 *
 * USAGE (from frontend/):
 *   npx tsx scripts/delete-customers-except.ts --keep="Test_Customer" [--apply]
 */
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const envPath = resolve(import.meta.dirname, "../.env");
if (existsSync(envPath)) process.loadEnvFile(envPath);

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is not set.");
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const keep = process.argv.filter((a) => a.startsWith("--keep=")).map((a) => a.slice(7));
const apply = process.argv.includes("--apply");

interface Fk {
  table: string;
  column: string;
  ref_table: string;
  delete_rule: string;
}

async function fksTo(table: string): Promise<Fk[]> {
  return db.$queryRawUnsafe<Fk[]>(
    `SELECT kcu.table_name AS table, kcu.column_name AS column, ccu.table_name AS ref_table, rc.delete_rule
       FROM information_schema.referential_constraints rc
       JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = rc.constraint_name AND kcu.table_schema = rc.constraint_schema
       JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = rc.constraint_name AND ccu.table_schema = rc.constraint_schema
      WHERE ccu.table_name = $1 AND ccu.column_name = 'id' AND kcu.table_schema = 'public'`,
    table,
  );
}

async function main() {
  if (!keep.length) throw new Error('Pass --keep="<customer name>".');
  const all = await db.$queryRawUnsafe<{ id: string; name: string; code: string }[]>(`SELECT id, name, code FROM customers`);
  const kept = all.filter((c) => keep.includes(c.name));
  if (kept.length !== keep.length) throw new Error(`Keep list not matched exactly. Found: ${JSON.stringify(kept)}`);
  const gone = all.filter((c) => !keep.includes(c.name)).map((c) => c.id);
  console.log(`Customers: ${all.length} total, keeping ${kept.map((c) => `${c.name} (${c.code})`).join(", ")}, deleting ${gone.length}`);

  const direct = await fksTo("customers");
  console.log("\nTables referencing customers:");
  for (const fk of direct) {
    const [{ n }] = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${fk.table}" WHERE "${fk.column}" = ANY($1::uuid[])`, gone);
    console.log(`  ${fk.table}.${fk.column} [${fk.delete_rule}]: ${n}`);
  }
  const [{ n: jvl }] = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM journal_voucher_lines WHERE "partnerId" = ANY($1::uuid[])`, gone);
  const [{ n: jv }] = await db.$queryRawUnsafe<{ n: bigint }[]>(
    `SELECT count(DISTINCT "voucherId") AS n FROM journal_voucher_lines WHERE "partnerId" = ANY($1::uuid[])`,
    gone,
  );
  console.log(`  journal_voucher_lines.partnerId [no FK]: ${jvl} lines in ${jv} vouchers`);

  const vouchers = await db.journalVoucher.findMany({
    where: { lines: { some: { partnerId: { in: gone } } } },
    include: { lines: true },
  });
  const goneSet = new Set(gone);
  const mixed = vouchers.filter((v) => v.lines.some((l) => l.partnerId && !goneSet.has(l.partnerId)));
  if (mixed.length) throw new Error(`Vouchers that also carry other partners, not deleting: ${mixed.map((v) => v.voucherNumber).join(", ")}`);
  const bySource = new Map<string, number>();
  for (const v of vouchers) bySource.set(`${v.sourceType ?? "-"} / ${v.status}`, (bySource.get(`${v.sourceType ?? "-"} / ${v.status}`) ?? 0) + 1);
  console.log("\nVouchers by source / status:", Object.fromEntries(bySource));

  const voucherIds = vouchers.map((v) => v.id);
  console.log("\nTables referencing journal_vouchers:");
  for (const fk of await fksTo("journal_vouchers")) {
    const [{ n }] = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${fk.table}" WHERE "${fk.column}" = ANY($1::uuid[])`, voucherIds);
    console.log(`  ${fk.table}.${fk.column} [${fk.delete_rule}]: ${n}`);
  }

  // Effect of the vouchers on Account.currentBalance, to take off (as reset-customer-opening.ts does).
  const accounts = new Map((await db.account.findMany({ select: { id: true, code: true, normalBalance: true } })).map((a) => [a.id, a]));
  const change = new Map<string, number>();
  for (const v of vouchers) {
    if (v.status !== "POSTED") continue;
    for (const l of v.lines) {
      const a = l.accountId ? accounts.get(l.accountId) : undefined;
      if (!a) continue;
      const d = Number(l.debit), c = Number(l.credit);
      change.set(a.id, Math.round(((change.get(a.id) ?? 0) - (a.normalBalance === "DEBIT" ? d - c : c - d)) * 100) / 100);
    }
  }
  console.log("\nAccount.currentBalance changes:");
  for (const [id, n] of change) console.log(`  ${accounts.get(id)!.code}: ${n}`);

  if (!apply) {
    console.log("\nDRY RUN — nothing changed. Pass --apply to delete.");
    return;
  }

  const backupFile = resolve(import.meta.dirname, `../../customers-deleted-backup-${Date.now()}.json`);
  const customers = await db.customer.findMany({ where: { id: { in: gone } }, include: { addresses: true, attachments: true, priceSetups: { include: { lines: true } } } });
  writeFileSync(backupFile, JSON.stringify({ customers, vouchers }, null, 2));
  console.log(`\nBackup written: ${backupFile}`);

  await db.$transaction(
    async (tx) => {
      await tx.journalVoucher.deleteMany({ where: { id: { in: voucherIds } } });
      for (const [id, n] of change) if (n) await tx.account.update({ where: { id }, data: { currentBalance: { increment: n } } });
      const r = await tx.customer.deleteMany({ where: { id: { in: gone } } }); // addresses, attachments, price setups cascade
      console.log(`Deleted ${vouchers.length} vouchers and ${r.count} customers.`);
    },
    { timeout: 120_000 },
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
