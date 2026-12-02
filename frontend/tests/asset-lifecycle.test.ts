import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Actor } from "@/lib/auth/actor";

const defaultAssetActor: Actor = {
  id: "asset-test-admin",
  name: "Asset Admin",
  role: "ADMINISTRATOR",
  isMaster: true,
  permissions: new Set(["purchase:read", "purchase:write", "configuration:read", "configuration:write"]),
  companyScope: "ALL",
};

let currentActor: Actor = defaultAssetActor;

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});

vi.mock("@/lib/auth/actor", () => ({
  requireActor: vi.fn(async () => currentActor),
}));

import { POST as createCategory } from "@/app/api/assets/categories/route";
import { POST as createLocation } from "@/app/api/assets/locations/route";
import { GET as listRequisitions, POST as createRequisition, PATCH as updateRequisition } from "@/app/api/assets/requisitions/route";
import { POST as approveRequisition } from "@/app/api/assets/requisitions/[id]/approve/route";
import { GET as listPurchaseOrders, POST as createPurchaseOrder } from "@/app/api/assets/purchase-orders/route";
import { POST as approvePurchaseOrder } from "@/app/api/assets/purchase-orders/[id]/approve/route";
import { POST as rejectPurchaseOrder } from "@/app/api/assets/purchase-orders/[id]/reject/route";
import { POST as receivePurchaseOrder } from "@/app/api/assets/purchase-orders/[id]/receive/route";
import { GET as listAssets, POST as createAsset } from "@/app/api/assets/registry/route";
import { GET as getAssetDetail } from "@/app/api/assets/registry/[id]/route";
import { GET as listAssignments, POST as assignAsset } from "@/app/api/assets/allocations/route";
import { POST as createTransfer, PATCH as updateTransfer } from "@/app/api/assets/transfers/route";
import { POST as createAudit, PATCH as patchAudit } from "@/app/api/assets/audit/route";
import { POST as createMaintenance, PATCH as patchMaintenance } from "@/app/api/assets/maintenance/route";
import { POST as createWarranty } from "@/app/api/assets/warranty-insurance/route";
import { POST as createCap, PATCH as patchCap } from "@/app/api/assets/capitalization/route";
import { POST as postDep } from "@/app/api/assets/depreciation/route";
import { POST as createVal, PATCH as patchVal } from "@/app/api/assets/revaluation/route";
import { POST as createDisposal, PATCH as patchDisposal } from "@/app/api/assets/disposal/route";
import { getApprovalSummary, getPendingDocuments } from "@/features/approvals/server/summary.service";
import { createPipeline } from "@/features/configuration/security/approval/server/approval.service";
import { businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

const req = (url: string, method = "GET", body?: Record<string, unknown>) =>
  new NextRequest(`http://localhost:3000${url}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });

const json = async <T,>(res: Response): Promise<T> => {
  const payload = (await res.json()) as { data?: T; error?: { message: string } };
  if (!res.ok) throw new Error(payload.error?.message || `HTTP ${res.status}`);
  return payload.data as T;
};

let officeId = "";

beforeAll(async () => {
  await startTestDb();
});
afterAll(async () => {
  await stopTestDb();
});
beforeEach(async () => {
  currentActor = defaultAssetActor;
  await resetTestDb();
  const prisma = testPrisma();
  const company = await prisma.company.create({ data: companyInput });
  const unit = await prisma.businessUnit.create({ data: { ...businessUnitInput, companyId: company.id } });
  officeId = (await prisma.office.create({ data: { ...officeInput, businessUnitId: unit.id } })).id;
});

describe("Asset Management end-to-end connected lifecycle", () => {
  it("connects category, location, requisition, registry, allocation, transfer, audit, maintenance, warranty, financials, and disposal", async () => {
    // 1. Category & Location
    const cat = await json<{ id: string }>(
      await createCategory(req("/api/assets/categories", "POST", { code: "IT", name: "IT Equipment", depreciationMethod: "STRAIGHT_LINE", usefulLifeYears: 5, depreciationRate: 20, salvagePercent: 5 }), {} as never)
    );
    const loc = await json<{ id: string }>(
      await createLocation(req("/api/assets/locations", "POST", { code: "HQ-IT", name: "IT Room", officeId }), {} as never)
    );

    // 2. Requisition -> Approve -> Register Asset (auto-fulfills requisition)
    const req1 = await json<{ id: string; stockAvailable: boolean; status: string }>(
      await createRequisition(req("/api/assets/requisitions", "POST", { requestedByName: "Rahim", department: "IT", categoryId: cat.id, itemName: "Dell Latitude 5440", estimatedBudget: 100000 }), {} as never)
    );
    expect(req1.stockAvailable).toBe(false);
    await json(await updateRequisition(req("/api/assets/requisitions", "PATCH", { id: req1.id, status: "APPROVED" }), {} as never));

    const asset = await json<{ id: string; assetTag: string; netBookValue: number }>(
      await createAsset(req("/api/assets/registry", "POST", { assetName: "Dell Latitude 5440", categoryId: cat.id, officeId, locationId: loc.id, purchaseCost: 100000, salvageValue: 5000, usefulLifeYears: 5, requisitionId: req1.id }), {} as never)
    );
    expect(asset.assetTag).toMatch(/^IT-\d{4}\d{4}00001$/);

    const reqsAfterReg = await json<{ id: string; status: string }[]>(await listRequisitions(req("/api/assets/requisitions"), {} as never));
    expect(reqsAfterReg.find((r) => r.id === req1.id)?.status).toBe("FULFILLED");

    // 3. Requisition 2 sees stock available -> Allocate fulfills it
    const req2 = await json<{ id: string; stockAvailable: boolean }>(
      await createRequisition(req("/api/assets/requisitions", "POST", { requestedByName: "Karim", department: "Accounts", categoryId: cat.id, itemName: "Laptop" }), {} as never)
    );
    expect(req2.stockAvailable).toBe(true);

    await json(
      await assignAsset(req("/api/assets/allocations", "POST", { assetId: asset.id, employeeName: "Karim", department: "Accounts", locationId: loc.id, requisitionId: req2.id }), {} as never)
    );

    const reqsAfterAlloc = await json<{ id: string; status: string }[]>(await listRequisitions(req("/api/assets/requisitions"), {} as never));
    expect(reqsAfterAlloc.find((r) => r.id === req2.id)?.status).toBe("FULFILLED");

    // 4. Transfer from Karim -> Nadia updates active assignments cleanly
    const trf = await json<{ id: string }>(
      await createTransfer(req("/api/assets/transfers", "POST", { assetId: asset.id, transferType: "EMPLOYEE_TO_EMPLOYEE", toEmployeeName: "Nadia", toDepartment: "Finance", status: "IN_TRANSIT" }), {} as never)
    );
    await json(await updateTransfer(req("/api/assets/transfers", "PATCH", { id: trf.id, status: "COMPLETED" }), {} as never));

    const activeAssignments = await json<{ employeeName: string; status: string }[]>(
      await listAssignments(req("/api/assets/allocations?status=ACTIVE"), {} as never)
    );
    expect(activeAssignments).toHaveLength(1);
    expect(activeAssignments[0].employeeName).toBe("Nadia");

    // 5. Physical Audit flags DAMAGED -> syncs asset condition
    const audit = await json<{ id: string; items: { id: string }[] }>(
      await createAudit(req("/api/assets/audit", "POST", { title: "Q4 Audit", officeId }), {} as never)
    );
    expect(audit.items).toHaveLength(1);
    await json(await patchAudit(req("/api/assets/audit", "PATCH", { itemId: audit.items[0].id, result: "DAMAGED", physicalCondition: "DAMAGED" }), {} as never));

    // 6. Maintenance Work Order -> Completing restores condition to GOOD
    const wo = await json<{ id: string }>(
      await createMaintenance(req("/api/assets/maintenance", "POST", { assetId: asset.id, problemDescription: "Screen cracked", laborCost: 1500, partsCost: 3500 }), {} as never)
    );
    await json(await patchMaintenance(req("/api/assets/maintenance", "PATCH", { id: wo.id, status: "COMPLETED" }), {} as never));

    // 7. Warranty + Capitalization + Depreciation + Revaluation
    await json(
      await createWarranty(req("/api/assets/warranty-insurance", "POST", { assetId: asset.id, recordType: "WARRANTY", provider: "Dell BD", startDate: "2026-01-01", expiryDate: "2028-01-01" }), {} as never)
    );
    const cap = await json<{ id: string }>(
      await createCap(req("/api/assets/capitalization", "POST", { assetId: asset.id, acquisitionCost: 100000, additionalCosts: 5000 }), {} as never)
    );
    await json(await patchCap(req("/api/assets/capitalization", "PATCH", { id: cap.id, status: "POSTED" }), {} as never));
    await json(await postDep(req("/api/assets/depreciation", "POST", { periodKey: new Date().toISOString().slice(0, 7), periodType: "MONTHLY", bookType: "FINANCIAL" }), {} as never));
    const val = await json<{ id: string }>(
      await createVal(req("/api/assets/revaluation", "POST", { assetId: asset.id, valuationType: "REVALUATION", newValue: 90000 }), {} as never)
    );
    await json(await patchVal(req("/api/assets/revaluation", "PATCH", { id: val.id, status: "POSTED" }), {} as never));

    // Verify 360° Asset Profile has all connected records before disposal
    const detail = await json<{
      physicalCondition: string;
      netBookValue: number;
      custodianName: string | null;
      maintenances: unknown[];
      warranties: unknown[];
      assignments: unknown[];
      transfers: unknown[];
    }>(await getAssetDetail(req(`/api/assets/registry/${asset.id}`), { params: Promise.resolve({ id: asset.id }) }));
    expect(detail.physicalCondition).toBe("GOOD");
    expect(detail.netBookValue).toBe(90000);
    expect(detail.custodianName).toBe("Nadia");
    expect(detail.maintenances).toHaveLength(1);
    expect(detail.warranties).toHaveLength(1);
    expect(detail.assignments).toHaveLength(2);
    expect(detail.transfers).toHaveLength(1);

    // 8. Disposal closes active assignment & retires asset
    const disp = await json<{ id: string }>(
      await createDisposal(req("/api/assets/disposal", "POST", { assetId: asset.id, disposalMethod: "SALE", saleProceeds: 50000, disposalReason: "Upgraded" }), {} as never)
    );
    await json(await patchDisposal(req("/api/assets/disposal", "PATCH", { id: disp.id, status: "APPROVED" }), {} as never));

    const remainingActive = await json<unknown[]>(await listAssignments(req("/api/assets/allocations?status=ACTIVE"), {} as never));
    expect(remainingActive).toHaveLength(0);
  });

  it("enforces 2-stage multilayer approval on Asset Requisition and Asset Purchase Order, then receives into Asset Registry", async () => {
    const prisma = testPrisma();
    const superUser = await prisma.user.create({ data: { name: "MD Super", phone: "01799000001", passwordHash: "x" } });
    const deptHead = await prisma.user.create({ data: { name: "Dept Head", phone: "01799000002", passwordHash: "x" } });
    const financeHead = await prisma.user.create({ data: { name: "Finance Head", phone: "01799000003", passwordHash: "x" } });

    const asUser = (id: string, name: string): Actor => ({
      ...defaultAssetActor,
      id,
      name,
      isMaster: false,
    });
    const approver = (approverId: string) => ({
      userType: "USER" as const,
      businessUnitId: "",
      approverId,
      authorizationType: "APPROVAL" as const,
    });

    // Configure 2-stage multilayer pipelines for both Asset Requisition and Asset Purchase Order
    await createPipeline(defaultAssetActor, {
      name: "Asset Requisition Multilayer",
      feature: "Asset Requisition",
      userType: "USER",
      superApproverId: superUser.id,
      remarks: "",
      stages: [
        { name: "Department Review", approvalOrder: "ANY", requiredCount: 1, approvers: [approver(deptHead.id)] },
        { name: "Finance Approval", approvalOrder: "ANY", requiredCount: 1, approvers: [approver(financeHead.id)] },
      ],
    } as Parameters<typeof createPipeline>[1]);

    await createPipeline(defaultAssetActor, {
      name: "Asset PO Multilayer",
      feature: "Asset Purchase Order",
      userType: "USER",
      superApproverId: superUser.id,
      remarks: "",
      stages: [
        { name: "Procurement Review", approvalOrder: "ANY", requiredCount: 1, approvers: [approver(deptHead.id)] },
        { name: "CFO Sign-Off", approvalOrder: "ANY", requiredCount: 1, approvers: [approver(financeHead.id)] },
      ],
    } as Parameters<typeof createPipeline>[1]);

    const cat = await json<{ id: string }>(
      await createCategory(req("/api/assets/categories", "POST", { code: "IT", name: "IT Equipment", depreciationMethod: "STRAIGHT_LINE", usefulLifeYears: 5, depreciationRate: 20, salvagePercent: 5 }), {} as never)
    );
    const loc = await json<{ id: string }>(
      await createLocation(req("/api/assets/locations", "POST", { code: "HQ-IT", name: "IT Store", officeId }), {} as never)
    );

    // 1. Submit Asset Requisition (quantity 2)
    const ar = await json<{ id: string; status: string }>(
      await createRequisition(req("/api/assets/requisitions", "POST", { requestedByName: "Sadia", department: "IT", categoryId: cat.id, itemName: "MacBook Pro 14", quantity: 2, estimatedBudget: 400000 }), {} as never)
    );
    expect(ar.status).toBe("PENDING");

    // Verify it appears in the central Multilayer Approval hub
    const summaryBeforeReq = await getApprovalSummary(defaultAssetActor);
    expect(summaryBeforeReq.categories.find((c) => c.id === "asset-requisition")?.pending).toBe(1);
    const pendingReqs = await getPendingDocuments(defaultAssetActor, "asset-requisition");
    expect(pendingReqs.documents.map((d) => d.id)).toContain(ar.id);

    // Stage 2 approver cannot approve before Stage 1
    currentActor = asUser(financeHead.id, "Finance Head");
    const earlyReqRes = await approveRequisition(req(`/api/assets/requisitions/${ar.id}/approve`, "POST", {}), { params: Promise.resolve({ id: ar.id }) });
    expect(earlyReqRes.ok).toBe(false);

    // Stage 1 approver approves -> stays PENDING, advances to Stage 2
    currentActor = asUser(deptHead.id, "Dept Head");
    const stage1Req = await json<{ status: string; final: boolean; approvalNote: string | null }>(
      await approveRequisition(req(`/api/assets/requisitions/${ar.id}/approve`, "POST", {}), { params: Promise.resolve({ id: ar.id }) })
    );
    expect(stage1Req.status).toBe("PENDING");
    expect(stage1Req.final).toBe(false);
    expect(stage1Req.approvalNote).toMatch(/Finance Approval/i);

    // Stage 2 approver approves -> becomes APPROVED
    currentActor = asUser(financeHead.id, "Finance Head");
    const stage2Req = await json<{ status: string; final: boolean }>(
      await approveRequisition(req(`/api/assets/requisitions/${ar.id}/approve`, "POST", {}), { params: Promise.resolve({ id: ar.id }) })
    );
    expect(stage2Req.status).toBe("APPROVED");
    expect(stage2Req.final).toBe(true);

    // 2. Create Asset Purchase Order from the Approved Requisition
    currentActor = defaultAssetActor;
    const po = await json<{ id: string; poNumber: string; status: string; totalAmount: number }>(
      await createPurchaseOrder(
        req("/api/assets/purchase-orders", "POST", {
          requisitionId: ar.id,
          supplierName: "Star Tech Ltd",
          officeId,
          locationId: loc.id,
          department: "IT",
          discountAmount: 5000,
          lines: [{ itemName: "MacBook Pro 14", categoryId: cat.id, brand: "Apple", model: "M4 Pro", quantity: 2, unitPrice: 200000, vatPercent: 2.5 }],
        }),
        {} as never
      )
    );
    expect(po.poNumber).toMatch(/^APO-\d{4}\d{4}00001$/);
    expect(po.status).toBe("PENDING");
    expect(po.totalAmount).toBe(405000);

    // Linked requisition is now ORDERED
    const reqsAfterPo = await json<{ id: string; status: string }[]>(await listRequisitions(req("/api/assets/requisitions"), {} as never));
    expect(reqsAfterPo.find((r) => r.id === ar.id)?.status).toBe("ORDERED");

    // Central Multilayer Approval hub surfaces the pending Asset Purchase Order
    const summaryBeforePo = await getApprovalSummary(defaultAssetActor);
    expect(summaryBeforePo.categories.find((c) => c.id === "asset-purchase-order")?.pending).toBe(1);
    const pendingPos = await getPendingDocuments(defaultAssetActor, "asset-purchase-order");
    expect(pendingPos.documents.map((d) => d.id)).toContain(po.id);

    // Stage 1 approves PO -> still PENDING
    currentActor = asUser(deptHead.id, "Dept Head");
    const poStage1 = await json<{ status: string; final: boolean; approvalNote: string | null }>(
      await approvePurchaseOrder(req(`/api/assets/purchase-orders/${po.id}/approve`, "POST", {}), { params: Promise.resolve({ id: po.id }) })
    );
    expect(poStage1.status).toBe("PENDING");
    expect(poStage1.final).toBe(false);
    expect(poStage1.approvalNote).toMatch(/CFO Sign-Off/i);

    // Stage 2 approves PO -> becomes APPROVED
    currentActor = asUser(financeHead.id, "Finance Head");
    const poStage2 = await json<{ status: string; final: boolean }>(
      await approvePurchaseOrder(req(`/api/assets/purchase-orders/${po.id}/approve`, "POST", {}), { params: Promise.resolve({ id: po.id }) })
    );
    expect(poStage2.status).toBe("APPROVED");
    expect(poStage2.final).toBe(true);

    // 3. Receive Approved PO -> auto-registers 2 Fixed Assets & fulfills linked Requisition
    currentActor = defaultAssetActor;
    const received = await json<{ order: { status: string }; registeredAssets: { assetTag: string; assetName: string }[] }>(
      await receivePurchaseOrder(req(`/api/assets/purchase-orders/${po.id}/receive`, "POST", { invoiceNumber: "INV-9901" }), { params: Promise.resolve({ id: po.id }) })
    );
    expect(received.order.status).toBe("RECEIVED");
    expect(received.registeredAssets).toHaveLength(2);
    expect(received.registeredAssets.every((a) => a.assetName === "MacBook Pro 14" && /^IT-\d{4}\d{4}\d{5}$/.test(a.assetTag))).toBe(true);

    const registeredAssets = await json<{ poNumber: string | null }[]>(await listAssets(req("/api/assets/registry"), {} as never));
    expect(registeredAssets.filter((a) => a.poNumber === po.poNumber)).toHaveLength(2);

    const reqsAfterReceive = await json<{ id: string; status: string }[]>(await listRequisitions(req("/api/assets/requisitions"), {} as never));
    expect(reqsAfterReceive.find((r) => r.id === ar.id)?.status).toBe("FULFILLED");

    // 4. Rejecting a PO reverts its linked ORDERED requisition back to APPROVED
    const ar2 = await json<{ id: string }>(
      await createRequisition(req("/api/assets/requisitions", "POST", { requestedByName: "Tariq", department: "Ops", categoryId: cat.id, itemName: "UPS 1KVA", quantity: 1, estimatedBudget: 12000 }), {} as never)
    );
    currentActor = asUser(deptHead.id, "Dept Head");
    await json(await approveRequisition(req(`/api/assets/requisitions/${ar2.id}/approve`, "POST", {}), { params: Promise.resolve({ id: ar2.id }) }));
    currentActor = asUser(financeHead.id, "Finance Head");
    await json(await approveRequisition(req(`/api/assets/requisitions/${ar2.id}/approve`, "POST", {}), { params: Promise.resolve({ id: ar2.id }) }));

    currentActor = defaultAssetActor;
    const po2 = await json<{ id: string }>(
      await createPurchaseOrder(
        req("/api/assets/purchase-orders", "POST", {
          requisitionId: ar2.id,
          supplierName: "Power Tech",
          lines: [{ itemName: "UPS 1KVA", categoryId: cat.id, quantity: 1, unitPrice: 12000 }],
        }),
        {} as never
      )
    );

    currentActor = asUser(deptHead.id, "Dept Head");
    const rejectedPo = await json<{ status: string }>(
      await rejectPurchaseOrder(req(`/api/assets/purchase-orders/${po2.id}/reject`, "POST", { remarks: "Overpriced" }), { params: Promise.resolve({ id: po2.id }) })
    );
    expect(rejectedPo.status).toBe("REJECTED");

    currentActor = defaultAssetActor;
    const pos = await json<{ id: string; status: string }[]>(await listPurchaseOrders(req("/api/assets/purchase-orders"), {} as never));
    expect(pos.find((p) => p.id === po2.id)?.status).toBe("REJECTED");

    const reqsAfterReject = await json<{ id: string; status: string }[]>(await listRequisitions(req("/api/assets/requisitions"), {} as never));
    expect(reqsAfterReject.find((r) => r.id === ar2.id)?.status).toBe("APPROVED");
  });
});
