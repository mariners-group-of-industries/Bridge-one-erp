import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { waitingOn, waitingStages, type WaitingStage } from "@/lib/approval/engine";
import type { Actor } from "@/lib/auth/actor";
import { usersAllowed } from "@/lib/notifications/recipients";
import { grantsAllow } from "@/lib/permissions/registry";
import { db } from "@/lib/prisma/client";
import { approvalModuleRank } from "../module-order";
import type { ApprovalInbox, ApprovalInboxItem } from "../types";
import { SOURCES, type Source } from "./summary.service";

/** Documents read per document type, oldest first. */
const PER_SOURCE = 100;

/** Leave and movement already tell their approvers with a stored notification (leave-movement.service.ts). */
const NOTIFIED_ELSEWHERE: ReadonlySet<string> = new Set(["employee-leave", "employee-movement"]);

type Doc = Awaited<ReturnType<Source["oldest"]>>[number];

/** Production orders keep their own stages, copied when the order is saved. */
async function productionStages(docs: Doc[]): Promise<Map<string, WaitingStage>> {
  const orders = await db().productionOrder.findMany({
    where: { id: { in: docs.map((d) => d.id) } },
    select: { id: true, superApproverUserId: true, approvals: { where: { status: "PENDING" }, orderBy: { stageNo: "asc" }, take: 1 } },
  });
  const result = new Map<string, WaitingStage>();
  for (const order of orders) {
    const stage = order.approvals[0];
    if (!stage) result.set(order.id, { approverIds: [], stageName: null });
    else result.set(order.id, { approverIds: stage.approverUserIds.length ? waitingOn({ ...stage, superApproverUserId: order.superApproverUserId }) : null, stageName: stage.stageName });
  }
  return result;
}

async function stagesOf(source: Source, docs: Doc[]): Promise<Map<string, WaitingStage>> {
  if (source.id === "production-order") return productionStages(docs);
  // Documents approved through another pipeline (an advance's journal voucher).
  const own = source.ownStages ? await source.ownStages(docs.map((d) => d.id)) : new Map<string, WaitingStage>();
  const rest = docs.filter((d) => !own.has(d.id));
  if (rest.length === 0) return own;
  const others = await pipelineStagesOf(source, rest);
  return new Map([...others, ...own]);
}

async function pipelineStagesOf(source: Source, docs: Doc[]): Promise<Map<string, WaitingStage>> {
  if (!source.pipelineFeature) return new Map();
  const officeIds = [...new Set(docs.map((d) => d.officeId).filter((id): id is string => !!id))];
  const offices = officeIds.length ? await db().office.findMany({ where: { id: { in: officeIds } }, select: { id: true, businessUnitId: true } }) : [];
  const unitOf = new Map(offices.map((o) => [o.id, o.businessUnitId]));
  return waitingStages(
    source.pipelineFeature,
    docs.map((d) => ({ documentId: d.id, amount: d.amount, businessUnitId: d.unitId ?? (d.officeId ? unitOf.get(d.officeId) : null) })),
  );
}

async function waitingIn(source: Source, actor: Actor, units: string[]): Promise<ApprovalInboxItem[]> {
  // actor: Sales documents only from the user's sales area (features/sales/lib/scope.ts).
  const docs = await source.oldest(units, PER_SOURCE, actor);
  if (docs.length === 0) return [];
  const stages = await stagesOf(source, docs);
  // A stage open to every holder of Approve: the master account only when nobody else holds it.
  let open: boolean | undefined;
  const isOpenToActor = async () => (open ??= !actor.isMaster || (await usersAllowed([{ featureKey: source.href, action: "approve" }])).includes(actor.id));

  const items: ApprovalInboxItem[] = [];
  for (const doc of docs) {
    const stage = stages.get(doc.id) ?? { approverIds: null, stageName: null };
    if (!(stage.approverIds ? stage.approverIds.includes(actor.id) : await isOpenToActor())) continue;
    items.push({
      id: doc.id,
      categoryId: source.id,
      category: source.label,
      module: source.module,
      href: source.link ?? source.href,
      reference: doc.reference,
      stage: stage.stageName,
      createdAt: doc.createdAt.toISOString(),
    });
  }
  return items;
}

/**
 * Documents waiting for this login's decision, in the modules its ERP Access
 * lets it approve: the approvers of the current stage, or (when the stage names
 * nobody) everyone with the page's Approve permission. Read live, so an item
 * disappears as soon as anyone decides it.
 */
export async function approvalInbox(actor: Actor): Promise<ApprovalInbox> {
  const pages = SOURCES.filter(
    (s) => !NOTIFIED_ELSEWHERE.has(s.id) && (actor.isMaster || (grantsAllow(actor.grants, s.href, "view") && grantsAllow(actor.grants, s.href, "approve"))),
  );
  if (pages.length === 0) return { total: 0, modules: [], items: [] };
  const units = await scopedBusinessUnitIds(actor);
  const found = await Promise.all(
    pages.map((source) =>
      waitingIn(source, actor, units).catch((error: unknown) => {
        // One unreadable queue must not hide the others or the personal notifications.
        console.error(`[notifications] could not read ${source.id} approvals`, error);
        return [];
      }),
    ),
  );
  const items = found.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const modules = new Map<string, ApprovalInbox["modules"][number]>();
  for (const item of items) {
    const entry = modules.get(item.module) ?? { module: item.module, count: 0, categories: [] };
    entry.count += 1;
    const category = entry.categories.find((c) => c.id === item.categoryId);
    if (category) category.count += 1;
    else entry.categories.push({ id: item.categoryId, label: item.category, href: item.href, count: 1 });
    modules.set(item.module, entry);
  }
  return { total: items.length, modules: [...modules.values()].sort((a, b) => approvalModuleRank(a.module) - approvalModuleRank(b.module)), items };
}
