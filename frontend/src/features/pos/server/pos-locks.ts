import type { Prisma } from "@/generated/prisma/client";

/** Every drawer writer takes this lock before reading the open shift. */
export async function lockCounter(tx: Prisma.TransactionClient, counterId: string) {
  await tx.$queryRaw`SELECT id FROM pos_counters WHERE id = ${counterId}::uuid FOR UPDATE`;
}

/** Serializes collections and voids across counters sharing a customer ledger. */
export async function lockDueLedger(tx: Prisma.TransactionClient, businessUnitId: string) {
  await tx.$queryRaw`SELECT id FROM business_units WHERE id = ${businessUnitId}::uuid FOR UPDATE`;
}
