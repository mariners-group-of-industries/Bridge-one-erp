import type { Actor } from "@/lib/auth/actor";
import { notFound } from "@/lib/api/errors";
import { approvalOutlook, waitingStages, type WaitingStage } from "@/lib/approval/engine";
import { grantsAllow } from "@/lib/permissions/registry";
import { db } from "@/lib/prisma/client";
import { transTypeLabel } from "@/features/accounts/transaction-types";
import { getStorage } from "@/lib/storage";
import { scopedBusinessUnitIds } from "@/features/sales/lib/scope";
import { ADVANCE_APPROVAL_FEATURE } from "@/features/sales/collections/services/collection.service";
import type { ApprovalDocumentDetails, ApprovalDocumentFile } from "../types";

/**
 * What approvers see of a pending journal voucher on the Multilayer Approval page:
 * the voucher with its lines and, for an advance collection's voucher, the collection
 * itself (customer, money, who collected it, its approval stages) and its files.
 */

const money = (value: unknown) => Number(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (value: Date | null | undefined) => (value ? value.toISOString().slice(0, 10) : "");
const fileUrl = (voucherId: string, fileId: string) => `/api/approvals/journal-voucher/${voucherId}/files/${fileId}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const METHOD: Record<string, string> = { CASH: "Cash", BANK: "Bank", CHEQUE: "Cheque", MOBILE_BANKING: "Mobile banking" };

/** Field list without empty values. */
const fields = (pairs: [string, string | null | undefined][]) => pairs.filter((p): p is [string, string] => !!p[1] && p[1].trim() !== "").map(([label, value]) => ({ label, value }));

/**
 * Where each advance collection's pending voucher stands in the "Sales Collection"
 * pipeline (Account Officer → Manager → CEO …), keyed by voucher id. Vouchers of
 * other sources are not in the map.
 */
export async function advanceVoucherStages(vouchers: { id: string; sourceType: string | null; sourceId: string | null }[]): Promise<Map<string, WaitingStage>> {
  const advances = vouchers.filter((v) => v.sourceType === "SALES_COLLECTION" && v.sourceId);
  if (advances.length === 0) return new Map();
  const collections = await db().salesCollection.findMany({ where: { id: { in: advances.map((v) => v.sourceId!) } }, select: { id: true, businessUnitId: true, amount: true } });
  const stages = await waitingStages(
    ADVANCE_APPROVAL_FEATURE,
    collections.map((c) => ({ documentId: c.id, businessUnitId: c.businessUnitId, amount: Number(c.amount) })),
  );
  const out = new Map<string, WaitingStage>();
  for (const v of advances) {
    const stage = stages.get(v.sourceId!);
    if (stage) out.set(v.id, stage);
  }
  return out;
}

/** The actor's turn on a stage: its waiting approvers (or, when it names nobody, anyone who can approve). */
export const isActorsTurn = (actor: Actor, stage: WaitingStage | undefined) => actor.isMaster || !stage || stage.approverIds === null || stage.approverIds.includes(actor.id);

export async function journalVoucherDetails(ids: string[]): Promise<Map<string, ApprovalDocumentDetails>> {
  const out = new Map<string, ApprovalDocumentDetails>();
  if (!ids.length) return out;
  const vouchers = await db().journalVoucher.findMany({
    where: { id: { in: ids } },
    include: {
      lines: { orderBy: { lineNo: "asc" } },
      attachment: { select: { id: true, originalName: true, mimeType: true, size: true } },
    },
  });

  const collectionIds = vouchers.filter((v) => v.sourceType === "SALES_COLLECTION" && v.sourceId).map((v) => v.sourceId!);
  const collections = new Map(
    (
      await db().salesCollection.findMany({
        where: { id: { in: collectionIds } },
        include: {
          customer: { select: { code: true, name: true, phone: true } },
          office: { select: { name: true } },
          cashAccount: { select: { code: true, name: true } },
          salesOrder: { select: { number: true } },
          employee: { select: { employeeCode: true, name: true } },
          attachments: { select: { id: true, originalName: true, mimeType: true, size: true }, orderBy: { createdAt: "asc" } },
        },
      })
    ).map((c) => [c.id, c]),
  );
  // Only real user ids (a system or dev-bypass actor id is not a UUID and would fail the query).
  const creatorIds = [...new Set([...collections.values()].map((c) => c.createdBy).filter((id): id is string => !!id && UUID.test(id)))];
  const creators = new Map((await db().user.findMany({ where: { id: { in: creatorIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));

  // Each advance's stages, loaded together (one by one is slow over the network).
  const outlooks = new Map(
    await Promise.all(
      [...collections.values()].map(async (c) => [c.id, await approvalOutlook({ feature: ADVANCE_APPROVAL_FEATURE, documentId: c.id, businessUnitId: c.businessUnitId, amount: Number(c.amount) })] as const),
    ),
  );

  for (const v of vouchers) {
    const lines =v.lines.map((l) => ({ account: [l.accountCode, l.accountName].filter(Boolean).join(" - "), partner: l.partnerName, narration: l.narration, debit: Number(l.debit), credit: Number(l.credit) }));
    const files: ApprovalDocumentFile[] = [];
    if (v.attachment) files.push({ id: v.attachment.id, name: v.attachment.originalName, size: v.attachment.size, mimeType: v.attachment.mimeType, url: fileUrl(v.id, v.attachment.id) });

    const c = v.sourceId ? collections.get(v.sourceId) : undefined;
    // The Journal Voucher approval list's columns (as in Managerium).
    const voucher = {
      number: v.voucherNumber,
      createdAt: v.createdAt.toISOString(),
      transactionDate: v.transactionDate.toISOString(),
      officeId: v.officeId,
      officeName: v.officeName ?? c?.office?.name ?? null,
      transType: c ? (c.voucherType === "CASH_RECEIVE" ? "Cash Receive Voucher" : "Bank Receive Voucher") : transTypeLabel(v.transType, v.journalType),
      narration: v.narration,
      createdBy: (c?.createdBy ? creators.get(c.createdBy) : null) ?? v.preparedBy ?? (v.createdBy && !UUID.test(v.createdBy) ? v.createdBy : null),
      debit: Number(v.totalDebit),
      credit: Number(v.totalCredit),
    };
    if (v.sourceType === "SALES_COLLECTION" && c) {
      for (const f of c.attachments) files.push({ id: f.id, name: f.originalName, size: f.size, mimeType: f.mimeType, url: fileUrl(v.id, f.id) });
      const stages = outlooks.get(c.id) ?? [];
      out.set(v.id, {
        voucher,
        heading: `Advance collection ${c.number}`,
        fields: fields([
          ["Customer", `${c.customer.code} — ${c.customer.name}`],
          ["Customer mobile", c.customer.phone],
          ["Amount", `৳ ${money(c.amount)}`],
          ["Adjusted at once", Number(c.adjustmentAmount) ? `৳ ${money(c.adjustmentAmount)}` : null],
          ["Collection date", day(c.collectionDate)],
          ["Voucher type", c.voucherType === "BANK_RECEIVE" ? "Bank receive" : c.voucherType === "CASH_RECEIVE" ? "Cash receive" : c.voucherType],
          ["Method", METHOD[c.method] ?? c.method],
          ["Received into", c.cashAccount ? `${c.cashAccount.code} ${c.cashAccount.name}` : null],
          ["Bank", c.bankName],
          ["Money receipt no", c.moneyReceiptNo],
          ["Reference", c.reference],
          ["Sales order", c.salesOrder?.number],
          ["Collected by", c.employee ? `${c.employee.employeeCode} — ${c.employee.name}` : null],
          ["Office", c.office?.name],
          ["Project", c.project],
          ["Narration", c.narration],
          ["Cash remarks", c.cashRemarks],
          ["Remarks", c.remarks],
          ["Entered by", c.createdBy ? (creators.get(c.createdBy) ?? null) : null],
          ["Entered at", c.createdAt.toISOString().replace("T", " ").slice(0, 16)],
          ["Voucher", `${v.voucherNumber} (${day(v.transactionDate)})`],
        ]),
        lines,
        stages: stages.map((s) => ({ stageNo: s.stageNo, name: s.name, status: s.status, approvers: s.approverNames, actedBy: s.actedBy, actedAt: s.actedAt, comment: s.comment })),
        files,
      });
      continue;
    }

    out.set(v.id, {
      voucher,
      heading: `Journal voucher ${v.voucherNumber}`,
      fields: fields([
        ["Date", day(v.transactionDate)],
        ["Office", v.officeName],
        ["Type", [v.journalType, v.transType].filter(Boolean).join(" · ")],
        ["Amount", `৳ ${money(v.totalDebit)}`],
        ["Reference", v.referenceNumber],
        ["Employee", v.employeeName],
        ["Project", v.projectName],
        ["Narration", v.narration],
        ["Prepared by", v.preparedBy ?? v.createdBy],
      ]),
      lines,
      stages: [],
      files,
    });
  }
  return out;
}

/**
 * A file of a journal voucher shown to its approvers: the voucher's own attachment or,
 * for an advance collection's voucher, one of the collection's files. The approver must
 * be able to open the Journal page and the voucher must belong to their business units.
 */
export async function readVoucherFile(actor: Actor, voucherId: string, fileId: string) {
  if (!(actor.isMaster || !actor.grants || grantsAllow(actor.grants, "/accounts/journal", "view"))) throw notFound("File");
  const units = await scopedBusinessUnitIds(actor);
  const officeIds = (await db().office.findMany({ where: { businessUnitId: { in: units } }, select: { id: true } })).map((o) => o.id);
  const voucher = await db().journalVoucher.findFirst({ where: { id: voucherId, officeId: { in: officeIds } }, select: { attachmentId: true, sourceType: true, sourceId: true } });
  if (!voucher) throw notFound("File");

  let file: { storageKey: string; originalName: string; mimeType: string } | null = null;
  if (voucher.attachmentId === fileId) {
    file = await db().accountsAttachment.findUnique({ where: { id: fileId }, select: { storageKey: true, originalName: true, mimeType: true } });
  } else if (voucher.sourceType === "SALES_COLLECTION" && voucher.sourceId) {
    file = await db().salesCollectionAttachment.findFirst({ where: { id: fileId, collectionId: voucher.sourceId }, select: { storageKey: true, originalName: true, mimeType: true } });
  }
  if (!file) throw notFound("File");
  const bytes = await getStorage().get(file.storageKey);
  if (!bytes) throw notFound("File");
  return { bytes, mimeType: file.mimeType, originalName: file.originalName };
}
