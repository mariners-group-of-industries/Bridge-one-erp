/**
 * npm run demo:accounts -- seed   → inserts a full balanced Accounts demo flow
 * npm run demo:accounts -- clear  → removes only the demo records and restores balances
 */
import "dotenv/config";
import { db } from "@/lib/prisma/client";
import { clearAccountsDemo, seedAccountsDemo } from "./accounts-demo";

async function main() {
  const command = process.argv[2];
  if (command === "seed") {
    const summary = await seedAccountsDemo((line) => console.log(line));
    console.log("\nAccounts demo data ready:\n" + JSON.stringify(summary, null, 2));
  } else if (command === "clear") {
    console.log("Removed:", await clearAccountsDemo());
  } else {
    console.log("Usage: npm run demo:accounts -- seed | clear");
    process.exitCode = 1;
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db().$disconnect());
