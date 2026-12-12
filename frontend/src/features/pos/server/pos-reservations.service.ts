import type { Prisma } from "@/generated/prisma/client";
import { badRequest, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { reservationSchema, reservationStatusSchema, type PosBookingCounter, type PosReservationDto } from "../schemas/pos-orders.schema";
import { counterTables, requireCounter, tablesOfCounter } from "./pos.service";
import { dhakaDayEnd, dhakaDayStart } from "../lib/dhaka-date";

/**
 * Table bookings. A booking holds its table from an hour before until its end time: the floor
 * shows the table Reserved (if nobody sits there), and two bookings of one table cannot overlap.
 */

/** Minutes before a booking that the floor starts showing the table as Reserved. */
export const RESERVE_LEAD_MIN = 60;
const ACTIVE = ["BOOKED", "SEATED"];
const actorName = (actor: Actor) => (actor.name ?? actor.id).slice(0, 150);

type Row = Prisma.PosReservationGetPayload<object>;

function dto(r: Row): PosReservationDto {
  return {
    id: r.id,
    counterId: r.counterId,
    tableId: r.tableId,
    tableName: r.tableName,
    guestName: r.guestName,
    mobile: r.mobile,
    guests: r.guests,
    reservedFor: r.reservedFor.toISOString(),
    durationMin: r.durationMin,
    status: r.status as PosReservationDto["status"],
    note: r.note,
    createdBy: r.createdBy,
  };
}

const endOf = (r: { reservedFor: Date; durationMin: number }) => new Date(r.reservedFor.getTime() + r.durationMin * 60000);

/** Bookings of the counter's unit that have not ended yet (and those from the last 3 hours), soonest first. */
export async function listReservations(actor: Actor, counterId: string): Promise<PosReservationDto[]> {
  const counter = await requireCounter(actor, counterId);
  const rows = await db().posReservation.findMany({
    where: {
      businessUnitId: counter.businessUnitId,
      reservedFor: { gte: new Date(Date.now() - 3 * 3600_000) },
      OR: [{ counterId: null }, { counterId }],
    },
    orderBy: { reservedFor: "asc" },
    take: 300,
  });
  return rows.map(dto);
}

const BOOKING_STATUSES = ["BOOKED", "SEATED", "CANCELLED", "NO_SHOW"] as const;

/**
 * The ERP Bookings page: bookings of the user's units between two Dhaka dates (by booking time),
 * with the active counters and their tables for the New Booking form.
 */
export async function listBookings(
  actor: Actor,
  filters: { from: string; to: string; status?: string; counterId?: string },
): Promise<{ bookings: PosReservationDto[]; counters: PosBookingCounter[] }> {
  const unitIds = await scopedBusinessUnitIds(actor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(filters.from) || !/^\d{4}-\d{2}-\d{2}$/.test(filters.to) || filters.from > filters.to) {
    throw badRequest("Choose a valid date range.");
  }
  const status = (filters.status ?? "").toUpperCase();
  if (status && !(BOOKING_STATUSES as readonly string[]).includes(status)) throw badRequest("Unknown booking status.");
  const [rows, counters] = await Promise.all([
    db().posReservation.findMany({
      where: {
        businessUnitId: { in: unitIds },
        reservedFor: { gte: dhakaDayStart(filters.from), lt: dhakaDayEnd(filters.to) },
        ...(status ? { status } : {}),
        ...(filters.counterId ? { counterId: filters.counterId } : {}),
      },
      orderBy: { reservedFor: "asc" },
      take: 2000,
    }),
    db().posCounter.findMany({
      where: { businessUnitId: { in: unitIds }, isActive: true },
      select: { id: true, code: true, name: true, businessUnitId: true, floorName: true },
      orderBy: { code: "asc" },
    }),
  ]);
  return {
    bookings: rows.map(dto),
    counters: await Promise.all(
      counters.map(async (c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        tables: (await tablesOfCounter(c)).map((t) => ({ id: t.id, tableName: t.tableName, floorName: t.floorName, capacity: t.capacity })),
      })),
    ),
  };
}

export async function createReservation(actor: Actor, raw: unknown): Promise<PosReservationDto> {
  const input = reservationSchema.parse(raw);
  const counter = await requireCounter(actor, input.counterId);
  const at = new Date(input.reservedFor);
  if (at.getTime() < Date.now() - 15 * 60000) throw badRequest("The booking time has already passed.");
  let table: { id: string; tableName: string } | undefined;
  if (input.tableId) {
    table = (await counterTables(actor, counter.id)).find((t) => t.id === input.tableId);
    if (!table) throw badRequest("That table is not on this counter's floor.");
  }
  const created = await db().$transaction(async (tx) => {
    if (table) {
      // Overlap check per table, under a lock so two tills cannot book the same slot.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pos-reservation:${counter.businessUnitId}:${table.id}`}))`;
      const end = new Date(at.getTime() + input.durationMin * 60000);
      const others = await tx.posReservation.findMany({
        where: { businessUnitId: counter.businessUnitId, tableId: table.id, status: { in: ACTIVE }, reservedFor: { lt: end } },
        select: { reservedFor: true, durationMin: true, guestName: true },
      });
      const clash = others.find((o) => endOf(o) > at);
      if (clash) {
        const time = clash.reservedFor.toLocaleTimeString("en-US", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit" });
        throw badRequest(`${table.tableName} is already booked for ${clash.guestName} at ${time}.`);
      }
    }
    return tx.posReservation.create({
      data: {
        businessUnitId: counter.businessUnitId,
        counterId: counter.id,
        tableId: table?.id ?? null,
        tableName: table?.tableName ?? null,
        guestName: input.guestName,
        mobile: input.mobile || null,
        guests: input.guests,
        reservedFor: at,
        durationMin: input.durationMin,
        note: input.note || null,
        createdBy: actorName(actor),
      },
    });
  });
  return dto(created);
}

/** Seat the party, cancel, or mark a no-show. */
export async function setReservationStatus(actor: Actor, id: string, raw: unknown): Promise<PosReservationDto> {
  const { status } = reservationStatusSchema.parse(raw);
  const unitIds = await scopedBusinessUnitIds(actor);
  const row = await db().posReservation.findFirst({ where: { id, businessUnitId: { in: unitIds } } });
  if (!row) throw notFound("Reservation");
  return dto(await db().posReservation.update({ where: { id }, data: { status } }));
}

/** The booking that holds each table now (from RESERVE_LEAD_MIN before until its end). */
export async function activeBookingsByTable(businessUnitId: string, now = new Date()): Promise<Map<string, Row>> {
  const rows = await db().posReservation.findMany({
    where: {
      businessUnitId,
      status: "BOOKED",
      tableId: { not: null },
      reservedFor: { lte: new Date(now.getTime() + RESERVE_LEAD_MIN * 60000), gte: new Date(now.getTime() - 12 * 3600_000) },
    },
    orderBy: { reservedFor: "asc" },
  });
  const byTable = new Map<string, Row>();
  for (const r of rows) if (endOf(r) > now && !byTable.has(r.tableId!)) byTable.set(r.tableId!, r);
  return byTable;
}
