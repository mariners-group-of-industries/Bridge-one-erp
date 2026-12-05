import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { actorName, num, unitIds } from "./common";

export const CASH_MEMO_TARGET_TYPES = ["QTY", "AMOUNT"] as const;
export type CashMemoTargetType = (typeof CASH_MEMO_TARGET_TYPES)[number];

export interface EmployeeCashMemoRow {
  id: string;
  businessUnitId: string;
  salesPersonId: string;
  salesPersonCode: string;
  salesPersonName: string;
  layerName: string | null;
  designation: string | null;
  year: number;
  month: number;
  targetType: CashMemoTargetType;
  memoQty: number;
  updatedBy: string | null;
  updatedAt: string;
}

export interface CashMemoSheetRow {
  salesPersonId: string;
  salesPersonCode: string;
  salesPersonName: string;
  layerName: string | null;
  designation: string | null;
  memoQty: number;
  existingId: string | null;
  updatedAt: string | null;
}

const listQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: z.coerce.number().int().min(1).max(12).optional(),
  targetType: z.enum(CASH_MEMO_TARGET_TYPES).optional(),
});

const sheetQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  targetType: z.enum(CASH_MEMO_TARGET_TYPES).default("QTY"),
  salesPersonId: z.guid().optional(),
  search: z.string().trim().max(150).optional(),
});

const saveSheetSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  targetType: z.enum(CASH_MEMO_TARGET_TYPES).default("QTY"),
  rows: z
    .array(
      z.object({
        salesPersonId: z.guid({ error: "Invalid employee." }),
        memoQty: z.coerce.number({ error: "Memo Qty must be a number." }).finite().min(0, "Memo Qty cannot be negative.").max(999_999_999),
      }),
    )
    .min(1, "Select or update at least one employee row.")
    .max(2000),
});

const updateRowSchema = z.object({
  memoQty: z.coerce.number({ error: "Memo Qty must be a number." }).finite().min(0, "Memo Qty cannot be negative.").max(999_999_999),
});

/** Fallback lookup for employees whose territory assignment lives on the HR employee record. */
async function fallbackLayerNames(units: string[], codes: string[]) {
  if (!codes.length) return new Map<string, string>();
  const rows = await db().salesTerritoryEmployee.findMany({
    where: { node: { businessUnitId: { in: units } }, employee: { employeeCode: { in: codes } } },
    select: { employee: { select: { employeeCode: true } }, node: { select: { name: true } } },
  });
  return new Map(rows.map((row) => [row.employee.employeeCode, row.node.name]));
}

export async function listEmployeeCashMemos(actor: Actor, raw: unknown): Promise<EmployeeCashMemoRow[]> {
  const query = listQuerySchema.parse(raw);
  const units = await unitIds(actor);
  const rows = await db().rtmEmployeeCashMemo.findMany({
    where: {
      businessUnitId: { in: units },
      ...(query.year ? { year: query.year } : {}),
      ...(query.month ? { month: query.month } : {}),
      ...(query.targetType ? { targetType: query.targetType } : {}),
    },
    include: {
      salesPerson: {
        select: { code: true, name: true, designation: true, territoryNode: { select: { name: true } } },
      },
    },
    orderBy: [{ year: "desc" }, { month: "desc" }, { salesPerson: { name: "asc" } }],
  });
  const missingCodes = rows.filter((row) => !row.salesPerson.territoryNode).map((row) => row.salesPerson.code);
  const fallback = await fallbackLayerNames(units, missingCodes);
  return rows.map((row) => ({
    id: row.id,
    businessUnitId: row.businessUnitId,
    salesPersonId: row.salesPersonId,
    salesPersonCode: row.salesPerson.code,
    salesPersonName: row.salesPerson.name,
    layerName: row.salesPerson.territoryNode?.name ?? fallback.get(row.salesPerson.code) ?? null,
    designation: row.salesPerson.designation,
    year: row.year,
    month: row.month,
    targetType: (row.targetType as CashMemoTargetType) ?? "QTY",
    memoQty: num(row.memoQty),
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

export async function listCashMemoSheet(actor: Actor, raw: unknown) {
  const query = sheetQuerySchema.parse(raw);
  const units = await unitIds(actor);
  const persons = await db().salesPerson.findMany({
    where: {
      businessUnitId: { in: units },
      isActive: true,
      ...(query.salesPersonId ? { id: query.salesPersonId } : {}),
    },
    select: {
      id: true,
      code: true,
      name: true,
      designation: true,
      territoryNode: { select: { name: true } },
    },
    orderBy: [{ name: "asc" }],
  });
  const missingCodes = persons.filter((p) => !p.territoryNode).map((p) => p.code);
  const fallback = await fallbackLayerNames(units, missingCodes);

  const existing = await db().rtmEmployeeCashMemo.findMany({
    where: { businessUnitId: { in: units }, year: query.year, month: query.month, targetType: query.targetType },
    select: { id: true, salesPersonId: true, memoQty: true, updatedAt: true },
  });
  const byPerson = new Map(existing.map((row) => [row.salesPersonId, row]));

  const term = query.search?.toLowerCase();
  const mapped: CashMemoSheetRow[] = persons
    .map((person) => {
      const layerName = person.territoryNode?.name ?? fallback.get(person.code) ?? null;
      const saved = byPerson.get(person.id);
      return {
        salesPersonId: person.id,
        salesPersonCode: person.code,
        salesPersonName: person.name,
        layerName,
        designation: person.designation,
        memoQty: saved ? num(saved.memoQty) : 0,
        existingId: saved?.id ?? null,
        updatedAt: saved?.updatedAt.toISOString() ?? null,
      };
    })
    .filter((row) => {
      if (!term) return true;
      return (
        row.salesPersonName.toLowerCase().includes(term) ||
        row.salesPersonCode.toLowerCase().includes(term) ||
        (row.layerName?.toLowerCase().includes(term) ?? false) ||
        (row.designation?.toLowerCase().includes(term) ?? false)
      );
    });

  return { year: query.year, month: query.month, targetType: query.targetType, rows: mapped };
}

export async function saveEmployeeCashMemos(actor: Actor, raw: unknown) {
  const input = saveSheetSchema.parse(raw);
  const units = await unitIds(actor);
  const uniqueIds = [...new Set(input.rows.map((row) => row.salesPersonId))];
  const persons = await db().salesPerson.findMany({
    where: { id: { in: uniqueIds }, businessUnitId: { in: units } },
    select: { id: true, businessUnitId: true },
  });
  if (persons.length !== uniqueIds.length) {
    throw badRequest("One or more selected employees are outside your access.");
  }
  const unitOf = new Map(persons.map((person) => [person.id, person.businessUnitId]));
  const who = actorName(actor);

  await db().$transaction(
    input.rows.map((row) => {
      const businessUnitId = unitOf.get(row.salesPersonId)!;
      return db().rtmEmployeeCashMemo.upsert({
        where: {
          businessUnitId_salesPersonId_year_month_targetType: {
            businessUnitId,
            salesPersonId: row.salesPersonId,
            year: input.year,
            month: input.month,
            targetType: input.targetType,
          },
        },
        create: {
          businessUnitId,
          salesPersonId: row.salesPersonId,
          year: input.year,
          month: input.month,
          targetType: input.targetType,
          memoQty: row.memoQty,
          createdBy: who,
          updatedBy: who,
        },
        update: {
          memoQty: row.memoQty,
          updatedBy: who,
        },
      });
    }),
  );

  return listEmployeeCashMemos(actor, { year: input.year, month: input.month, targetType: input.targetType });
}

export async function updateEmployeeCashMemo(actor: Actor, id: string, raw: unknown): Promise<EmployeeCashMemoRow> {
  const input = updateRowSchema.parse(raw);
  const units = await unitIds(actor);
  const existing = await db().rtmEmployeeCashMemo.findFirst({ where: { id, businessUnitId: { in: units } } });
  if (!existing) throw notFound("Employee Cash Memo");
  const updated = await db().rtmEmployeeCashMemo.update({
    where: { id },
    data: { memoQty: input.memoQty, updatedBy: actorName(actor) },
    include: {
      salesPerson: { select: { code: true, name: true, designation: true, territoryNode: { select: { name: true } } } },
    },
  });
  const fallback = updated.salesPerson.territoryNode ? new Map() : await fallbackLayerNames(units, [updated.salesPerson.code]);
  return {
    id: updated.id,
    businessUnitId: updated.businessUnitId,
    salesPersonId: updated.salesPersonId,
    salesPersonCode: updated.salesPerson.code,
    salesPersonName: updated.salesPerson.name,
    layerName: updated.salesPerson.territoryNode?.name ?? fallback.get(updated.salesPerson.code) ?? null,
    designation: updated.salesPerson.designation,
    year: updated.year,
    month: updated.month,
    targetType: (updated.targetType as CashMemoTargetType) ?? "QTY",
    memoQty: num(updated.memoQty),
    updatedBy: updated.updatedBy,
    updatedAt: updated.updatedAt.toISOString(),
  };
}

export async function deleteEmployeeCashMemo(actor: Actor, id: string) {
  const units = await unitIds(actor);
  const existing = await db().rtmEmployeeCashMemo.findFirst({ where: { id, businessUnitId: { in: units } } });
  if (!existing) throw notFound("Employee Cash Memo");
  await db().rtmEmployeeCashMemo.delete({ where: { id } });
}
