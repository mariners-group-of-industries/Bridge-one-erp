import type { Prisma } from "@/generated/prisma/client";
import { AppError, conflict } from "@/lib/api/errors";
import { db } from "@/lib/prisma/client";

/**
 * Multilayer approval engine, shared by every module.
 *
 * A document's approval stages are copied from its feature's pipeline
 * (Configuration › Approval Setup) the first time someone approves or rejects
 * it, keeping the pipeline as it was then. Each approve call clears the actor's
 * share of the current stage; the module only marks the document approved when
 * `recordApproval` returns `final: true` (the last stage is done).
 *
 * Without a pipeline (or with no stage applying to the amount) a document has a
 * single layer: whoever holds the page's Approve permission approves it, as before.
 *
 * Callers check the page permission first; the engine then decides whether the
 * actor is one of the current stage's approvers.
 */

type Tx = Prisma.TransactionClient;

/**
 * Who is acting: a session actor, or the lighter purchase-store actor. Without an
 * id (internal calls) the pipeline is not applied. The master account clears the
 * current stage like a super approver.
 */
export interface ApprovalActor {
  id?: string;
  isMaster?: boolean;
}

export interface ApprovalTarget {
  /** Approval Setup feature name, e.g. "Purchase Requisition". */
  feature: string;
  documentId: string;
  /** Business unit of the document: approvers tied to another unit are left out. */
  businessUnitId?: string | null;
  /** Document amount, for stages with an amount threshold. Unknown = every stage applies. */
  amount?: number | null;
  comment?: string | null;
}

export interface ApprovalResult {
  /** True when the document is fully approved (or has no pipeline). */
  final: boolean;
  /** The stage the actor just acted on (null without a pipeline). */
  stage: { stageNo: number; name: string; done: boolean } | null;
  /** The stage now waiting, when not final. */
  next: { stageNo: number; name: string } | null;
  /** Total stages of the document (0 without a pipeline). */
  stages: number;
}

export interface ApprovalTrailStage {
  stageNo: number;
  name: string;
  approvalOrder: string;
  requiredCount: number;
  status: string;
  approverNames: string[];
  approvedNames: string[];
  actedBy: string | null;
  actedAt: string | null;
  comment: string | null;
}

const SINGLE_LAYER: ApprovalResult = { final: true, stage: null, next: null, stages: 0 };

interface StageRow {
  id: string;
  stageNo: number;
  stageName: string;
  approvalOrder: string;
  requiredCount: number;
  approverUserIds: string[];
  approvedUserIds: string[];
  superApproverUserId: string | null;
  status: string;
}

const num = (value: { toString(): string } | null | undefined) => (value === null || value === undefined ? null : Number(value.toString()));

/**
 * Feature name aliases to ensure cross-module compatibility
 * (e.g. "Purchase Order" in code matches "Purchase Order Local" in the pipeline setup).
 */
export function featureAliases(feature: string): string[] {
  const f = (feature || "").trim();
  if (f === "Purchase Order" || f === "Purchase Order Local") return ["Purchase Order", "Purchase Order Local"];
  if (f === "Expense" || f === "Expense Approval") return ["Expense", "Expense Approval"];
  if (f === "Journal Voucher" || f === "Journal Approval") return ["Journal Voucher", "Journal Approval"];
  if (f === "Stock Adjustment" || f === "Stock Adjustment Approval") return ["Stock Adjustment", "Stock Adjustment Approval"];
  if (f === "Transfer Request" || f === "Transfer Request Approval") return ["Transfer Request", "Transfer Request Approval"];
  if (f === "Transfer Return" || f === "Transfer Return Approval") return ["Transfer Return", "Transfer Return Approval"];
  if (f === "Payment Approval" || f === "Purchase Payment Approval") return ["Payment Approval", "Purchase Payment Approval"];
  return [f];
}

/**
 * True when a feature has at least one configured approval pipeline with stages.
 * Given the document (amount, business unit), true only when a stage applies to
 * it: a document below every stage threshold has no one to approve it, so it
 * must not wait for approval.
 */
export async function hasApprovalPipeline(tx: Tx, feature: string, document?: Pick<ApprovalTarget, "amount" | "businessUnitId">): Promise<boolean> {
  if (document) return (await stagesFromPipeline(tx, { feature, documentId: "", ...document })).length > 0;
  const aliases = featureAliases(feature);
  const pipeline = await tx.approvalPipeline.findFirst({
    where: { feature: { in: aliases }, stages: { some: {} } },
    select: { id: true },
  });
  return Boolean(pipeline);
}

/** Stages of the feature's pipeline that apply to this document (none without a pipeline). */
async function stagesFromPipeline(tx: Tx, target: ApprovalTarget, options: { strict?: boolean } = {}) {
  return (await pipelineStages(tx, target.feature))(target, options);
}

/**
 * Loads the feature's pipeline (and the users its approvers map to) once; the
 * returned function picks the stages that apply to one document.
 */
async function pipelineStages(tx: Tx, feature: string) {
  const aliases = featureAliases(feature);
  const pipeline = await tx.approvalPipeline.findFirst({
    where: { feature: { in: aliases } },
    orderBy: { updatedAt: "desc" },
    include: {
      superApproverEmployee: { select: { userId: true, name: true } },
      stages: {
        orderBy: { stageNo: "asc" },
        include: {
          approvers: {
            orderBy: { sortOrder: "asc" },
            include: { employee: { select: { userId: true, name: true, mobile: true } } },
          },
        },
      },
    },
  });
  if (!pipeline) return () => [];

  // Match users for employee approvers who don't have a direct userId linked yet.
  // A match counts only when it is unambiguous: two users named "Md. Rahim" must not
  // let the wrong one approve.
  const allUsers = await tx.user.findMany({ select: { id: true, name: true, phone: true } });
  const only = (matches: { id: string }[]) => (matches.length === 1 ? matches[0].id : null);
  const bareName = (name: string) => name.trim().toLowerCase().replace(/^(md|mst|mr|mrs)\.?\s+/i, "");
  const findUserIdByEmployee = (emp?: { userId: string | null; name: string; mobile?: string | null } | null): string | null => {
    if (!emp) return null;
    if (emp.userId) return emp.userId;
    const mobile = emp.mobile?.replace(/\D/g, "") ?? "";
    if (mobile.length >= 10) {
      const byPhone = only(allUsers.filter((u) => u.phone && u.phone.replace(/\D/g, "").endsWith(mobile.slice(-10))));
      if (byPhone) return byPhone;
    }
    return only(allUsers.filter((u) => u.name.trim().toLowerCase() === emp.name.trim().toLowerCase())) ?? only(allUsers.filter((u) => bareName(u.name) === bareName(emp.name)));
  };

  const superApproverUserId =
    pipeline.superApproverUserId ??
    (pipeline.superApproverEmployeeId ? findUserIdByEmployee(pipeline.superApproverEmployee) : null);

  /**
   * `strict`: refuse a stage whose approvers none can log in. `fallbackApprover`: give such a
   * stage to this user instead (the super approver / master acting), so it is never open to anyone.
   */
  return (target: ApprovalTarget, options: { strict?: boolean; fallbackApprover?: string } = {}) => {
    const amount = target.amount ?? null;
    const applies = (stage: (typeof pipeline.stages)[number]) => {
      if (!stage.allowThreshold || amount === null) return true;
      const min = num(stage.thresholdMin) ?? 0;
      const max = num(stage.thresholdMax);
      return amount >= min && (max === null || amount <= max);
    };
    return pipeline.stages.filter(applies).map((stage, index) => {
      const ids: string[] = [];
      const unlinked: string[] = [];
      for (const a of stage.approvers) {
        if (a.businessUnitId && target.businessUnitId && a.businessUnitId !== target.businessUnitId) continue;
        if (a.userType === "USER" && a.userId) {
          ids.push(a.userId);
        } else if (a.userType === "EMPLOYEE") {
          const uId = findUserIdByEmployee(a.employee);
          if (uId) ids.push(uId);
          else unlinked.push(a.employee?.name ?? "an employee");
        }
      }
      const approverUserIds = [...new Set(ids)];
      if (options.fallbackApprover && approverUserIds.length === 0 && unlinked.length > 0) approverUserIds.push(options.fallbackApprover);
      // A stage with approvers none of whom can log in would otherwise open to anyone
      // holding the page's Approve permission: refuse instead, naming whom to link.
      if (options.strict && approverUserIds.length === 0 && unlinked.length > 0) {
        throw new AppError(
          409,
          "CONFLICT",
          `Approval stage ${index + 1} (${stage.name}) of "${target.feature}" has no approver with a user login (${unlinked.join(", ")}). Link the employee to a user, or change the approvers in Configuration › Approval Setup.`,
        );
      }
      return {
        feature: target.feature,
        documentId: target.documentId,
        businessUnitId: target.businessUnitId ?? null,
        stageNo: index + 1,
        stageName: stage.name,
        approvalOrder: stage.approvalOrder === "SEQUENTIAL" ? "SEQUENTIAL" : "ANY",
        requiredCount: approverUserIds.length ? Math.max(1, Math.min(stage.requiredCount, approverUserIds.length)) : 1,
        approverUserIds,
        superApproverUserId,
      };
    });
  };
}

const STAGE_SELECT = {
  id: true,
  stageNo: true,
  stageName: true,
  approvalOrder: true,
  requiredCount: true,
  approverUserIds: true,
  approvedUserIds: true,
  superApproverUserId: true,
  status: true,
} as const;

/**
 * The document's stages, copying them from the pipeline on first use. A
 * document back in approval after a rejection starts a new round.
 *
 * A stage whose approvers have no user login is refused (it would otherwise open
 * to anyone with the page's Approve permission), except for `trusted` when it is
 * the master account or the pipeline's super approver: such a stage is then given
 * to that user alone, so it is never left open to everyone.
 */
async function ensureStages(tx: Tx, target: ApprovalTarget, trusted?: ApprovalActor): Promise<StageRow[]> {
  const aliases = featureAliases(target.feature);
  const where = { feature: { in: aliases }, documentId: target.documentId };
  let stages = await tx.documentApproval.findMany({ where, orderBy: { stageNo: "asc" }, select: STAGE_SELECT });
  if (stages.some((s) => s.status === "REJECTED")) {
    await tx.documentApproval.deleteMany({ where });
    stages = [];
  }
  if (stages.length > 0) return stages;
  const plan = await pipelineStages(tx, target.feature);
  const loose = plan(target);
  const superUser = loose[0]?.superApproverUserId;
  const skipLoginCheck = !!trusted && (!!trusted.isMaster || (!!superUser && trusted.id === superUser));
  const fresh = skipLoginCheck ? plan(target, { fallbackApprover: trusted!.id ?? superUser ?? undefined }) : plan(target, { strict: true });
  if (fresh.length === 0) return [];
  await tx.documentApproval.createMany({ data: fresh, skipDuplicates: true });
  return tx.documentApproval.findMany({ where, orderBy: { stageNo: "asc" }, select: STAGE_SELECT });
}

async function userNames(tx: Tx, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (unique.length === 0) return new Map();
  const users = await tx.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

/** Who may act on the stage now, or why the actor may not. */
async function checkTurn(tx: Tx, actor: Required<Pick<ApprovalActor, "id">> & ApprovalActor, stage: StageRow): Promise<{ superApprover: boolean }> {
  const superApprover = !!actor.isMaster || (!!stage.superApproverUserId && actor.id === stage.superApproverUserId);
  if (superApprover || stage.approverUserIds.length === 0) return { superApprover };
  if (stage.approvedUserIds.includes(actor.id)) {
    throw new AppError(403, "FORBIDDEN", `You have already approved stage ${stage.stageNo} (${stage.stageName}); it is waiting for other approvers.`);
  }
  const waitingFor =
    stage.approvalOrder === "SEQUENTIAL" ? [stage.approverUserIds[stage.approvedUserIds.length]].filter(Boolean) : stage.approverUserIds.filter((id) => !stage.approvedUserIds.includes(id));
  if (waitingFor.includes(actor.id)) return { superApprover };
  const names = await userNames(tx, waitingFor);
  const who = waitingFor.map((id) => names.get(id) ?? "an approver").join(", ");
  throw new AppError(403, "FORBIDDEN", `This document is at stage ${stage.stageNo} (${stage.stageName}), waiting for ${who || "its approvers"}.`);
}

/**
 * Records the actor's approval of the document's current stage. Throws 403
 * when the actor is not an approver of that stage. `final` tells the caller to
 * mark the document approved.
 */
export async function recordApproval(tx: Tx, by: ApprovalActor, target: ApprovalTarget): Promise<ApprovalResult> {
  if (!by.id) return SINGLE_LAYER;
  const actor = { ...by, id: by.id };
  // The master / super approver may approve stage by stage even where approvers have no login yet.
  const stages = await ensureStages(tx, target, actor);
  if (stages.length === 0) return SINGLE_LAYER;
  const current = stages.find((s) => s.status === "PENDING");
  if (!current) return { final: true, stage: null, next: null, stages: stages.length };

  const { superApprover } = await checkTurn(tx, actor, current);
  const approvedUserIds = current.approvedUserIds.includes(actor.id) ? current.approvedUserIds : [...current.approvedUserIds, actor.id];
  const done = superApprover || current.approverUserIds.length === 0 || approvedUserIds.length >= current.requiredCount;
  const { count } = await tx.documentApproval.updateMany({
    where: { id: current.id, status: "PENDING", approvedUserIds: { equals: current.approvedUserIds } },
    data: { approvedUserIds, status: done ? "APPROVED" : "PENDING", actedBy: actor.id, comment: target.comment || null, actedAt: new Date() },
  });
  if (count === 0) throw conflict("Someone else acted on this approval at the same time. Reload and try again.");

  const later = stages.find((s) => s.stageNo > current.stageNo && s.status === "PENDING");
  const final = done && !later;
  const next = final ? null : done ? later! : current;
  return {
    final,
    stage: { stageNo: current.stageNo, name: current.stageName, done },
    next: next ? { stageNo: next.stageNo, name: next.stageName } : null,
    stages: stages.length,
  };
}

/**
 * Records a rejection at the document's current stage. Throws 403 when the
 * actor is not an approver of that stage. Without a pipeline it does nothing
 * (the caller's page permission decides).
 */
export async function recordRejection(tx: Tx, by: ApprovalActor, target: ApprovalTarget): Promise<void> {
  if (!by.id) return;
  const actor = { ...by, id: by.id };
  const stages = await ensureStages(tx, target, actor);
  const current = stages.find((s) => s.status === "PENDING");
  if (!current) return;
  await checkTurn(tx, actor, current);
  await tx.documentApproval.update({
    where: { id: current.id },
    data: { status: "REJECTED", actedBy: actor.id, comment: target.comment || null, actedAt: new Date() },
  });
  // Later stages will never be reached in this round.
  await tx.documentApproval.updateMany({
    where: { feature: { in: featureAliases(target.feature) }, documentId: target.documentId, stageNo: { gt: current.stageNo }, status: "PENDING" },
    data: { status: "SKIPPED" },
  });
}

/**
 * For documents with a plain approve / reject decision: records it in the
 * pipeline and runs `apply` (which writes the module's status) only when the
 * decision is final: a rejection, or the last stage's approval. Returns the
 * approval result (null for a rejection).
 */
export async function decideWithPipeline(
  actor: ApprovalActor,
  target: ApprovalTarget,
  decision: "approve" | "reject",
  apply: (tx: Tx) => Promise<void>,
): Promise<ApprovalResult | null> {
  return db().$transaction(async (tx) => {
    if (decision === "reject") {
      await recordRejection(tx, actor, target);
      await apply(tx);
      return null;
    }
    const result = await recordApproval(tx, actor, target);
    if (result.final) await apply(tx);
    return result;
  });
}

/** Business unit of an employee's office, for approvers tied to a unit. */
export async function employeeBusinessUnit(employeeId: string): Promise<string | null> {
  const employee = await db().employee.findUnique({ where: { id: employeeId }, select: { office: { select: { businessUnitId: true } } } });
  return employee?.office.businessUnitId ?? null;
}

/** Approves several documents of one feature; returns the ids that became fully approved. */
export async function recordApprovals(tx: Tx, actor: ApprovalActor, targets: ApprovalTarget[]): Promise<Set<string>> {
  const final = new Set<string>();
  for (const target of targets) if ((await recordApproval(tx, actor, target)).final) final.add(target.documentId);
  return final;
}

/**
 * "Approve & clear": approves every remaining stage at once. Only the pipeline's
 * super approver (or the master account) may skip stages; anyone else may clear
 * only when the current stage is the last one left, which is a plain approval.
 * Without a pipeline it is the single-layer approval.
 */
export async function clearApproval(tx: Tx, by: ApprovalActor, target: ApprovalTarget): Promise<ApprovalResult> {
  if (!by.id) return SINGLE_LAYER;
  const actor = { ...by, id: by.id };
  // Master / super approver may clear even when a stage's approvers have no login yet: no stage stays open.
  const stages = await ensureStages(tx, target, actor);
  if (stages.length === 0) return SINGLE_LAYER;
  const open = stages.filter((s) => s.status === "PENDING");
  if (open.length === 0) return { final: true, stage: null, next: null, stages: stages.length };
  const superApprover = !!actor.isMaster || (!!open[0].superApproverUserId && actor.id === open[0].superApproverUserId);
  if (!superApprover) {
    if (open.length > 1) {
      throw new AppError(403, "FORBIDDEN", `${open.length} approval stages are still open. Only the super approver can clear them all; use Stage to approve yours.`);
    }
    return recordApproval(tx, actor, target);
  }
  const now = new Date();
  for (const stage of open) {
    const { count } = await tx.documentApproval.updateMany({
      where: { id: stage.id, status: "PENDING" },
      data: { status: "APPROVED", approvedUserIds: stage.approvedUserIds.includes(actor.id) ? stage.approvedUserIds : [...stage.approvedUserIds, actor.id], actedBy: actor.id, comment: target.comment || null, actedAt: now },
    });
    if (count === 0) throw conflict("Someone else acted on this approval at the same time. Reload and try again.");
  }
  const last = open[open.length - 1];
  return { final: true, stage: { stageNo: last.stageNo, name: last.stageName, done: true }, next: null, stages: stages.length };
}

/** Where each document stands in its approval: the stage waiting now, for queue views. */
export interface CurrentStage {
  stageNo: number;
  name: string;
  approvalOrder: string;
  stages: number;
}

/**
 * The stage each pending document waits at (null = single-layer approval). The
 * recorded trail when someone has acted, otherwise the pipeline's first stage
 * that applies to the document. Loads the pipeline once for every document.
 */
export async function currentStages(feature: string, documents: Pick<ApprovalTarget, "documentId" | "amount" | "businessUnitId">[]): Promise<Map<string, CurrentStage | null>> {
  const client = db() as unknown as Tx;
  const stored = await client.documentApproval.findMany({
    where: { feature: { in: featureAliases(feature) }, documentId: { in: documents.map((d) => d.documentId) } },
    orderBy: { stageNo: "asc" },
    select: { documentId: true, ...STAGE_SELECT },
  });
  const byDoc = new Map<string, typeof stored>();
  for (const row of stored) byDoc.set(row.documentId, [...(byDoc.get(row.documentId) ?? []), row]);
  const plan = await pipelineStages(client, feature);
  const result = new Map<string, CurrentStage | null>();
  for (const doc of documents) {
    const trail = byDoc.get(doc.documentId) ?? [];
    // A rejected round starts again from the pipeline.
    const live = trail.some((s) => s.status === "REJECTED") ? [] : trail;
    if (live.length > 0) {
      const current = live.find((s) => s.status === "PENDING") ?? live[live.length - 1];
      result.set(doc.documentId, { stageNo: current.stageNo, name: current.stageName, approvalOrder: current.approvalOrder, stages: live.length });
      continue;
    }
    const planned = plan({ feature, ...doc });
    result.set(doc.documentId, planned.length ? { stageNo: 1, name: planned[0].stageName, approvalOrder: planned[0].approvalOrder, stages: planned.length } : null);
  }
  return result;
}

/** Drops the document's approval progress (e.g. after it is edited), so approval starts over. */
export async function resetApproval(tx: Tx, feature: string, documentId: string): Promise<void> {
  await tx.documentApproval.deleteMany({ where: { feature: { in: featureAliases(feature) }, documentId } });
}

/** One-line note for audit logs: "Stage 1 (Manager) approved; waiting for stage 2 (Finance)." */
export function approvalNote(result: ApprovalResult): string | null {
  if (!result.stage) return null;
  const at = `Stage ${result.stage.stageNo} (${result.stage.name})`;
  if (result.final) return `${at} approved; all ${result.stages} stages done.`;
  if (!result.stage.done) return `${at}: approval recorded, more approvers needed.`;
  return result.next ? `${at} approved; waiting for stage ${result.next.stageNo} (${result.next.name}).` : `${at} approved.`;
}

/**
 * The document's approval stages for a tracking view: the recorded trail once
 * anyone has acted, otherwise the stages the feature's pipeline will apply
 * (all "PENDING"), so the applicant sees who decides before the first decision.
 * Empty when the feature has no pipeline (single-layer approval).
 */
export async function approvalOutlook(target: ApprovalTarget): Promise<ApprovalTrailStage[]> {
  const trail = await approvalTrail(target.feature, target.documentId);
  if (trail.length > 0) return trail;
  const client = db() as unknown as Tx;
  const planned = await stagesFromPipeline(client, target);
  const names = await userNames(client, planned.flatMap((s) => s.approverUserIds));
  return planned.map((s) => ({
    stageNo: s.stageNo,
    name: s.stageName,
    approvalOrder: s.approvalOrder,
    requiredCount: s.requiredCount,
    status: "PENDING",
    approverNames: s.approverUserIds.map((id) => names.get(id) ?? id),
    approvedNames: [],
    actedBy: null,
    actedAt: null,
    comment: null,
  }));
}

/**
 * Users who can act on the document now: the current stage's waiting approvers
 * (and its super approver). Before anyone has acted that is the pipeline's first
 * stage. `null` when the feature has no pipeline, or the stage names no
 * approvers, so whoever holds the page's Approve permission decides.
 * `[]` when the document is no longer waiting.
 */
export async function currentApproverIds(target: ApprovalTarget): Promise<string[] | null> {
  const client = db() as unknown as Tx;
  const stored = await client.documentApproval.findMany({ where: { feature: { in: featureAliases(target.feature) }, documentId: target.documentId }, orderBy: { stageNo: "asc" }, select: STAGE_SELECT });
  // A rejected round starts again from the pipeline.
  const live = stored.some((s) => s.status === "REJECTED") ? [] : stored;
  let stage: Pick<StageRow, "approvalOrder" | "approverUserIds" | "approvedUserIds" | "superApproverUserId">;
  if (live.length > 0) {
    const current = live.find((s) => s.status === "PENDING");
    if (!current) return [];
    stage = current;
  } else {
    const first = (await stagesFromPipeline(client, target))[0];
    if (!first) return null;
    stage = { ...first, approvedUserIds: [] };
  }
  if (stage.approverUserIds.length === 0) return null;
  return waitingOn(stage);
}

/** Who may act on a stage that names its approvers: those whose turn it is, and the super approver. */
export function waitingOn(stage: Pick<StageRow, "approvalOrder" | "approverUserIds" | "approvedUserIds" | "superApproverUserId">): string[] {
  const waiting =
    stage.approvalOrder === "SEQUENTIAL" ? [stage.approverUserIds[stage.approvedUserIds.length]] : stage.approverUserIds.filter((id) => !stage.approvedUserIds.includes(id));
  return [...new Set([...waiting, stage.superApproverUserId].filter((id): id is string => !!id))];
}

/** The stage a pending document waits at and who may act on it (`null` = whoever holds the page's Approve permission). */
export interface WaitingStage {
  approverIds: string[] | null;
  /** Null without a pipeline (single-layer approval). */
  stageName: string | null;
}

/** `currentApproverIds` for many pending documents of one feature, loading its pipeline once. */
export async function waitingStages(feature: string, documents: Pick<ApprovalTarget, "documentId" | "amount" | "businessUnitId">[]): Promise<Map<string, WaitingStage>> {
  const client = db() as unknown as Tx;
  const stored = await client.documentApproval.findMany({
    where: { feature: { in: featureAliases(feature) }, documentId: { in: documents.map((d) => d.documentId) } },
    orderBy: { stageNo: "asc" },
    select: { documentId: true, ...STAGE_SELECT },
  });
  const byDoc = new Map<string, typeof stored>();
  for (const row of stored) byDoc.set(row.documentId, [...(byDoc.get(row.documentId) ?? []), row]);
  const plan = await pipelineStages(client, feature);
  const result = new Map<string, WaitingStage>();
  for (const doc of documents) {
    const trail = byDoc.get(doc.documentId) ?? [];
    // A rejected round starts again from the pipeline.
    const live = trail.some((s) => s.status === "REJECTED") ? [] : trail;
    if (live.length > 0) {
      const current = live.find((s) => s.status === "PENDING");
      result.set(doc.documentId, !current ? { approverIds: [], stageName: null } : { approverIds: current.approverUserIds.length ? waitingOn(current) : null, stageName: current.stageName });
      continue;
    }
    const target = { feature, ...doc };
    const first = plan(target)[0];
    if (!first) {
      result.set(doc.documentId, { approverIds: null, stageName: null });
      continue;
    }
    try {
      // The first decision plans every stage strictly (ensureStages), so check them all.
      plan(target, { strict: true });
      result.set(doc.documentId, { approverIds: first.approverUserIds.length ? waitingOn({ ...first, approvedUserIds: [] }) : null, stageName: first.stageName });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      // Some stage's approvers have no login: only the super approver can act.
      result.set(doc.documentId, { approverIds: first.superApproverUserId ? [first.superApproverUserId] : [], stageName: first.stageName });
    }
  }
  return result;
}

/** The document's stages with approver names, for detail views and the Multilayer Approval page. */
export async function approvalTrail(feature: string, documentId: string): Promise<ApprovalTrailStage[]> {
  const client = db();
  const stages = await client.documentApproval.findMany({ where: { feature: { in: featureAliases(feature) }, documentId }, orderBy: { stageNo: "asc" } });
  const names = await userNames(
    client as unknown as Tx,
    stages.flatMap((s) => [...s.approverUserIds, ...s.approvedUserIds, ...(s.actedBy ? [s.actedBy] : [])]),
  );
  const name = (id: string) => names.get(id) ?? id;
  return stages.map((s) => ({
    stageNo: s.stageNo,
    name: s.stageName,
    approvalOrder: s.approvalOrder,
    requiredCount: s.requiredCount,
    status: s.status,
    approverNames: s.approverUserIds.map(name),
    approvedNames: s.approvedUserIds.map(name),
    actedBy: s.actedBy ? name(s.actedBy) : null,
    actedAt: s.actedAt?.toISOString() ?? null,
    comment: s.comment,
  }));
}
