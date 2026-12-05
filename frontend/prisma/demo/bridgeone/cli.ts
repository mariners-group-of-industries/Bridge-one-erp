/**
 * Customer demo ("BridgeOne Demo") database: build or rebuild it.
 *
 *   npm run demo:site -- check   → confirms DEMO_DATABASE_URL is safe to reset (exit 1 if not)
 *   npm run demo:site -- seed    → fills a freshly migrated, empty demo database
 *   npm run demo:site -- reset   → check, `prisma migrate reset --force`, then seed
 *
 * Only DEMO_DATABASE_URL is used; never load the app's .env for this. See docs/demo-site.md.
 */
import { execSync } from "node:child_process";
import { assertDemoTarget, isFreshDatabase, selectDemoDatabase } from "./guard";

function localToday(): string {
  // Bangladesh time, so a reset just after midnight dates data to the new day.
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

async function seed() {
  const { db } = await import("@/lib/prisma/client");
  if (!(await isFreshDatabase())) throw new Error("The demo database is not empty. Run `reset` instead of `seed`.");
  const { seedDemoMaster, DEMO_LOGINS } = await import("./master");
  const { seedDemoAccounts } = await import("./accounts");
  const { seedDemoPurchaseInventory } = await import("./purchase-inventory");
  const { seedDemoHr } = await import("./hr");
  const { seedDemoRtm } = await import("./rtm");
  const { seedDemoAssets } = await import("./assets");
  const { seedDemoPos } = await import("./pos");
  const { seedSalesDemo } = await import("../sales-demo");
  const { seedProductionDemo } = await import("../production-demo");
  const { postPendingDocuments } = await import("@/lib/accounting/posting.service");

  const today = localToday();
  const log = (line: string) => console.log(`  ${line}`);
  console.log(`Seeding BridgeOne Demo for ${today}…`);
  const master = await seedDemoMaster(log);
  await seedDemoAccounts(master, today, log);
  console.log("Purchase & Inventory:");
  await seedDemoPurchaseInventory(master, today, log);
  console.log("HR & Payroll:");
  await seedDemoHr(master, today, log);
  console.log("RTM:");
  await seedDemoRtm(master, today, log);
  console.log("Assets:");
  await seedDemoAssets(master, today, log);
  console.log("Sales:");
  await seedSalesDemo(today, log);
  console.log("Production:");
  await seedProductionDemo(today, log);
  console.log("POS:");
  await seedDemoPos(master, log);
  const run = await postPendingDocuments("Demo auto-posting");
  console.log(`Auto-posted: ${JSON.stringify(run.posted)}${run.missing.length ? ` — missing roles: ${run.missing.map((m) => m.key).join(", ")}` : ""}${run.failed ? ` — ${run.failed} failed` : ""}`);
  console.log(`\nDemo ready. Login: ${DEMO_LOGINS.admin.phone} / ${DEMO_LOGINS.admin.password}`);
  await db().$disconnect();
}

async function main() {
  const command = process.argv[2];
  const host = selectDemoDatabase();
  const { db } = await import("@/lib/prisma/client");
  console.log(`Demo database: ${host}`);

  if (command === "check") {
    await assertDemoTarget();
    console.log("OK: safe to reset (empty, or only the demo company).");
  } else if (command === "seed") {
    await seed();
  } else if (command === "reset") {
    await assertDemoTarget();
    await db().$disconnect();
    console.log("Dropping and re-applying all migrations…");
    execSync("npx prisma migrate reset --force", { stdio: "inherit", env: { ...process.env } });
    await seed();
  } else {
    console.log("Usage: npm run demo:site -- check | seed | reset");
    process.exitCode = 1;
  }
  await db().$disconnect();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
