import { randomUUID } from "node:crypto";
import { validateAttachment } from "@/features/configuration/entity-master-data/supplier/server/supplier.service";
import { assetAccess } from "./scope";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { getStorage } from "@/lib/storage";

/** Records a file can be attached to, and how to find the record's business unit. */
type Owner = { businessUnitId: string; officeId: string | null } | null;
/** Records without their own office take the office of their asset. */
const viaAsset = async (row: { businessUnitId: string; assetId: string } | null): Promise<Owner> =>
  row ? { businessUnitId: row.businessUnitId, officeId: (await db().asset.findUnique({ where: { id: row.assetId }, select: { officeId: true } }))?.officeId ?? null } : null;
const ENTITIES = {
  ASSET: (id: string): Promise<Owner> => db().asset.findUnique({ where: { id }, select: { businessUnitId: true, officeId: true } }),
  REQUISITION: (id: string): Promise<Owner> => db().assetRequisition.findUnique({ where: { id }, select: { businessUnitId: true, officeId: true } }),
  PURCHASE_ORDER: (id: string): Promise<Owner> => db().assetPurchaseOrder.findUnique({ where: { id }, select: { businessUnitId: true, officeId: true } }),
  MAINTENANCE: async (id: string) => viaAsset(await db().assetMaintenance.findUnique({ where: { id }, select: { businessUnitId: true, assetId: true } })),
  WARRANTY: async (id: string) => viaAsset(await db().assetWarrantyInsurance.findUnique({ where: { id }, select: { businessUnitId: true, assetId: true } })),
  DISPOSAL: async (id: string) => viaAsset(await db().assetDisposal.findUnique({ where: { id }, select: { businessUnitId: true, assetId: true } })),
} as const;
export type AssetAttachmentEntity = keyof typeof ENTITIES;

export interface AssetAttachmentDto {
  id: string;
  entityType: string;
  entityId: string;
  originalName: string;
  mimeType: string;
  size: number;
  createdBy: string | null;
  createdAt: string;
}

const MAX_PER_RECORD = 20;
const sanitize = (name: string) => (name.replace(/[\u0000-\u001f\u007f"\\/]/g, "_").trim() || "attachment").slice(0, 255);
const toDto = (a: { id: string; entityType: string; entityId: string; originalName: string; mimeType: string; size: number; createdBy: string | null; createdAt: Date }): AssetAttachmentDto => ({
  ...a,
  createdAt: a.createdAt.toISOString(),
});

/** The record must exist in one of the actor's business units. */
async function requireRecord(actor: Actor, entityType: string, entityId: string) {
  if (!(entityType in ENTITIES)) throw badRequest("Unknown record type for an attachment.");
  const record = await ENTITIES[entityType as AssetAttachmentEntity](entityId);
  const access = await assetAccess(actor);
  if (!record || !access.unitIds.includes(record.businessUnitId) || !access.canUseOffice(record.officeId)) throw notFound("Record");
  return record;
}

export async function listAssetAttachments(actor: Actor, entityType: string, entityId: string): Promise<AssetAttachmentDto[]> {
  await requireRecord(actor, entityType, entityId);
  const rows = await db().assetAttachment.findMany({ where: { entityType, entityId }, orderBy: { createdAt: "desc" } });
  return rows.map(toDto);
}

export async function addAssetAttachment(
  actor: Actor,
  entityType: string,
  entityId: string,
  file: { name: string; type: string; size: number; bytes: Uint8Array },
): Promise<AssetAttachmentDto> {
  const record = await requireRecord(actor, entityType, entityId);
  const mimeType = validateAttachment(file);
  if ((await db().assetAttachment.count({ where: { entityType, entityId } })) >= MAX_PER_RECORD) {
    throw badRequest(`A record can have at most ${MAX_PER_RECORD} attachments.`);
  }
  const storageKey = `assets/${entityType.toLowerCase()}/${entityId}/${randomUUID()}`;
  await getStorage().put(storageKey, file.bytes, mimeType);
  try {
    const row = await db().assetAttachment.create({
      data: {
        businessUnitId: record.businessUnitId,
        entityType,
        entityId,
        storageKey,
        originalName: sanitize(file.name),
        mimeType,
        size: file.size,
        createdBy: actor.name ?? actor.id,
      },
    });
    return toDto(row);
  } catch (error) {
    await getStorage().delete(storageKey).catch(() => undefined);
    throw error;
  }
}

async function loadAttachment(actor: Actor, id: string) {
  const row = await db().assetAttachment.findUnique({ where: { id } });
  if (!row) throw notFound("Attachment");
  // Same rule as the record the file is on.
  await requireRecord(actor, row.entityType, row.entityId);
  return row;
}

export async function readAssetAttachment(actor: Actor, id: string) {
  const row = await loadAttachment(actor, id);
  const bytes = await getStorage().get(row.storageKey);
  if (!bytes) throw notFound("Attachment file");
  return { bytes, mimeType: row.mimeType, originalName: row.originalName };
}

export async function deleteAssetAttachment(actor: Actor, id: string): Promise<void> {
  const row = await loadAttachment(actor, id);
  await db().assetAttachment.delete({ where: { id } });
  await getStorage().delete(row.storageKey).catch(() => undefined);
}
