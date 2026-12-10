import type { Prisma } from "@/generated/prisma/client";
import { officeDocumentNumber } from "@/features/sales/lib/sequence";

/** Next production document number, e.g. "PRO-" at office 1102 → "PRO-1102261200001" (see officeDocumentNumber). */
export const productionNumber = (tx: Prisma.TransactionClient, businessUnitId: string, officeId: string, docType: string, prefix: string, date: string) =>
  officeDocumentNumber(tx, { businessUnitId, officeId, docType, prefix, date });
