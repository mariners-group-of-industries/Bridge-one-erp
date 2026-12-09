/**
 * npm run menu:marinozz -- check   → counts the menu items, writes nothing
 * npm run menu:marinozz -- import  → adds / re-prices the MarinoZZ menu in the Marinozz Group business unit
 * npm run menu:marinozz -- floors  → adds the ipos floor & table layout (only if the unit has none)
 */
import "dotenv/config";
import { db } from "@/lib/prisma/client";
import { importMarinozzMenu, seedMarinozzFloors } from "./marinozz-menu";

async function main() {
  const command = process.argv[2];
  if (command === "floors") {
    console.log(JSON.stringify(await seedMarinozzFloors((line) => console.log(line)), null, 2));
    return;
  }
  if (command !== "import" && command !== "check") {
    console.log("Usage: npm run menu:marinozz -- check | import | floors");
    process.exitCode = 1;
    return;
  }
  const summary = await importMarinozzMenu((line) => console.log(line), { dryRun: command === "check" });
  console.log("\n" + JSON.stringify(summary, null, 2));
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db().$disconnect());
