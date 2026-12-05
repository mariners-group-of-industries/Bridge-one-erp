import type { Prisma } from "@/generated/prisma/client";
import { badRequest, conflict, inUse, notFound } from "@/lib/api/errors";
import { assertCompanyAccess, type Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import {
  assignEmployeesSchema,
  assignmentUpdateSchema,
  customerGroupQuerySchema,
  DEFAULT_LAYERS,
  layerInputSchema,
  linkSalesRepSchema,
  nodeInputSchema,
  nodeUpdateSchema,
  type AssignEmployeesInput,
  type AssignmentUpdateInput,
  type AssignmentDto,
  type EmployeeOptions,
  type LayerInput,
  type LinkSalesRepInput,
  type NodeSalesReps,
  type SalesRepDto,
  type NodeInput,
  type NodeUpdate,
  type TerritoryCustomerGroupQuery,
  type TerritoryCustomerGroups,
  type TerritoryCustomerList,
  type TerritoryCustomerQuery,
  type TerritoryTree,
} from "../schemas/territory.schema";

type Tx = Prisma.TransactionClient;
type Client = Tx | ReturnType<typeof db>;

// ─── Scoping ──────────────────────────────────────────────────────────────────

function unitScope(actor: Actor): Prisma.BusinessUnitWhereInput {
  // The business unit picked in the top bar narrows every list (and the default unit) to it.
  return {
    ...(actor.companyScope === "ALL" ? {} : { companyId: { in: [...actor.companyScope] } }),
    ...(actor.businessUnitScope ? { id: actor.businessUnitScope } : {}),
  };
}

async function loadUnit(actor: Actor, businessUnitId: string) {
  const unit = await db().businessUnit.findUnique({
    where: { id: businessUnitId },
    select: { id: true, companyId: true },
  });
  if (!unit) throw notFound("Business unit");
  assertCompanyAccess(actor, unit.companyId, "Business unit");
}

async function loadNode(actor: Actor, id: string, client: Client = db()) {
  const node = await client.salesTerritoryNode.findFirst({
    where: { id, businessUnit: unitScope(actor) },
    include: { layer: true },
  });
  if (!node) throw notFound("Base");
  return node;
}

/** Creates the default layers the first time a business unit is used. */
export async function ensureLayers(businessUnitId: string) {
  const count = await db().salesTerritoryLayer.count({
    where: { businessUnitId },
  });
  if (count > 0) return;
  await db().salesTerritoryLayer.createMany({
    data: DEFAULT_LAYERS.map((layer, index) => ({
      businessUnitId,
      level: index + 1,
      code: layer.code,
      name: layer.name,
      isTerritory: "isTerritory" in layer && layer.isTerritory,
    })),
    skipDuplicates: true,
  });
}

// ─── Tree ─────────────────────────────────────────────────────────────────────

/**
 * The office a business unit's Sales Setup opens on: the one asked for, else the
 * office with the most of it set up (HO-Sales and Marketing today), else the first.
 */
async function pickOffice(unitId: string, offices: { id: string }[], officeId?: string) {
  if (officeId && offices.some((o) => o.id === officeId)) return officeId;
  const used = await db().salesTerritoryNode.groupBy({ by: ["officeId"], where: { businessUnitId: unitId, officeId: { not: null } }, _count: { _all: true } });
  const busiest = used.filter((u) => offices.some((o) => o.id === u.officeId)).sort((a, b) => b._count._all - a._count._all)[0];
  return busiest?.officeId ?? offices[0]?.id ?? "";
}

/** The office must be one of the business unit's offices. */
async function loadOffice(businessUnitId: string, officeId: string) {
  const office = await db().office.findFirst({ where: { id: officeId, businessUnitId }, select: { id: true } });
  if (!office) throw badRequest("Select an office of this business unit.");
  return office.id;
}

export async function getTree(actor: Actor, businessUnitId?: string, officeId?: string): Promise<TerritoryTree> {
  const businessUnits = await db().businessUnit.findMany({
    where: unitScope(actor),
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  const unitId = businessUnitId && businessUnits.some((u) => u.id === businessUnitId) ? businessUnitId : businessUnits[0]?.id;
  if (!unitId) return { businessUnits, businessUnitId: "", offices: [], officeId: "", layers: [], nodes: [] };
  await ensureLayers(unitId);
  const offices = await db().office.findMany({ where: { businessUnitId: unitId }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const office = await pickOffice(unitId, offices, officeId);

  const [layers, nodes] = await Promise.all([
    db().salesTerritoryLayer.findMany({
      where: { businessUnitId: unitId },
      orderBy: { level: "asc" },
      include: { _count: { select: { nodes: { where: { officeId: office || null } } } } },
    }),
    db().salesTerritoryNode.findMany({
      // Layers are shared by the business unit; the nodes are the office's.
      where: { businessUnitId: unitId, officeId: office || null },
      orderBy: [{ code: "asc" }],
      include: {
        layer: { select: { level: true } },
        _count: { select: { employees: true } },
        salesArea: {
          select: { _count: { select: { territoryCustomers: true } } },
        },
      },
    }),
  ]);
  return {
    businessUnits,
    businessUnitId: unitId,
    offices,
    officeId: office,
    layers: layers.map(({ _count, businessUnitId: _bu, createdAt: _c, ...layer }) => ({
      ...layer,
      nodeCount: _count.nodes,
    })),
    nodes: nodes.map((node) => ({
      id: node.id,
      layerId: node.layerId,
      level: node.layer.level,
      parentId: node.parentId,
      code: node.code,
      name: node.name,
      employeeCount: node._count.employees,
      customerCount: node.salesArea ? node.salesArea._count.territoryCustomers : null,
    })),
  };
}

// ─── Layers ───────────────────────────────────────────────────────────────────

export async function addLayer(actor: Actor, businessUnitId: string, input: LayerInput) {
  const data = layerInputSchema.parse(input);
  await loadUnit(actor, businessUnitId);
  await ensureLayers(businessUnitId);
  const last = await db().salesTerritoryLayer.findFirst({
    where: { businessUnitId },
    orderBy: { level: "desc" },
  });
  if (
    await db().salesTerritoryLayer.findFirst({
      where: {
        businessUnitId,
        code: { equals: data.code, mode: "insensitive" },
      },
    })
  ) {
    throw conflict(`Layer code "${data.code}" is already used.`);
  }
  return db().salesTerritoryLayer.create({
    data: { businessUnitId, level: (last?.level ?? 0) + 1, ...data },
  });
}

async function loadLayer(actor: Actor, id: string) {
  const layer = await db().salesTerritoryLayer.findFirst({
    where: { id, businessUnit: unitScope(actor) },
  });
  if (!layer) throw notFound("Layer");
  return layer;
}

export async function updateLayer(actor: Actor, id: string, input: LayerInput) {
  const data = layerInputSchema.parse(input);
  const layer = await loadLayer(actor, id);
  const clash = await db().salesTerritoryLayer.findFirst({
    where: {
      businessUnitId: layer.businessUnitId,
      code: { equals: data.code, mode: "insensitive" },
      id: { not: id },
    },
  });
  if (clash) throw conflict(`Layer code "${data.code}" is already used.`);
  return db().salesTerritoryLayer.update({ where: { id }, data });
}

/** Only the deepest layer can be removed, and only while it has no nodes. */
export async function deleteLayer(actor: Actor, id: string) {
  const layer = await loadLayer(actor, id);
  if (layer.isTerritory) throw badRequest("The Base layer is linked to Sales and cannot be removed.");
  const deeper = await db().salesTerritoryLayer.count({
    where: { businessUnitId: layer.businessUnitId, level: { gt: layer.level } },
  });
  if (deeper > 0) throw badRequest("Remove the layers below it first.");
  if (await db().salesTerritoryNode.count({ where: { layerId: id } })) throw inUse(`"${layer.name}" has entries; delete them first.`);
  await db().salesTerritoryLayer.delete({ where: { id } });
}

// ─── Nodes ────────────────────────────────────────────────────────────────────

/** Links a Territory-layer node to the Sales territory of the same name (creating it when missing). */
async function linkSalesArea(tx: Tx, businessUnitId: string, name: string, exceptNodeId?: string) {
  const existing = await tx.salesArea.findFirst({
    where: {
      businessUnitId,
      kind: "TERRITORY",
      name: { equals: name, mode: "insensitive" },
    },
    include: { territoryNode: { select: { id: true } } },
  });
  if (existing) {
    if (existing.territoryNode && existing.territoryNode.id !== exceptNodeId) {
      throw conflict(`The Sales base "${existing.name}" is already in the tree.`);
    }
    return existing.id;
  }
  return (
    await tx.salesArea.create({
      data: { businessUnitId, kind: "TERRITORY", name },
    })
  ).id;
}

export async function createNode(actor: Actor, input: NodeInput) {
  const data = nodeInputSchema.parse(input);
  await loadUnit(actor, data.businessUnitId);
  await ensureLayers(data.businessUnitId);
  const parentOffice = data.parentId ? (await loadNode(actor, data.parentId)).officeId : null;
  const officeId = data.officeId
    ? await loadOffice(data.businessUnitId, data.officeId)
    : (parentOffice ?? (await pickOffice(data.businessUnitId, await db().office.findMany({ where: { businessUnitId: data.businessUnitId }, select: { id: true } }))));
  // A unit without offices keeps its Sales Setup without one.
  return db().$transaction(async (tx) => {
    let level = 1;
    if (data.parentId) {
      const parent = await loadNode(actor, data.parentId, tx);
      if (parent.businessUnitId !== data.businessUnitId) throw badRequest("Select a parent of this business unit.");
      if (parent.officeId && parent.officeId !== officeId) throw badRequest("Select a parent of this office's Sales Setup.");
      level = parent.layer.level + 1;
    }
    const layer = await tx.salesTerritoryLayer.findFirst({
      where: { businessUnitId: data.businessUnitId, level },
    });
    if (!layer) throw badRequest("There is no layer below this one. Add a layer in Layer Setup first.");
    const codeTaken = (value: string) =>
      tx.salesTerritoryNode.findFirst({ where: { businessUnitId: data.businessUnitId, code: { equals: value, mode: "insensitive" } }, select: { id: true } });
    if (!data.code) {
      // No code given: the layer's code and the next free number, e.g. "REG-003".
      let next = (await tx.salesTerritoryNode.count({ where: { layerId: layer.id } })) + 1;
      do data.code = `${layer.code}-${String(next++).padStart(3, "0")}`;
      while (await codeTaken(data.code));
    } else if (await codeTaken(data.code)) {
      throw conflict(`Code "${data.code}" is already used.`);
    }
    const salesAreaId = layer.isTerritory ? await linkSalesArea(tx, data.businessUnitId, data.name) : null;
    return tx.salesTerritoryNode.create({
      data: {
        businessUnitId: data.businessUnitId,
        officeId: officeId || null,
        layerId: layer.id,
        parentId: data.parentId || null,
        code: data.code,
        name: data.name,
        salesAreaId,
      },
      select: { id: true, code: true, name: true },
    });
  });
}

export async function updateNode(actor: Actor, id: string, input: NodeUpdate) {
  const data = nodeUpdateSchema.parse(input);
  return db().$transaction(async (tx) => {
    const node = await loadNode(actor, id, tx);
    data.code ||= node.code;
    const clash = await tx.salesTerritoryNode.findFirst({
      where: {
        businessUnitId: node.businessUnitId,
        code: { equals: data.code, mode: "insensitive" },
        id: { not: id },
      },
    });
    if (clash) throw conflict(`Code "${data.code}" is already used.`);
    if (node.salesAreaId && data.name !== node.name) {
      // Keep the linked Sales territory's name in step.
      const taken = await tx.salesArea.findFirst({
        where: {
          businessUnitId: node.businessUnitId,
          kind: "TERRITORY",
          name: { equals: data.name, mode: "insensitive" },
          id: { not: node.salesAreaId },
        },
      });
      if (taken) throw conflict(`Another Sales base is already called "${data.name}".`);
      await tx.salesArea.update({
        where: { id: node.salesAreaId },
        data: { name: data.name },
      });
    }
    return tx.salesTerritoryNode.update({
      where: { id },
      data,
      select: { id: true, code: true, name: true },
    });
  });
}

export async function deleteNode(actor: Actor, id: string) {
  const node = await loadNode(actor, id);
  if (await db().salesTerritoryNode.count({ where: { parentId: id } })) throw inUse("Delete the entries under it first.");
  if (node.salesAreaId) {
    const customers = await db().customer.count({
      where: { territoryId: node.salesAreaId },
    });
    if (customers) throw inUse(`${customers} customer${customers === 1 ? " is" : "s are"} in this base.`);
  }
  // The Sales territory itself is kept (other records may still use it).
  await db().salesTerritoryNode.delete({ where: { id } });
}

// ─── Employees ────────────────────────────────────────────────────────────────

const contactSelect = { mobile: true, officialContact: true, email: true, user: { select: { phone: true } } } satisfies Prisma.EmployeeSelect;

/** The employee's own number, else the one they log in with (many profiles only have that). */
const phoneOf = (employee: Prisma.EmployeeGetPayload<{ select: typeof contactSelect }>) =>
  employee.mobile || employee.officialContact || employee.user?.phone || null;

export async function listAssignments(actor: Actor, nodeId: string): Promise<AssignmentDto[]> {
  await loadNode(actor, nodeId);
  const rows = await db().salesTerritoryEmployee.findMany({
    where: { nodeId },
    orderBy: { createdAt: "asc" },
    include: {
      employee: {
        select: { name: true, designation: true, ...contactSelect },
      },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    employeeId: row.employeeId,
    name: row.employee.name,
    designation: row.employee.designation,
    phone: phoneOf(row.employee),
    email: row.employee.email,
    distributionChannel: row.distributionChannel,
  }));
}

/** Employees to add to a node: those of its business unit, or (`otherUnits`) of the actor's other units. */
export async function employeeOptions(actor: Actor, nodeId: string, otherUnits = false): Promise<EmployeeOptions> {
  const { businessUnitId } = await loadNode(actor, nodeId);
  const [rows, channels, used] = await Promise.all([
    db().employee.findMany({
      where: {
        isActive: true,
        office: otherUnits ? { businessUnitId: { not: businessUnitId }, businessUnit: unitScope(actor) } : { businessUnitId },
      },
      orderBy: { name: "asc" },
      select: { id: true, employeeCode: true, name: true, designation: true, ...contactSelect },
    }),
    db().rtmChannel.findMany({ where: { businessUnitId, isActive: true }, select: { name: true } }),
    db().salesTerritoryEmployee.findMany({
      where: { node: { businessUnitId }, distributionChannel: { not: null } },
      distinct: ["distributionChannel"],
      select: { distributionChannel: true },
    }),
  ]);
  return {
    employees: rows.map((row) => ({ id: row.id, code: row.employeeCode, name: row.name, designation: row.designation, phone: phoneOf(row), email: row.email })),
    channels: [...new Set([...channels.map((c) => c.name), ...used.map((u) => u.distributionChannel!)])].sort((x, y) => x.localeCompare(y)),
  };
}

/** Assigns employees (of any business unit the actor can access) to a node, all or none. */
export async function assignEmployees(actor: Actor, nodeId: string, input: AssignEmployeesInput) {
  const { employees } = assignEmployeesSchema.parse(input);
  await loadNode(actor, nodeId);
  const ids = employees.map((row) => row.employeeId);
  if (new Set(ids).size !== ids.length) throw badRequest("The same employee is listed twice.");
  const found = await db().employee.count({
    where: { id: { in: ids }, isActive: true, office: { businessUnit: unitScope(actor) } },
  });
  if (found !== ids.length) throw badRequest("Select active employees of your business units.");
  const existing = await db().salesTerritoryEmployee.findFirst({
    where: { nodeId, employeeId: { in: ids } },
    select: { employee: { select: { name: true } } },
  });
  if (existing) throw conflict(`${existing.employee.name} is already assigned here.`);
  await db().salesTerritoryEmployee.createMany({
    data: employees.map((row) => ({ nodeId, employeeId: row.employeeId, distributionChannel: row.distributionChannel || null })),
  });
  return listAssignments(actor, nodeId);
}

export async function removeAssignment(actor: Actor, nodeId: string, assignmentId: string) {
  await loadNode(actor, nodeId);
  const { count } = await db().salesTerritoryEmployee.deleteMany({
    where: { id: assignmentId, nodeId },
  });
  if (count === 0) throw notFound("Assignment");
  return listAssignments(actor, nodeId);
}

// ─── Sales representatives ────────────────────────────────────────────────────

/**
 * The sales representatives linked to a node. Customer Profile lists, for a
 * customer's Base, the reps linked at that Base, below it or above it (TSM, RSM).
 */
export async function nodeSalesReps(actor: Actor, nodeId: string): Promise<NodeSalesReps> {
  const node = await loadNode(actor, nodeId);
  const reps = await db().salesPerson.findMany({
    where: { businessUnitId: node.businessUnitId, OR: [{ isActive: true }, { territoryNodeId: nodeId }] },
    orderBy: { name: "asc" },
    select: { id: true, code: true, name: true, designation: true, phone: true, territoryNodeId: true, territoryNode: { select: { name: true } } },
  });
  const dto = ({ territoryNodeId: _node, territoryNode, ...rep }: (typeof reps)[number]): SalesRepDto => ({ ...rep, nodeName: territoryNode?.name ?? null });
  return {
    linked: reps.filter((rep) => rep.territoryNodeId === nodeId).map(dto),
    options: reps.filter((rep) => rep.territoryNodeId !== nodeId).map(dto),
  };
}

/** Links a rep to this node; a rep is linked to one node, so this moves them from any other. */
export async function linkSalesRep(actor: Actor, nodeId: string, input: LinkSalesRepInput) {
  const { salesPersonId } = linkSalesRepSchema.parse(input);
  const node = await loadNode(actor, nodeId);
  const { count } = await db().salesPerson.updateMany({
    where: { id: salesPersonId, businessUnitId: node.businessUnitId },
    data: { territoryNodeId: nodeId },
  });
  if (count === 0) throw badRequest("Select a sales representative of this business unit.");
  return nodeSalesReps(actor, nodeId);
}

export async function unlinkSalesRep(actor: Actor, nodeId: string, salesPersonId: string) {
  await loadNode(actor, nodeId);
  const { count } = await db().salesPerson.updateMany({ where: { id: salesPersonId, territoryNodeId: nodeId }, data: { territoryNodeId: null } });
  if (count === 0) throw notFound("Sales representative");
  return nodeSalesReps(actor, nodeId);
}

// ─── Territory wise customers ─────────────────────────────────────────────────

/** Linked Sales territories of a node and every node below it. */
async function territoryAreaIds(businessUnitId: string, nodeId: string) {
  const nodes = await db().salesTerritoryNode.findMany({
    where: { businessUnitId },
    select: { id: true, parentId: true, salesAreaId: true },
  });
  const ids = new Set([nodeId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const node of nodes)
      if (node.parentId && ids.has(node.parentId) && !ids.has(node.id)) {
        ids.add(node.id);
        grew = true;
      }
  }
  return nodes.filter((node) => ids.has(node.id) && node.salesAreaId).map((node) => node.salesAreaId!);
}

export async function territoryCustomers(actor: Actor, query: TerritoryCustomerQuery): Promise<TerritoryCustomerList> {
  const node = await loadNode(actor, query.nodeId);
  if (node.businessUnitId !== query.businessUnitId) throw badRequest("Select a base of this business unit.");
  const areaIds = await territoryAreaIds(node.businessUnitId, node.id);

  // Path from the top layer down to this node.
  const path: string[] = [];
  for (let current: { parentId: string | null; name: string } | null = node; current;) {
    path.unshift(current.name);
    current = current.parentId
      ? await db().salesTerritoryNode.findUnique({
          where: { id: current.parentId },
          select: { parentId: true, name: true },
        })
      : null;
  }
  const employees = await db().salesTerritoryEmployee.findMany({
    where: { nodeId: node.id },
    include: { employee: { select: { name: true, designation: true } } },
  });

  const inTerritory: Prisma.CustomerWhereInput = {
    territoryId: { in: areaIds },
  };
  const search = query.search
    ? {
        contains: query.search.replace(/[\\%_]/g, (c) => `\\${c}`),
        mode: "insensitive" as const,
      }
    : undefined;
  const where: Prisma.CustomerWhereInput = {
    AND: [inTerritory, query.customerId ? { id: query.customerId } : {}, search ? { OR: [{ code: search }, { name: search }] } : {}],
  };
  const [customers, total, rows] = await Promise.all([
    db().customer.findMany({
      where: inTerritory,
      orderBy: { name: "asc" },
      take: 1000,
      select: { id: true, code: true, name: true },
    }),
    db().customer.count({ where }),
    db().customer.findMany({
      where,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        code: true,
        name: true,
        address: true,
        creditLimit: true,
        customerGroup: { select: { name: true } },
      },
    }),
  ]);
  return {
    territory: {
      id: node.id,
      code: node.code,
      name: node.name,
      path,
      employees: employees.map((e) => ({
        name: e.employee.name,
        designation: e.employee.designation,
      })),
    },
    customers,
    rows: rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      address: row.address,
      groupName: row.customerGroup?.name ?? null,
      creditLimit: row.creditLimit?.toString() ?? null,
    })),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** Changes the distribution channel of an assigned employee. */
export async function updateAssignment(actor: Actor, nodeId: string, assignmentId: string, input: AssignmentUpdateInput) {
  const data = assignmentUpdateSchema.parse(input);
  await loadNode(actor, nodeId);
  const { count } = await db().salesTerritoryEmployee.updateMany({
    where: { id: assignmentId, nodeId },
    data: { distributionChannel: data.distributionChannel || null },
  });
  if (count === 0) throw notFound("Assignment");
  return listAssignments(actor, nodeId);
}

/** Most customers one Territory Wise Customer List shows (narrow with the filters beyond that). */
export const CUSTOMER_GROUPS_LIMIT = 5000;

/**
 * Territory Wise Customer List: each Sales territory customers are linked to (all of them,
 * one, or those below a tree entry), whether or not it is in the Sales Setup tree yet, with
 * its customers and their credit limit total; territories without customers are left out.
 */
export async function territoryCustomerGroups(actor: Actor, raw: TerritoryCustomerGroupQuery | unknown): Promise<TerritoryCustomerGroups> {
  const query = customerGroupQuerySchema.parse(raw);
  await loadUnit(actor, query.businessUnitId);
  const areas = await db().salesArea.findMany({
    where: { businessUnitId: query.businessUnitId, kind: "TERRITORY" },
    select: { id: true, name: true, territoryNode: { select: { code: true } } },
    orderBy: { name: "asc" },
  });
  let territories = query.territoryId ? areas.filter((area) => area.id === query.territoryId) : areas;
  if (query.nodeId) {
    const node = await loadNode(actor, query.nodeId);
    if (node.businessUnitId !== query.businessUnitId) throw badRequest("Select a base of this business unit.");
    const below = new Set(await territoryAreaIds(query.businessUnitId, node.id));
    territories = territories.filter((territory) => below.has(territory.id));
  }
  const inTerritories: Prisma.CustomerWhereInput = { territoryId: { in: territories.map((territory) => territory.id) } };
  const search = query.search ? { contains: query.search.replace(/[\\%_]/g, (c) => `\\${c}`), mode: "insensitive" as const } : undefined;
  const where: Prisma.CustomerWhereInput = {
    AND: [inTerritories, query.customerId ? { id: query.customerId } : {}, search ? { OR: [{ code: search }, { name: search }] } : {}],
  };
  const [customers, total, rows] = await Promise.all([
    db().customer.findMany({ where: inTerritories, orderBy: { name: "asc" }, take: 2000, select: { id: true, code: true, name: true } }),
    db().customer.count({ where }),
    db().customer.findMany({
      where,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: CUSTOMER_GROUPS_LIMIT,
      select: { id: true, code: true, name: true, address: true, creditLimit: true, territoryId: true, customerGroup: { select: { name: true } } },
    }),
  ]);
  const byArea = new Map<string, typeof rows>();
  for (const row of rows) byArea.set(row.territoryId!, [...(byArea.get(row.territoryId!) ?? []), row]);
  const groups = territories.flatMap((territory) => {
    const members = byArea.get(territory.id) ?? [];
    if (members.length === 0) return [];
    return [
      {
        id: territory.id,
        code: territory.territoryNode?.code ?? "",
        name: territory.name,
        rows: members.map((row) => ({
          id: row.id,
          code: row.code,
          name: row.name,
          address: row.address,
          groupName: row.customerGroup?.name ?? null,
          creditLimit: row.creditLimit?.toString() ?? null,
        })),
        creditTotal: Math.round(members.reduce((sum, row) => sum + (row.creditLimit?.toNumber() ?? 0), 0) * 100) / 100,
      },
    ];
  });
  return { territories: areas.map(({ id, name }) => ({ id, name })), groups, customers, total, truncated: total > rows.length };
}
