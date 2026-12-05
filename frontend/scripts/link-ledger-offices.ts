/**
 * Links the vouchers of the Managerium customer ledger import (import-distributor-ledgers.ts)
 * to this ERP's offices. DRY RUN unless --apply.
 */
import "dotenv/config";
import { db } from "../src/lib/prisma/client";
const MAP: Record<string, string> = {
  "MG Sirajganj Factory": "SIP_Factory-Nalka",
  "Dhaka Head Office": "MBB_PLC-HO",
  "MBBL-HO": "MBB_PLC-HO",
};
async function main() {
  const offices = await db().office.findMany({ select: { id: true, name: true, code: true, businessUnit: { select: { name: true } } } });
  console.log(offices.map((o) => `${o.name} (${o.code}) @ ${o.businessUnit?.name}`).join("\n"));
  const counts = await db().journalVoucher.groupBy({ by: ["officeName", "officeId"], where: { sourceType: "CUSTOMER_LEDGER_IMPORT" }, _count: true });
  console.log(counts);
  if (!process.argv.includes("--apply")) return console.log("DRY RUN");
  for (const [from, to] of Object.entries(MAP)) {
    const office = offices.find((o) => o.name === to);
    if (!office) throw new Error(`Office ${to} missing`);
    const r = await db().journalVoucher.updateMany({ where: { sourceType: "CUSTOMER_LEDGER_IMPORT", officeName: from }, data: { officeId: office.id, officeName: office.name } });
    console.log(`${from} → ${to}: ${r.count}`);
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 100));
