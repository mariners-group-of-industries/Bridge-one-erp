import { importPKCS8, importSPKI, jwtVerify, SignJWT } from "jose";
import type { Actor } from "@/lib/auth/actor";
import { badRequest } from "@/lib/api/errors";
import { db } from "@/lib/prisma/client";
import { requireCounter } from "./pos.service";
import { displayLinkSchema, shortCode, type DisplayBoard, type DisplayLink, type DisplayOrder } from "../schemas/pos-display.schema";

/**
 * Customer display: a screen at the counter (TV or second monitor) that shows which
 * orders are being prepared and which are ready to collect. It runs without a login,
 * so it is opened with a signed link that is good for one counter and shows only
 * order numbers.
 */

const ALG = "RS256";
const ISSUER = process.env.JWT_ISSUER ?? "bridgeone-erp";
const AUDIENCE = "bridgeone-pos-display";
const LINK_DAYS = 365;

const pem = (name: "JWT_PRIVATE_KEY" | "JWT_PUBLIC_KEY") => {
  const raw = process.env[name];
  if (!raw) throw new Error(`${name} is not set`);
  return raw.replace(/\\n/g, "\n");
};

export async function createDisplayLink(actor: Actor, raw: unknown): Promise<DisplayLink> {
  const input = displayLinkSchema.parse(raw);
  const counter = await requireCounter(actor, input.counterId);
  const expiresAt = new Date(Date.now() + LINK_DAYS * 86_400_000);
  const token = await new SignJWT({ bu: counter.businessUnitId, dineIn: input.includeDineIn })
    .setProtectedHeader({ alg: ALG })
    .setSubject(counter.id)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(await importPKCS8(pem("JWT_PRIVATE_KEY"), ALG));
  return { token, path: `/display/${token}`, counterName: counter.name, expiresAt: expiresAt.toISOString() };
}

async function readToken(token: string) {
  try {
    const { payload } = await jwtVerify(token, await importSPKI(pem("JWT_PUBLIC_KEY"), ALG), { issuer: ISSUER, audience: AUDIENCE });
    if (typeof payload.sub !== "string" || typeof payload.bu !== "string") throw new Error("bad claims");
    return { counterId: payload.sub, businessUnitId: payload.bu, includeDineIn: payload.dineIn === true };
  } catch {
    throw badRequest("This display link is not valid any more. Create a new one in ERP › POS › Kitchen Display.");
  }
}

/** Orders still with the kitchen in the last 12 hours, split into preparing and ready. */
export async function displayBoard(token: string): Promise<DisplayBoard> {
  const { counterId, businessUnitId, includeDineIn } = await readToken(token);
  const counter = await db().posCounter.findFirst({ where: { id: counterId, businessUnitId }, select: { name: true, isActive: true } });
  if (!counter) throw badRequest("This counter no longer exists.");

  const orders = await db().posOrder.findMany({
    where: {
      counterId,
      businessUnitId,
      status: { in: ["OPEN", "HELD", "BILLING", "BILLED"] },
      ...(includeDineIn ? {} : { orderType: { in: ["PICKUP", "DELIVERY", "FOODPANDA", "PATHAO"] } }),
      createdAt: { gte: new Date(Date.now() - 12 * 3_600_000) },
      tickets: { some: {} },
    },
    select: { number: true, orderType: true, createdAt: true, tickets: { select: { status: true, createdAt: true, readyAt: true } } },
    orderBy: { createdAt: "asc" },
    take: 300,
  });

  const preparing: DisplayOrder[] = [];
  const ready: DisplayOrder[] = [];
  for (const o of orders) {
    const live = o.tickets.filter((t) => t.status !== "CANCELLED");
    const cooking = live.filter((t) => t.status === "QUEUED" || t.status === "PREPARING");
    const done = live.filter((t) => t.status === "READY");
    const base = { code: shortCode(o.number), number: o.number, orderType: o.orderType };
    if (cooking.length > 0) {
      const sent = cooking.reduce((min, t) => (t.createdAt < min ? t.createdAt : min), cooking[0].createdAt);
      preparing.push({ ...base, at: sent.toISOString() });
    } else if (done.length > 0) {
      const at = done.reduce<Date>((max, t) => (t.readyAt && t.readyAt > max ? t.readyAt : max), new Date(0));
      ready.push({ ...base, at: (at.getTime() ? at : o.createdAt).toISOString() });
    }
    // All served (handed over) → off the board.
  }
  ready.sort((a, b) => b.at.localeCompare(a.at));
  return { counterName: counter.name, preparing: preparing.slice(0, 40), ready: ready.slice(0, 16), serverTime: new Date().toISOString() };
}
