import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { resolveSetupUnit } from "./pos-setup.service";

/**
 * Secure counters: an activation key (made in Counter Setup) activates a PC for a SECURE
 * counter; the PC keeps a device token and sends it with every sale. LEGACY counters
 * accept any signed-in cashier, as before.
 */

export const DEVICE_HEADER = "x-pos-device";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const actorName = (actor: Actor) => (actor.name ?? actor.id).slice(0, 150);
// Crockford base32 (no I, L, O, U): easy to read out and type.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
function randomCode(length: number): string {
  const bytes = randomBytes(length);
  return Array.from(bytes, (b) => ALPHABET[b % 32]).join("");
}
const normaliseKey = (key: string) => key.trim().toUpperCase().replace(/\s+/g, "");

export type ActivationKeyStatus = "Active" | "Expired" | "Used up" | "Revoked";

export interface ActivationKeyRow {
  id: string;
  keyHint: string;
  createdAt: string;
  createdBy: string;
  expiresAt: string;
  maxActivations: number;
  usedCount: number;
  status: ActivationKeyStatus;
}

function keyStatus(k: { expiresAt: Date; maxActivations: number; usedCount: number; revokedAt: Date | null }, now = new Date()): ActivationKeyStatus {
  if (k.revokedAt) return "Revoked";
  if (k.expiresAt <= now) return "Expired";
  if (k.usedCount >= k.maxActivations) return "Used up";
  return "Active";
}

export async function listActivationKeys(actor: Actor, businessUnitId?: string | null): Promise<ActivationKeyRow[]> {
  const unitId = await resolveSetupUnit(actor, businessUnitId);
  const rows = await db().posActivationKey.findMany({ where: { businessUnitId: unitId }, orderBy: { createdAt: "desc" }, take: 500 });
  return rows.map((k) => ({
    id: k.id,
    keyHint: k.keyHint,
    createdAt: k.createdAt.toISOString(),
    createdBy: k.createdBy,
    expiresAt: k.expiresAt.toISOString(),
    maxActivations: k.maxActivations,
    usedCount: k.usedCount,
    status: keyStatus(k),
  }));
}

const keySchema = z.object({
  expiresAt: z.iso.datetime({ offset: true, message: "Enter when the key expires." }),
  maxActivations: z.number().int().min(1, "A key activates at least 1 PC.").max(1000),
});

/** Makes a key. The key itself is returned only here; the database keeps its hash. */
export async function createActivationKey(actor: Actor, businessUnitId: string | null, raw: unknown): Promise<ActivationKeyRow & { key: string }> {
  const input = keySchema.parse(raw);
  const expiresAt = new Date(input.expiresAt);
  if (expiresAt <= new Date()) throw badRequest("The expiry must be in the future.");
  const unitId = await resolveSetupUnit(actor, businessUnitId);
  const code = randomCode(20);
  const key = `POS-${code.match(/.{1,5}/g)!.join("-")}`;
  const created = await db().posActivationKey.create({
    data: {
      businessUnitId: unitId,
      keyHash: sha256(normaliseKey(key)),
      keyHint: code.slice(-4),
      expiresAt,
      maxActivations: input.maxActivations,
      createdBy: actorName(actor),
    },
  });
  return {
    id: created.id,
    key,
    keyHint: created.keyHint,
    createdAt: created.createdAt.toISOString(),
    createdBy: created.createdBy,
    expiresAt: created.expiresAt.toISOString(),
    maxActivations: created.maxActivations,
    usedCount: 0,
    status: "Active",
  };
}

export async function revokeActivationKey(actor: Actor, id: string): Promise<void> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const found = await db().posActivationKey.updateMany({ where: { id, businessUnitId: { in: unitIds }, revokedAt: null }, data: { revokedAt: new Date() } });
  if (found.count === 0) throw notFound("Activation key");
}

const activateSchema = z.object({
  key: z.string().trim().min(10, "Enter the activation key.").max(60),
  counterId: z.guid("Select the counter."),
  name: z.string().trim().min(1, "Name this PC.").max(100),
});

/** Activates this PC for a SECURE counter; returns the device token the browser keeps. */
export async function activateDevice(actor: Actor, raw: unknown): Promise<{ deviceId: string; deviceToken: string }> {
  const input = activateSchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const counter = await db().posCounter.findFirst({ where: { id: input.counterId, businessUnitId: { in: unitIds } } });
  if (!counter) throw notFound("Counter");
  if (counter.mode !== "SECURE") throw badRequest(`${counter.name} is a Legacy counter; it needs no activation.`);

  const token = randomBytes(32).toString("base64url");
  const device = await db().$transaction(async (tx) => {
    const key = await tx.posActivationKey.findUnique({ where: { keyHash: sha256(normaliseKey(input.key)) } });
    if (!key || key.businessUnitId !== counter.businessUnitId) throw badRequest("The activation key is wrong.");
    // Count the activation only if the key still has room (concurrent activations cannot overshoot).
    const taken = await tx.posActivationKey.updateMany({
      where: { id: key.id, revokedAt: null, expiresAt: { gt: new Date() }, usedCount: { lt: key.maxActivations } },
      data: { usedCount: { increment: 1 } },
    });
    if (taken.count === 0) throw badRequest(`The activation key is ${keyStatus(key).toLowerCase()}.`);
    return tx.posDevice.create({
      data: { counterId: counter.id, activationKeyId: key.id, tokenHash: sha256(token), name: input.name, activatedBy: actorName(actor) },
    });
  });
  return { deviceId: device.id, deviceToken: token };
}

/** On a SECURE counter, the sale must come from one of its activated PCs. */
export async function assertCounterDevice(counter: { id: string; name: string; mode: string }, token: string | null): Promise<void> {
  if (counter.mode !== "SECURE") return;
  if (!token) throw badRequest(`${counter.name} is a Secure counter: activate this PC with an activation key first.`);
  const device = await db().posDevice.findUnique({ where: { tokenHash: sha256(token) }, select: { id: true, counterId: true, revokedAt: true } });
  if (!device || device.counterId !== counter.id || device.revokedAt) {
    throw badRequest(`This PC is not activated for ${counter.name}. Activate it with an activation key.`);
  }
  await db().posDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
}

/** Activated (not revoked) PCs per counter. */
export async function deviceCounts(counterIds: string[]): Promise<Map<string, number>> {
  if (counterIds.length === 0) return new Map();
  const rows = await db().posDevice.groupBy({ by: ["counterId"], where: { counterId: { in: counterIds }, revokedAt: null }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.counterId, r._count._all]));
}
