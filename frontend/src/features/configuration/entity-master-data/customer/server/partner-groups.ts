import { db } from "@/lib/prisma/client";

/**
 * Partner Group and Sub Group come from Sales Setup: each Division (the parent of
 * a Base) is a Partner Group, and each Base under it is a Sub Group.
 *
 * Customers, prices, offers, targets and commissions all point at
 * `customer_groups`, so the groups stay; each is linked to the Sales Setup node it
 * mirrors (`salesTerritoryNodeId`). `syncPartnerGroups` creates or links the
 * missing ones and keeps parent and active state in step with Sales Setup. It is
 * idempotent and writes only what changed.
 */

interface SetupNode {
  id: string;
  businessUnitId: string;
  name: string;
  isActive: boolean;
  parent: { id: string; name: string; isActive: boolean } | null;
}

interface GroupRow {
  id: string;
  businessUnitId: string;
  name: string;
  parentId: string | null;
  isActive: boolean;
  salesTerritoryNodeId: string | null;
}

const key = (value: string) => value.trim().toLowerCase();

/** What a Division's group may already be called: "Rajshahi" or "Rajshahi Division". */
export function divisionNames(name: string) {
  const plain = name.trim();
  return /division$/i.test(plain) ? [plain] : [`${plain} Division`, plain];
}

/**
 * Plans the writes that bring the groups of one business unit in line with its
 * Sales Setup Bases (pure, so it can be tested without a database). Parent
 * references are group ids, or `new:<nodeId>` for a group created in this plan.
 */
export function planPartnerGroups(bases: SetupNode[], groups: GroupRow[]) {
  const byNode = new Map(groups.filter((group) => group.salesTerritoryNodeId).map((group) => [group.salesTerritoryNodeId!, group]));
  const claimed = new Set(byNode.values());
  const names = new Set(groups.map((group) => key(group.name)));
  const creates: { tempId: string; name: string; parentRef: string | null; nodeId: string; isActive: boolean }[] = [];
  const updates: { id: string; data: { parentRef?: string | null; salesTerritoryNodeId?: string; isActive?: boolean } }[] = [];

  const freeName = (candidates: string[]) => {
    for (const name of candidates) if (!names.has(key(name))) return name;
    for (let n = 2; ; n++) {
      const name = `${candidates[0]} (${n})`;
      if (!names.has(key(name))) return name;
    }
  };

  /** The group for `nodeId` (linked, else an unlinked one with a matching name, else new); returns its ref. */
  const ensure = (nodeId: string, candidates: string[], parentRef: string | null, isActive: boolean, topLevelOnly: boolean) => {
    let group = byNode.get(nodeId);
    if (!group) {
      for (const name of candidates) {
        group = groups.find((row) => !claimed.has(row) && !row.salesTerritoryNodeId && key(row.name) === key(name) && (!topLevelOnly || !row.parentId));
        if (group) break;
      }
    }
    if (!group) {
      const name = freeName(candidates);
      names.add(key(name));
      const tempId = `new:${nodeId}`;
      creates.push({ tempId, name, parentRef, nodeId, isActive });
      return tempId;
    }
    claimed.add(group);
    const data: (typeof updates)[number]["data"] = {};
    if (group.salesTerritoryNodeId !== nodeId) data.salesTerritoryNodeId = nodeId;
    if (group.parentId !== parentRef) data.parentRef = parentRef;
    if (group.isActive !== isActive) data.isActive = isActive;
    if (Object.keys(data).length) updates.push({ id: group.id, data });
    return group.id;
  };

  const divisions = new Map<string, NonNullable<SetupNode["parent"]>>();
  for (const base of bases) if (base.parent) divisions.set(base.parent.id, base.parent);

  const divisionRef = new Map<string, string>();
  for (const division of divisions.values()) {
    divisionRef.set(division.id, ensure(division.id, divisionNames(division.name), null, division.isActive, true));
  }
  for (const base of bases) {
    if (!base.parent) continue;
    ensure(base.id, [base.name, `${base.name} (${base.parent.name})`], divisionRef.get(base.parent.id)!, base.isActive && base.parent.isActive, false);
  }
  return { creates, updates };
}

/** Brings Partner Groups / Sub Groups in line with Sales Setup for these business units. */
export async function syncPartnerGroups(businessUnitIds: string[]) {
  if (businessUnitIds.length === 0) return;
  const [bases, groups] = await Promise.all([
    db().salesTerritoryNode.findMany({
      where: { businessUnitId: { in: businessUnitIds }, layer: { isTerritory: true } },
      select: { id: true, businessUnitId: true, name: true, isActive: true, parent: { select: { id: true, name: true, isActive: true } } },
    }),
    db().customerGroup.findMany({
      where: { businessUnitId: { in: businessUnitIds } },
      select: { id: true, businessUnitId: true, name: true, parentId: true, isActive: true, salesTerritoryNodeId: true },
    }),
  ]);

  for (const businessUnitId of businessUnitIds) {
    const plan = planPartnerGroups(
      bases.filter((base) => base.businessUnitId === businessUnitId),
      groups.filter((group) => group.businessUnitId === businessUnitId).map((group) => ({ ...group })),
    );
    if (plan.creates.length === 0 && plan.updates.length === 0) continue;

    await db().$transaction(async (tx) => {
      const real = new Map<string, string>();
      const resolve = (ref: string | null) => (ref && ref.startsWith("new:") ? (real.get(ref) ?? null) : ref);
      // Partner Groups first (no parent), so Sub Groups can point at them.
      const ordered = [...plan.creates].sort((a, b) => Number(a.parentRef !== null) - Number(b.parentRef !== null));
      for (const create of ordered) {
        const row = await tx.customerGroup.create({
          data: {
            businessUnitId,
            name: create.name,
            parentId: resolve(create.parentRef),
            isActive: create.isActive,
            salesTerritoryNodeId: create.nodeId,
          },
          select: { id: true },
        });
        real.set(create.tempId, row.id);
      }
      for (const update of plan.updates) {
        const { parentRef, ...rest } = update.data;
        await tx.customerGroup.update({
          where: { id: update.id },
          data: { ...rest, ...(parentRef !== undefined ? { parentId: resolve(parentRef) } : {}) },
        });
      }
    });
  }
}
