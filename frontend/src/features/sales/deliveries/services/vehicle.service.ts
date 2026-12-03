import type { Prisma } from "@/generated/prisma/client";
import { badRequest, conflict, notFound } from "@/lib/api/errors";
import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { requireBusinessUnit, scopedBusinessUnitIds } from "../../lib/scope";
import { driverQuerySchema, vehicleInputSchema, type DriverOption, type VehicleOption, type VehicleRow } from "../schemas/vehicle.schema";

const vehicleSelect = {
  id: true,
  businessUnitId: true,
  vehicleNumber: true,
  vehicleSize: true,
  chassisNumber: true,
  vehicleName: true,
  serviceProvider: true,
  contactNumber: true,
  isRent: true,
  isCargo: true,
  driverEmployeeId: true,
  driverName: true,
  driverContact: true,
  securityCode: true,
  driver: { select: { name: true } },
  compartments: { orderBy: { compartmentNo: "asc" } },
} satisfies Prisma.VehicleSelect;

type VehicleRecord = Prisma.VehicleGetPayload<{ select: typeof vehicleSelect }>;

function toOption(record: VehicleRecord): VehicleOption {
  return {
    id: record.id,
    businessUnitId: record.businessUnitId,
    vehicleNumber: record.vehicleNumber,
    vehicleSize: record.vehicleSize,
    chassisNumber: record.chassisNumber,
    vehicleName: record.vehicleName,
    serviceProvider: record.serviceProvider,
    contactNumber: record.contactNumber,
    isRent: record.isRent,
    isCargo: record.isCargo,
    driverEmployeeId: record.driverEmployeeId,
    driverEmployeeName: record.driver?.name ?? null,
    driverName: record.driverName,
    driverContact: record.driverContact,
    securityCode: record.securityCode,
    compartments: record.compartments.map((compartment) => ({
      compartmentNo: compartment.compartmentNo,
      compartmentType: compartment.compartmentType,
      compartmentName: compartment.compartmentName,
      capacity: compartment.capacity.toNumber(),
      uom: compartment.uom,
    })),
  };
}

/** Active vehicles of the business units in scope (or one of them). */
export async function listVehicles(actor: Actor, businessUnitId?: string): Promise<VehicleOption[]> {
  const unitIds = await scopedBusinessUnitIds(actor, businessUnitId);
  const rows = await db().vehicle.findMany({
    where: { businessUnitId: { in: unitIds }, isActive: true },
    select: vehicleSelect,
    orderBy: { vehicleNumber: "asc" },
  });
  return rows.map(toOption);
}

/** The Vehicles list (Sales Delivery): active vehicles with who added them and how often they were used. */
export async function listVehicleRows(actor: Actor, businessUnitId?: string): Promise<VehicleRow[]> {
  const unitIds = await scopedBusinessUnitIds(actor, businessUnitId);
  const rows = await db().vehicle.findMany({
    where: { businessUnitId: { in: unitIds }, isActive: true },
    select: { ...vehicleSelect, createdBy: true, createdAt: true, _count: { select: { deliveries: true } } },
    orderBy: [{ createdAt: "desc" }, { vehicleNumber: "asc" }],
  });
  // createdBy holds the user id (older rows may hold a name).
  const users = await db().user.findMany({ where: { id: { in: rows.map((r) => r.createdBy).filter((id) => /^[0-9a-f-]{36}$/i.test(id)) } }, select: { id: true, name: true } });
  const nameOf = new Map(users.map((u) => [u.id, u.name]));
  return rows.map((r) => ({ ...toOption(r), createdByName: nameOf.get(r.createdBy) ?? (/^[0-9a-f-]{36}$/i.test(r.createdBy) ? null : r.createdBy), createdAt: r.createdAt.toISOString(), deliveryCount: r._count.deliveries }));
}

/**
 * Deletes a vehicle from the lists and pickers. Deliveries made with it keep it
 * (it is only made inactive); adding the same number again brings it back.
 */
export async function deleteVehicle(actor: Actor, id: string) {
  const unitIds = await scopedBusinessUnitIds(actor);
  const vehicle = await db().vehicle.findFirst({ where: { id, businessUnitId: { in: unitIds }, isActive: true }, select: { id: true, vehicleNumber: true } });
  if (!vehicle) throw notFound("Vehicle");
  await db().vehicle.update({ where: { id }, data: { isActive: false } });
  return { vehicleNumber: vehicle.vehicleNumber };
}

/**
 * Vehicle Edit: new details and compartments. The vehicle stays in its business
 * unit; its number must not be another vehicle's. Past deliveries keep the
 * vehicle number they were saved with.
 */
export async function updateVehicle(actor: Actor, id: string, raw: unknown): Promise<VehicleOption> {
  const unitIds = await scopedBusinessUnitIds(actor);
  const current = await db().vehicle.findFirst({ where: { id, businessUnitId: { in: unitIds }, isActive: true }, select: { id: true, businessUnitId: true } });
  if (!current) throw notFound("Vehicle");
  const input = vehicleInputSchema.parse({ ...(raw as object), businessUnitId: current.businessUnitId });
  if (input.driverEmployeeId) await requireDriver(current.businessUnitId, input.driverEmployeeId);
  const clash = await db().vehicle.findFirst({
    where: { businessUnitId: current.businessUnitId, vehicleNumber: { equals: input.vehicleNumber, mode: "insensitive" }, id: { not: id } },
    select: { isActive: true },
  });
  if (clash) throw conflict(`Vehicle ${input.vehicleNumber} already exists${clash.isActive ? "" : " (deleted: add it again to bring it back)"}.`);
  const { compartments, businessUnitId: _unit, ...vehicle } = input;
  const saved = await db().$transaction(async (tx) => {
    await tx.vehicleCompartment.deleteMany({ where: { vehicleId: id } });
    return tx.vehicle.update({
      where: { id },
      data: { ...vehicle, compartments: { create: compartments.map((compartment, index) => ({ ...compartment, compartmentNo: index + 1 })) } },
      select: vehicleSelect,
    });
  });
  return toOption(saved);
}

/** A driver must be an active employee of an office of the business unit. */
export async function requireDriver(businessUnitId: string, employeeId: string, client: Prisma.TransactionClient | ReturnType<typeof db> = db()) {
  const employee = await client.employee.findFirst({
    where: { id: employeeId, isActive: true, office: { businessUnitId } },
    select: { id: true, name: true, mobile: true },
  });
  if (!employee) throw badRequest("Driver must be an active employee of this business unit.");
  return employee;
}

export async function createVehicle(actor: Actor, raw: unknown): Promise<VehicleOption> {
  const input = vehicleInputSchema.parse(raw);
  await requireBusinessUnit(actor, input.businessUnitId);
  if (input.driverEmployeeId) await requireDriver(input.businessUnitId, input.driverEmployeeId);
  const existing = await db().vehicle.findFirst({
    where: { businessUnitId: input.businessUnitId, vehicleNumber: { equals: input.vehicleNumber, mode: "insensitive" } },
    select: { id: true, isActive: true },
  });
  if (existing?.isActive) throw conflict(`Vehicle ${input.vehicleNumber} already exists.`);
  const { compartments, ...vehicle } = input;
  if (existing) {
    // A deleted vehicle added again: bring it back with the new details.
    const restored = await db().$transaction(async (tx) => {
      await tx.vehicleCompartment.deleteMany({ where: { vehicleId: existing.id } });
      return tx.vehicle.update({
        where: { id: existing.id },
        data: {
          ...vehicle,
          isActive: true,
          createdBy: actor.id,
          compartments: { create: compartments.map((compartment, index) => ({ ...compartment, compartmentNo: index + 1 })) },
        },
        select: vehicleSelect,
      });
    });
    return toOption(restored);
  }
  const created = await db().vehicle.create({
    data: {
      ...vehicle,
      createdBy: actor.id,
      compartments: { create: compartments.map((compartment, index) => ({ ...compartment, compartmentNo: index + 1 })) },
    },
    select: vehicleSelect,
  });
  return toOption(created);
}

/** Driver (Employee) search: at least 3 letters of the name, code or mobile, or no search for every active employee. */
export async function searchDrivers(actor: Actor, raw: unknown): Promise<DriverOption[]> {
  const { businessUnitId, search } = driverQuerySchema.parse(raw);
  await requireBusinessUnit(actor, businessUnitId);
  const rows = await db().employee.findMany({
    where: {
      isActive: true,
      office: { businessUnitId },
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" as const } },
              { employeeCode: { contains: search, mode: "insensitive" as const } },
              { mobile: { contains: search } },
            ],
          }
        : {}),
    },
    select: { id: true, employeeCode: true, name: true, mobile: true },
    orderBy: { name: "asc" },
    take: search ? 20 : 5000,
  });
  return rows.map((row) => ({ id: row.id, code: row.employeeCode, name: row.name, mobile: row.mobile }));
}
