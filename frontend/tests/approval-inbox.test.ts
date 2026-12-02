import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});
import { approvalInbox } from "@/features/approvals/server/inbox.service";
import { createBusinessUnit } from "@/features/configuration/business-config/company-profile/server/business-unit.service";
import { saveCompany } from "@/features/configuration/business-config/company-profile/server/company.service";
import { createOffice } from "@/features/configuration/business-config/company-profile/server/office.service";
import { myNotifications } from "@/features/ess/server/ess.service";
import { recordApproval } from "@/lib/approval/engine";
import type { Actor } from "@/lib/auth/actor";
import { grantsFromList } from "@/lib/permissions/registry";
import { adminActor, businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

let unitId: string;
let officeId: string;
let requisitionId: string;
let buyer: Actor; // approves purchase
let buyer2: Actor; // approves purchase
let viewer: Actor; // sees purchase, approves nothing
let seller: Actor; // approves sales orders
let master: Actor;

const PURCHASE = ["purchase.requisitions.view", "purchase.requisitions.approve"];

/** A login with these permissions, stored as ERP Access overrides too. */
async function login(name: string, phone: string, keys: string[], isMaster = false): Promise<Actor> {
  const user = await testPrisma().user.create({
    data: {
      name,
      phone,
      passwordHash: "x",
      erpAccess: true,
      isMaster,
      permissionOverrides: {
        create: keys.map((key) => {
          const parts = key.split(".");
          return { activityKey: `/${parts.slice(0, -1).join("/")}`, action: parts.at(-1)!, effect: "ALLOW" as const };
        }),
      },
    },
  });
  return { ...adminActor, id: user.id, name, isMaster, via: "session", grants: grantsFromList(isMaster ? ["*"] : keys) };
}

/** A Purchase Requisition pipeline: one stage per entry, each with its approvers. */
async function pipeline(stages: { approvers: { userId: string; businessUnitId?: string }[]; min?: number; max?: number; order?: string }[], superApproverUserId?: string) {
  await testPrisma().approvalPipeline.create({
    data: {
      name: "PR",
      module: "Purchase",
      feature: "Purchase Requisition",
      superApproverUserId,
      stages: {
        create: stages.map((s, i) => ({
          stageNo: i + 1,
          name: `Stage ${i + 1}`,
          approvalOrder: s.order ?? "ANY",
          requiredCount: s.order === "SEQUENTIAL" ? s.approvers.length : 1,
          allowThreshold: s.min !== undefined,
          thresholdMin: s.min,
          thresholdMax: s.max,
          approvers: { create: s.approvers.map((a, sortOrder) => ({ ...a, sortOrder, userType: "USER", authorizationType: "APPROVAL" })) },
        })),
      },
    },
  });
}

const requisitionsOf = async (actor: Actor) => (await approvalInbox(actor)).items.filter((i) => i.categoryId === "purchase-requisition").map((i) => i.reference);

beforeAll(async () => {
  await startTestDb();
});
afterAll(stopTestDb);
beforeEach(async () => {
  await resetTestDb();
  await saveCompany(adminActor, companyInput);
  unitId = (await createBusinessUnit(adminActor, businessUnitInput)).id;
  officeId = (await createOffice(adminActor, unitId, officeInput)).id;
  buyer = await login("Buyer", "01700000001", PURCHASE);
  buyer2 = await login("Second Buyer", "01700000002", PURCHASE);
  viewer = await login("Viewer", "01700000003", ["purchase.requisitions.view"]);
  seller = await login("Seller", "01700000004", ["sales.orders.view", "sales.orders.approve"]);
  master = await login("Master", "01700000005", [], true);
  const day = new Date("2026-12-01T00:00:00Z");
  requisitionId = (
    await testPrisma().purchaseRequisition.create({
      data: { businessUnitId: unitId, officeId, number: "PR-1", department: "Store", requestedBy: "Someone", requisitionDate: day, requiredDate: day, totalEstimated: 5000 },
    })
  ).id;
});

describe("Approval notifications by module", () => {
  it("without a pipeline, reach only logins that may approve in that module", async () => {
    expect(await approvalInbox(buyer)).toMatchObject({ total: 1, modules: [{ module: "Purchase", count: 1, categories: [{ id: "purchase-requisition", href: "/purchase/requisitions", count: 1 }] }] });
    expect(await requisitionsOf(buyer2)).toEqual(["PR-1"]);
    expect((await approvalInbox(viewer)).total).toBe(0);
    expect((await approvalInbox(seller)).total).toBe(0);
    // The master account is only asked when nobody else can decide.
    expect((await approvalInbox(master)).total).toBe(0);
    await testPrisma().user.updateMany({ where: { id: { in: [buyer.id, buyer2.id] } }, data: { isActive: false } });
    expect(await requisitionsOf(master)).toEqual(["PR-1"]);
  });

  it("with a pipeline, follow the stage's approvers and the super approver", async () => {
    await pipeline([{ approvers: [{ userId: buyer.id }] }, { approvers: [{ userId: buyer2.id }] }], master.id);
    expect((await approvalInbox(buyer)).items[0]).toMatchObject({ reference: "PR-1", stage: "Stage 1" });
    expect(await requisitionsOf(buyer2)).toEqual([]);
    expect(await requisitionsOf(master)).toEqual(["PR-1"]);

    await testPrisma().$transaction((tx) => recordApproval(tx, buyer, { feature: "Purchase Requisition", documentId: requisitionId, businessUnitId: unitId, amount: 5000 }));
    expect(await requisitionsOf(buyer)).toEqual([]);
    expect((await approvalInbox(buyer2)).items[0]).toMatchObject({ stage: "Stage 2" });

    // Decided: gone for everyone.
    await testPrisma().purchaseRequisition.update({ where: { id: requisitionId }, data: { status: "APPROVED" } });
    expect(await requisitionsOf(buyer2)).toEqual([]);
  });

  it("does not ask a named approver whose ERP Access has no Approve on the page", async () => {
    await pipeline([{ approvers: [{ userId: viewer.id }] }]);
    expect((await approvalInbox(viewer)).total).toBe(0);
    expect(await requisitionsOf(buyer)).toEqual([]);
  });

  it("asks sequential approvers in turn", async () => {
    await pipeline([{ order: "SEQUENTIAL", approvers: [{ userId: buyer2.id }, { userId: buyer.id }] }]);
    expect(await requisitionsOf(buyer2)).toEqual(["PR-1"]);
    expect(await requisitionsOf(buyer)).toEqual([]);
  });

  it("uses the document's amount and business unit to pick the approvers", async () => {
    const other = await createBusinessUnit(adminActor, { ...businessUnitInput, name: "Other Unit" });
    await pipeline([
      { min: 100000, approvers: [{ userId: buyer.id }] },
      { min: 0, max: 99999, approvers: [{ userId: buyer2.id, businessUnitId: unitId }, { userId: buyer.id, businessUnitId: other.id }] },
    ]);
    expect(await requisitionsOf(buyer)).toEqual([]);
    expect(await requisitionsOf(buyer2)).toEqual(["PR-1"]);
  });

  it("come with the personal notifications", async () => {
    expect((await myNotifications(buyer)).approvals).toMatchObject({ total: 1, modules: [{ module: "Purchase" }] });
    expect((await myNotifications(seller)).approvals.total).toBe(0);
  });

  it("read every document type without error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await approvalInbox(master);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
