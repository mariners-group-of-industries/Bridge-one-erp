import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPipeline } from "@/features/configuration/security/approval/server/approval.service";
import { postPendingDocuments } from "@/lib/accounting/posting.service";
import { approveAdvance, decideAdvance, updateAdvance, cancelCollection, createAdvanceVoucher, createCollection, getCollection, listCollections, listLedger, rejectAdvance } from "@/features/sales/collections/services/collection.service";
import { createCustomer } from "@/features/sales/masters/services/masters.service";
import { getApprovalSummary, getPendingDocuments, SOURCES } from "@/features/approvals/server/summary.service";
import { readVoucherFile } from "@/features/approvals/server/voucher-details.service";
import { approvalInbox } from "@/features/approvals/server/inbox.service";
import { addCollectionAttachment } from "@/features/sales/collections/services/collection-attachment.service";
import type { Actor } from "@/lib/auth/actor";
import { setStorage } from "@/lib/storage";
import { adminActor, businessUnitInput, companyInput, MemoryStorage, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb } from "./helpers/test-db";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});

const TODAY = "2026-12-07";
const dsm: Actor = { ...adminActor, id: "test-dsm", isMaster: false, permissions: new Set(["sales:read", "sales:write"]) };

describe("advance collection approval (Account Officer → Manager → CEO)", () => {
  let prisma: PrismaClient;
  let unitId: string;
  let officeId: string;
  let customerId: string;
  let officer: Actor;
  let manager: Actor;
  let ceo: Actor;
  let bankId: string;
  let receivableId: string;

  const advance = (amount = 20000) => createCollection(dsm, { kind: "ADVANCE", officeId, customerId, collectionDate: TODAY, method: "BANK", amount });
  /** The customer's ledger (negative = we owe them: an advance). Undefined when nothing counts. */
  const ledger = async () => (await listLedger(adminActor, { asOf: TODAY }))[0];

  beforeAll(async () => {
    prisma = await startTestDb();
  });
  afterAll(stopTestDb);

  beforeEach(async () => {
    await resetTestDb();
    const companyId = (await prisma.company.create({ data: companyInput })).id;
    unitId = (await prisma.businessUnit.create({ data: { ...businessUnitInput, companyId } })).id;
    officeId = (await prisma.office.create({ data: { ...officeInput, businessUnitId: unitId } })).id;
    customerId = (await createCustomer(adminActor, { businessUnitId: unitId, name: "Test_Customer", creditDays: 7 })).id;
    // Posting Setup: an advance's voucher needs the bank / cash and receivable roles.
    const account = (code: string, name: string) => prisma.account.create({ data: { code, name, accountType: "ASSET", accountSubtype: name, normalBalance: "DEBIT" } });
    bankId = (await account("1020", "Bank")).id;
    receivableId = (await account("1100", "Trade Receivable")).id;
    await prisma.postingAccount.createMany({ data: [{ key: "BANK", accountId: bankId }, { key: "CASH", accountId: bankId }, { key: "RECEIVABLE", accountId: receivableId }] });
    const user = async (name: string, phone: string) => (await prisma.user.create({ data: { name, phone, passwordHash: "x" } })).id;
    const as = (id: string): Actor => ({ ...adminActor, id, isMaster: false });
    officer = as(await user("Account Officer", "01700000011"));
    manager = as(await user("Manager", "01700000012"));
    ceo = as(await user("CEO", "01700000013"));
    const superId = await user("Super", "01700000014");
    const approver = (approverId: string) => ({ userType: "USER" as const, businessUnitId: "", approverId, authorizationType: "APPROVAL" as const });
    await createPipeline(adminActor, {
      name: "Sales Collection Approval",
      feature: "Sales Collection",
      userType: "USER",
      superApproverId: superId,
      remarks: "",
      stages: [
        { name: "Account Officer", approvalOrder: "ANY", requiredCount: 1, approvers: [approver(officer.id)] },
        { name: "Manager", approvalOrder: "ANY", requiredCount: 1, approvers: [approver(manager.id)] },
        { name: "CEO", approvalOrder: "ANY", requiredCount: 1, approvers: [approver(ceo.id)] },
      ],
    });
  });

  it("waits through every stage and credits the customer's ledger only after the last one", async () => {
    const saved = await advance();
    expect(saved).toMatchObject({ status: "DRAFT", canDecide: false });
    expect(saved.approval.map((s) => [s.name, s.status])).toEqual([
      ["Account Officer", "PENDING"],
      ["Manager", "PENDING"],
      ["CEO", "PENDING"],
    ]);
    // Not in the ledger yet, but listed as waiting.
    expect(await ledger()).toBeUndefined();
    expect((await listCollections(adminActor, { kind: "ADVANCE" })).rows[0]).toMatchObject({ status: "DRAFT", waitingStage: "Account Officer" });

    // The manager cannot act before the account officer.
    await expect(approveAdvance(manager, saved.id, { version: saved.updatedAt })).rejects.toThrow();
    expect(await getCollection(officer, saved.id)).toMatchObject({ canDecide: true });

    let step = await approveAdvance(officer, saved.id, { version: saved.updatedAt, remarks: "Bank slip checked" });
    expect(step).toMatchObject({ status: "DRAFT" });
    expect((await listCollections(adminActor, { kind: "ADVANCE" })).rows[0]).toMatchObject({ waitingStage: "Manager" });
    // A stale version is refused.
    await expect(approveAdvance(manager, saved.id, { version: saved.updatedAt })).rejects.toMatchObject({ status: 409 });
    step = await approveAdvance(manager, saved.id, { version: step.updatedAt });
    expect(step.status).toBe("DRAFT");
    expect(await ledger()).toBeUndefined();

    step = await approveAdvance(ceo, saved.id, { version: step.updatedAt });
    expect(step).toMatchObject({ status: "SUBMITTED", canDecide: false });
    expect(step.approval.map((s) => s.status)).toEqual(["APPROVED", "APPROVED", "APPROVED"]);
    expect(await ledger()).toMatchObject({ customerName: "Test_Customer", ledger: -20000 });
  });

  it("lets the master account clear the stage it is at", async () => {
    const saved = await advance(5000);
    let step = await approveAdvance(officer, saved.id, { version: saved.updatedAt });
    step = await approveAdvance(manager, saved.id, { version: step.updatedAt });
    step = await approveAdvance({ ...adminActor, id: "master", isMaster: true }, saved.id, { version: step.updatedAt });
    expect(step.status).toBe("SUBMITTED");
    expect(await ledger()).toMatchObject({ ledger: -5000 });
  });

  it("rejects with a reason: cancelled, never in the ledger", async () => {
    const saved = await advance();
    const step = await approveAdvance(officer, saved.id, { version: saved.updatedAt });
    await expect(rejectAdvance(manager, saved.id, { version: step.updatedAt, reason: "" })).rejects.toThrow(/why it is rejected/);
    const rejected = await rejectAdvance(manager, saved.id, { version: step.updatedAt, reason: "Money not in bank" });
    expect(rejected).toMatchObject({ status: "CANCELLED", cancelReason: "Rejected: Money not in bank", canDecide: false });
    expect(await ledger()).toBeUndefined();
    expect((await listCollections(adminActor, { kind: "ADVANCE", cancelled: "true" })).rows).toHaveLength(1);
    // A pending or rejected advance cannot be cancelled again.
    await expect(cancelCollection(adminActor, saved.id, { version: rejected.updatedAt, reason: "x" })).rejects.toMatchObject({ status: 409 });
  });

  it("applies to the Advance voucher too", async () => {
    const cash = await prisma.account.create({ data: { code: "1010", name: "Cash in Hand", accountType: "ASSET", accountSubtype: "Cash", normalBalance: "DEBIT" } });
    // Without the receivable role the voucher cannot be made: the save stops rather than hide the advance.
    await prisma.postingAccount.delete({ where: { key: "RECEIVABLE" } });
    const employee = (await prisma.employee.create({ data: { officeId, employeeCode: "E-X", name: "X", joiningDate: new Date("2024-01-01") } })).id;
    await expect(createAdvanceVoucher(dsm, { officeId, collectionDate: TODAY, employeeId: employee, voucherType: "BANK_RECEIVE" as const, cashAccountId: cash.id, rows: [{ customerId, amount: 10 }] })).rejects.toThrow(/Posting Setup/);
    await prisma.postingAccount.create({ data: { key: "RECEIVABLE", accountId: receivableId } });
    const employeeId = (await prisma.employee.create({ data: { officeId, employeeCode: "E-DSM", name: "DSM", joiningDate: new Date("2024-01-01") } })).id;
    const saved = await createAdvanceVoucher(dsm, { officeId, collectionDate: TODAY, employeeId, voucherType: "BANK_RECEIVE" as const, cashAccountId: cash.id, rows: [{ customerId, amount: 1000 }] });
    expect(saved[0].status).toBe("DRAFT");
    // Approved from Multilayer Approval › Journal Voucher (no separate tile).
    expect(SOURCES.some((s) => s.id === "sales-collection")).toBe(false);
  });

  it("puts a pending voucher in the Journal Voucher queue; the last approval posts it", async () => {
    const bank = { id: bankId };
    const receivable = { id: receivableId };

    const saved = await advance(20000);
    const voucher = () => prisma.journalVoucher.findUnique({ where: { sourceType_sourceId: { sourceType: "SALES_COLLECTION", sourceId: saved.id } }, include: { lines: true } });
    expect(await voucher()).toMatchObject({ status: "PENDING", officeId, referenceNumber: saved.number, totalDebit: expect.anything(), postedAt: null });
    const queue = SOURCES.find((s) => s.id === "journal-voucher")!;
    expect((await queue.oldest([unitId], 5, adminActor))[0].reference).toContain(`Advance ${saved.number}`);
    // Balances do not move and the sweep leaves it alone while it waits.
    await postPendingDocuments();
    expect(Number((await prisma.account.findUniqueOrThrow({ where: { id: bank.id } })).currentBalance)).toBe(0);
    expect(await prisma.journalVoucher.count()).toBe(1);

    await decideAdvance(officer, saved.id, "approve", null);
    await decideAdvance(manager, saved.id, "approve", null);
    expect((await voucher())!.status).toBe("PENDING");
    await decideAdvance(ceo, saved.id, "approve", "OK");
    expect(await voucher()).toMatchObject({ status: "POSTED", approvedBy: expect.any(String) });
    expect(Number((await prisma.account.findUniqueOrThrow({ where: { id: bank.id } })).currentBalance)).toBe(20000);
    expect(Number((await prisma.account.findUniqueOrThrow({ where: { id: receivable.id } })).currentBalance)).toBe(-20000);
    expect(await ledger()).toMatchObject({ ledger: -20000 });

    // A rejected advance drops its voucher; nothing is reversed later.
    const other = await advance(500);
    await decideAdvance(officer, other.id, "reject", "Slip missing");
    expect(await prisma.journalVoucher.findUnique({ where: { sourceType_sourceId: { sourceType: "SALES_COLLECTION", sourceId: other.id } } })).toBeNull();
    await postPendingDocuments();
    expect(await prisma.journalVoucher.count()).toBe(1);
  });

  it("shows the approver the advance in full, with its files, in the Journal Voucher queue", async () => {
    setStorage(new MemoryStorage());
    const saved = await advance(20000);
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]);
    const file = await addCollectionAttachment(dsm, saved.id, { name: "bank slip.pdf", type: "application/pdf", size: pdf.byteLength, bytes: pdf });

    const list = await getPendingDocuments(adminActor, "journal-voucher");
    const details = list.documents[0].details!;
    expect(details.fields).toEqual(expect.arrayContaining([{ label: "Customer", value: expect.stringContaining("Test_Customer") }]));
    expect(details.lines.reduce((sum, l) => sum + l.debit, 0)).toBe(20000);
    expect(details.stages.map((s) => [s.name, s.status])).toEqual([
      ["Account Officer", "PENDING"],
      ["Manager", "PENDING"],
      ["CEO", "PENDING"],
    ]);
    expect(details.files).toEqual([expect.objectContaining({ id: file.id, name: "bank slip.pdf", mimeType: "application/pdf" })]);

    const voucherId = list.documents[0].id;
    expect((await readVoucherFile(adminActor, voucherId, file.id)).bytes).toEqual(pdf);
    // Another document's file id is refused, as is a user without the journal grant.
    await expect(readVoucherFile(adminActor, voucherId, "00000000-0000-0000-0000-000000000000")).rejects.toMatchObject({ status: 404 });
    await expect(readVoucherFile({ ...dsm, grants: { all: false, keys: new Set<string>() } }, voucherId, file.id)).rejects.toThrow();
  });

  it("lists the advance only to the approver whose turn it is: Account Officer → Manager → CEO", async () => {
    const saved = await advance(20000);
    const sees = async (who: Actor) => {
      const listed = (await getPendingDocuments(who, "journal-voucher")).documents.length === 1;
      // The tile's count follows the list: no "1" on a stage that is not theirs yet.
      const tile = (await getApprovalSummary(who)).categories.find((c) => c.id === "journal-voucher")!;
      expect(tile.pending).toBe(listed ? 1 : 0);
      return listed;
    };
    const queue = async () => [await sees(officer), await sees(manager), await sees(ceo)];
    // The bell (approval inbox) needs the Journal page's View + Approve.
    const inbox = (who: Actor) => approvalInbox({ ...who, grants: { all: true, keys: new Set<string>() } });

    expect(await queue()).toEqual([true, false, false]);
    expect((await inbox(officer)).items.map((i) => i.stage)).toEqual(["Account Officer"]);
    expect((await inbox(manager)).total).toBe(0);

    let step = await approveAdvance(officer, saved.id, { version: saved.updatedAt });
    expect(await queue()).toEqual([false, true, false]);
    // Once approved it leaves the Account Officer's list (as in Managerium).
    expect((await inbox(officer)).total).toBe(0);
    expect((await inbox(manager)).items.map((i) => i.stage)).toEqual(["Manager"]);

    step = await approveAdvance(manager, saved.id, { version: step.updatedAt });
    expect(await queue()).toEqual([false, false, true]);

    await approveAdvance(ceo, saved.id, { version: step.updatedAt });
    expect(await queue()).toEqual([false, false, false]);
    expect(await ledger()).toMatchObject({ ledger: -20000 });

    // A rejected advance leaves the list too.
    const other = await advance(500);
    expect(await sees(officer)).toBe(true);
    await decideAdvance(officer, other.id, "reject", "Slip missing");
    expect(await queue()).toEqual([false, false, false]);
  });

  it("lets its creator edit an advance until the first approval", async () => {
    const saved = await advance(20000);
    const voucher = (id: string) => prisma.journalVoucher.findUnique({ where: { sourceType_sourceId: { sourceType: "SALES_COLLECTION", sourceId: id } } });
    expect((await getCollection(dsm, saved.id)).canModify).toBe(true);
    // Nobody else (but the master account).
    expect((await getCollection(officer, saved.id)).canModify).toBe(false);
    expect((await listCollections(dsm, { kind: "ADVANCE" })).rows[0].canModify).toBe(true);

    const employeeId = (await prisma.employee.create({ data: { officeId, employeeCode: "E-1", name: "DSM", joiningDate: new Date("2024-01-01") } })).id;
    const edit = (version: string, amount: number) => ({ version, collectionDate: TODAY, employeeId, voucherType: "BANK_RECEIVE", cashAccountId: bankId, customerId, amount, remarks: "Slip 42" });
    await expect(updateAdvance(officer, saved.id, edit(saved.updatedAt, 1))).rejects.toMatchObject({ status: 403 });
    const edited = await updateAdvance(dsm, saved.id, edit(saved.updatedAt, 18000));
    expect(edited).toMatchObject({ amount: 18000, number: saved.number, status: "DRAFT", remarks: "Slip 42" });
    expect(Number((await voucher(saved.id))!.totalDebit)).toBe(18000);

    // After the Account Officer approves, it is locked.
    const step = await approveAdvance(officer, saved.id, { version: edited.updatedAt });
    expect((await getCollection(dsm, saved.id)).canModify).toBe(false);
    await expect(updateAdvance(dsm, saved.id, edit(step.updatedAt, 1))).rejects.toMatchObject({ status: 409 });

    // A stale page is refused.
    const other = await advance(500);
    await expect(updateAdvance(dsm, other.id, edit("2000-01-01T00:00:00.000Z", 600))).rejects.toMatchObject({ status: 409 });
  });

  it("starts the approval over when an advance is edited", async () => {
    const saved = await advance(20000);
    const employeeId = (await prisma.employee.create({ data: { officeId, employeeCode: "E-2", name: "DSM", joiningDate: new Date("2024-01-01") } })).id;
    const edited = await updateAdvance(dsm, saved.id, { version: saved.updatedAt, collectionDate: TODAY, employeeId, voucherType: "CASH_RECEIVE", cashAccountId: bankId, customerId, amount: 900 });
    expect(edited.approval.map((s) => s.status)).toEqual(["PENDING", "PENDING", "PENDING"]);
    let step = await approveAdvance(officer, saved.id, { version: edited.updatedAt });
    step = await approveAdvance(manager, saved.id, { version: step.updatedAt });
    step = await approveAdvance(ceo, saved.id, { version: step.updatedAt });
    expect(step.status).toBe("SUBMITTED");
    expect(await ledger()).toMatchObject({ ledger: -900 });
  });

  it("counts at once when no Sales Collection pipeline applies", async () => {
    await prisma.approvalPipeline.deleteMany({});
    const saved = await advance(700);
    expect(saved).toMatchObject({ status: "SUBMITTED", approval: [] });
    expect(await ledger()).toMatchObject({ ledger: -700 });
  });
});
