import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Actor } from "@/lib/auth/actor";

/**
 * Asset Management A-to-Z: every API function, plus the wrong inputs a real user can send.
 * Each test states the correct behaviour; a failure is a defect to fix.
 */

const admin: Actor = {
  id: "asset-az-admin",
  name: "Asset Admin",
  role: "ADMINISTRATOR",
  isMaster: true,
  permissions: new Set(["purchase:read", "purchase:write", "configuration:read", "configuration:write"]),
  companyScope: "ALL",
};
let currentActor: Actor = admin;

vi.mock("@/lib/prisma/client", async () => {
  const { testPrisma } = await import("./helpers/test-db");
  return { db: testPrisma };
});
vi.mock("@/lib/auth/actor", () => ({ requireActor: vi.fn(async () => currentActor) }));

import * as categories from "@/app/api/assets/categories/route";
import * as locations from "@/app/api/assets/locations/route";
import * as requisitions from "@/app/api/assets/requisitions/route";
import { POST as approveRequisition } from "@/app/api/assets/requisitions/[id]/approve/route";
import { POST as rejectRequisition } from "@/app/api/assets/requisitions/[id]/reject/route";
import * as purchaseOrders from "@/app/api/assets/purchase-orders/route";
import { POST as approvePo } from "@/app/api/assets/purchase-orders/[id]/approve/route";
import { POST as rejectPo } from "@/app/api/assets/purchase-orders/[id]/reject/route";
import { POST as receivePo } from "@/app/api/assets/purchase-orders/[id]/receive/route";
import * as registry from "@/app/api/assets/registry/route";
import * as registryItem from "@/app/api/assets/registry/[id]/route";
import * as allocations from "@/app/api/assets/allocations/route";
import * as transfers from "@/app/api/assets/transfers/route";
import * as audit from "@/app/api/assets/audit/route";
import * as maintenance from "@/app/api/assets/maintenance/route";
import * as schedule from "@/app/api/assets/maintenance-schedule/route";
import * as warranty from "@/app/api/assets/warranty-insurance/route";
import * as capitalization from "@/app/api/assets/capitalization/route";
import * as depreciation from "@/app/api/assets/depreciation/route";
import * as revaluation from "@/app/api/assets/revaluation/route";
import * as disposal from "@/app/api/assets/disposal/route";
import { GET as overview } from "@/app/api/assets/overview/route";
import { GET as masters } from "@/app/api/assets/masters/route";
import { createPipeline } from "@/features/configuration/security/approval/server/approval.service";
import { getApprovalSummary } from "@/features/approvals/server/summary.service";
import { PUT as editRequisition } from "@/app/api/assets/requisitions/[id]/route";
import { PUT as editPo } from "@/app/api/assets/purchase-orders/[id]/route";
import { POST as cancelPo } from "@/app/api/assets/purchase-orders/[id]/cancel/route";
import * as attachments from "@/app/api/assets/attachments/route";
import * as attachment from "@/app/api/assets/attachments/[attachmentId]/route";
import { setStorage } from "@/lib/storage";
import { MemoryStorage, pngBytes } from "./helpers/fixtures";
import { businessUnitInput, companyInput, officeInput } from "./helpers/fixtures";
import { resetTestDb, startTestDb, stopTestDb, testPrisma } from "./helpers/test-db";

type Handler = (r: NextRequest, c: never) => Promise<Response>;
const call = (h: Handler, url: string, method = "GET", body?: Record<string, unknown>, params?: Record<string, string>) =>
  h(
    new NextRequest(`http://localhost:3000${url}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    }),
    (params ? { params: Promise.resolve(params) } : {}) as never,
  );
const data = async <T = Record<string, unknown>>(res: Response): Promise<T> => {
  const payload = (await res.json()) as { data?: T; error?: { message: string } };
  if (!res.ok) throw new Error(payload.error?.message || `HTTP ${res.status}`);
  return payload.data as T;
};
/** Expects the call to be refused (4xx) and returns the message. */
const refused = async (res: Response) => {
  const payload = (await res.json()) as { error?: { message: string } };
  expect(res.status, `expected a refusal, got ${res.status}`).toBeGreaterThanOrEqual(400);
  expect(res.status).toBeLessThan(500);
  return payload.error?.message ?? "";
};

/** "YYYY-MM" of the current month, and of n months ago (negative = ahead). */
const monthsAgo = (n: number) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 7);
};
const THIS_MONTH = monthsAgo(0);

let officeId = "";
let office2Id = "";
let catId = "";
let locId = "";

beforeAll(async () => {
  await startTestDb();
});
afterAll(async () => {
  await stopTestDb();
});
beforeEach(async () => {
  currentActor = admin;
  await resetTestDb();
  const prisma = testPrisma();
  const company = await prisma.company.create({ data: companyInput });
  const unit = await prisma.businessUnit.create({ data: { ...businessUnitInput, companyId: company.id } });
  officeId = (await prisma.office.create({ data: { ...officeInput, businessUnitId: unit.id } })).id;
  office2Id = (await prisma.office.create({ data: { ...officeInput, businessUnitId: unit.id, name: "Branch 2" } })).id;
  catId = (await data<{ id: string }>(await call(categories.POST, "/api/assets/categories", "POST", { code: "IT", name: "IT Equipment", usefulLifeYears: 5, depreciationRate: 20, salvagePercent: 5 }))).id;
  locId = (await data<{ id: string }>(await call(locations.POST, "/api/assets/locations", "POST", { code: "HQ", name: "Head Office Store", officeId }))).id;
});

const newAsset = async (name = "Dell Latitude", cost = 120000) =>
  data<{ id: string; assetTag: string; netBookValue: number }>(
    await call(registry.POST, "/api/assets/registry", "POST", { assetName: name, categoryId: catId, officeId, locationId: locId, purchaseCost: cost, salvageValue: 0, usefulLifeYears: 5 }),
  );

// ── Masters ─────────────────────────────────────────────────────────────────

describe("A. Categories & locations", () => {
  it("lists, edits and deletes categories; refuses a duplicate code", async () => {
    const list = await data<{ id: string }[]>(await call(categories.GET, "/api/assets/categories"));
    expect(list).toHaveLength(1);
    await refused(await call(categories.POST, "/api/assets/categories", "POST", { code: "IT", name: "Again" }));
    await data(await call(categories.PATCH, "/api/assets/categories", "PATCH", { id: catId, name: "IT Gear" }));
    const unused = await data<{ id: string }>(await call(categories.POST, "/api/assets/categories", "POST", { code: "FUR", name: "Furniture" }));
    await data(await call(categories.DELETE, `/api/assets/categories?id=${unused.id}`, "DELETE"));
  });

  it("refuses impossible category settings when creating and editing", async () => {
    await refused(await call(categories.POST, "/api/assets/categories", "POST", { code: "X1", name: "Bad", usefulLifeYears: 0 }));
    await refused(await call(categories.POST, "/api/assets/categories", "POST", { code: "X2", name: "Bad", depreciationRate: 150 }));
    await refused(await call(categories.PATCH, "/api/assets/categories", "PATCH", { id: catId, usefulLifeYears: -2 }));
    await refused(await call(categories.PATCH, "/api/assets/categories", "PATCH", { id: catId, depreciationRate: 500 }));
  });

  it("does not delete a category or location that assets still use", async () => {
    await newAsset();
    await refused(await call(categories.DELETE, `/api/assets/categories?id=${catId}`, "DELETE"));
    await refused(await call(locations.DELETE, `/api/assets/locations?id=${locId}`, "DELETE"));
  });

  it("masters and overview load", async () => {
    await newAsset();
    const m = await data<{ categories: unknown[]; locations: unknown[]; offices: unknown[] }>(await call(masters, "/api/assets/masters"));
    expect(m.categories.length).toBeGreaterThan(0);
    expect(m.locations.length).toBeGreaterThan(0);
    await data(await call(overview, "/api/assets/overview"));
  });
});

// ── Requisition → PO → Receive ──────────────────────────────────────────────

describe("B. Requisition, purchase order, receive", () => {
  it("a requisition carries several items and totals them", async () => {
    const r = await data<{ id: string; quantity: number; estimatedBudget: number; lines: { itemName: string; quantity: number }[] }>(
      await call(requisitions.POST, "/api/assets/requisitions", "POST", {
        requestedByName: "Rahim",
        officeId,
        lines: [
          { categoryId: catId, itemName: "Laptop", quantity: 3, estimatedBudget: 300000 },
          { categoryId: catId, itemName: "Monitor", quantity: 2, estimatedBudget: 40000 },
        ],
      }),
    );
    expect(r.lines).toHaveLength(2);
    expect(r.quantity).toBe(5);
    expect(r.estimatedBudget).toBe(340000);
  });

  it("refuses a requisition without items, with zero / fractional quantity or a negative budget", async () => {
    await refused(await call(requisitions.POST, "/api/assets/requisitions", "POST", { requestedByName: "R", lines: [] }));
    await refused(await call(requisitions.POST, "/api/assets/requisitions", "POST", { requestedByName: "R", lines: [{ itemName: "X", quantity: 0 }] }));
    await refused(await call(requisitions.POST, "/api/assets/requisitions", "POST", { requestedByName: "R", lines: [{ itemName: "X", quantity: 1.5 }] }));
    await refused(await call(requisitions.POST, "/api/assets/requisitions", "POST", { requestedByName: "R", lines: [{ itemName: "X", quantity: 1, estimatedBudget: -5 }] }));
  });

  it("numbers requisitions uniquely even after one is deleted", async () => {
    const mk = () => call(requisitions.POST, "/api/assets/requisitions", "POST", { requestedByName: "R", lines: [{ itemName: "X" }] });
    const a = await data<{ id: string; requisitionNo: string }>(await mk());
    const b = await data<{ requisitionNo: string }>(await mk());
    await testPrisma().assetRequisition.delete({ where: { id: a.id } });
    const c = await data<{ requisitionNo: string }>(await mk());
    expect(new Set([b.requisitionNo, c.requisitionNo]).size).toBe(2);
  });

  it("approve / reject a requisition once; a decided one cannot be decided again", async () => {
    const r = await data<{ id: string }>(await call(requisitions.POST, "/api/assets/requisitions", "POST", { requestedByName: "R", lines: [{ itemName: "X" }] }));
    await data(await call(rejectRequisition as Handler, `/api/assets/requisitions/${r.id}/reject`, "POST", { comment: "No budget" }, { id: r.id }));
    await refused(await call(approveRequisition as Handler, `/api/assets/requisitions/${r.id}/approve`, "POST", {}, { id: r.id }));
    // The generic PATCH must not reopen it either.
    await refused(await call(requisitions.PATCH, "/api/assets/requisitions", "PATCH", { id: r.id, status: "APPROVED" }));
  });

  it("PO from an approved requisition, approve, receive registers assets; a rejected or unapproved PO cannot be received", async () => {
    const r = await data<{ id: string }>(await call(requisitions.POST, "/api/assets/requisitions", "POST", { requestedByName: "R", lines: [{ categoryId: catId, itemName: "Laptop", quantity: 2, estimatedBudget: 200000 }] }));
    await data(await call(approveRequisition as Handler, `/api/assets/requisitions/${r.id}/approve`, "POST", {}, { id: r.id }));
    const po = await data<{ id: string; totalAmount: number }>(
      await call(purchaseOrders.POST, "/api/assets/purchase-orders", "POST", {
        requisitionId: r.id,
        supplierName: "Star Tech",
        officeId,
        locationId: locId,
        lines: [{ categoryId: catId, itemName: "Laptop", quantity: 2, unitPrice: 100000 }],
      }),
    );
    expect(po.totalAmount).toBe(200000);
    await refused(await call(receivePo as Handler, `/api/assets/purchase-orders/${po.id}/receive`, "POST", {}, { id: po.id }));
    await data(await call(approvePo as Handler, `/api/assets/purchase-orders/${po.id}/approve`, "POST", {}, { id: po.id }));
    const rec = await data<{ registeredAssets: unknown[] }>(await call(receivePo as Handler, `/api/assets/purchase-orders/${po.id}/receive`, "POST", { invoiceNumber: "INV-1" }, { id: po.id }));
    expect(rec.registeredAssets).toHaveLength(2);
    // Receiving the same PO again must not register more assets.
    await refused(await call(receivePo as Handler, `/api/assets/purchase-orders/${po.id}/receive`, "POST", {}, { id: po.id }));
    expect(await testPrisma().asset.count()).toBe(2);

    const po2 = await data<{ id: string }>(await call(purchaseOrders.POST, "/api/assets/purchase-orders", "POST", { supplierName: "S", officeId, lines: [{ itemName: "Chair", quantity: 1, unitPrice: 5000 }] }));
    await data(await call(rejectPo as Handler, `/api/assets/purchase-orders/${po2.id}/reject`, "POST", { comment: "no" }, { id: po2.id }));
    await refused(await call(receivePo as Handler, `/api/assets/purchase-orders/${po2.id}/receive`, "POST", {}, { id: po2.id }));
  });

  it("refuses a PO with a negative price, zero quantity or a discount above the total", async () => {
    await refused(await call(purchaseOrders.POST, "/api/assets/purchase-orders", "POST", { supplierName: "S", lines: [{ itemName: "X", quantity: 1, unitPrice: -10 }] }));
    await refused(await call(purchaseOrders.POST, "/api/assets/purchase-orders", "POST", { supplierName: "S", lines: [{ itemName: "X", quantity: 0, unitPrice: 10 }] }));
    await refused(await call(purchaseOrders.POST, "/api/assets/purchase-orders", "POST", { supplierName: "S", discountAmount: 999, lines: [{ itemName: "X", quantity: 1, unitPrice: 10 }] }));
  });
});

// ── Registry ────────────────────────────────────────────────────────────────

describe("C. Asset registry", () => {
  it("registers, lists, shows and edits an asset", async () => {
    const a = await newAsset();
    const list = await data<{ id: string }[]>(await call(registry.GET, "/api/assets/registry"));
    expect(list.map((x) => x.id)).toContain(a.id);
    await data(await call(registryItem.GET as Handler, `/api/assets/registry/${a.id}`, "GET", undefined, { id: a.id }));
    await data(await call(registryItem.PATCH as Handler, `/api/assets/registry/${a.id}`, "PATCH", { department: "IT", physicalCondition: "FAIR" }, { id: a.id }));
  });

  it("refuses a negative cost or a salvage value above the cost", async () => {
    await refused(await call(registry.POST, "/api/assets/registry", "POST", { assetName: "X", categoryId: catId, purchaseCost: -1 }));
    await refused(await call(registry.POST, "/api/assets/registry", "POST", { assetName: "X", categoryId: catId, purchaseCost: 1000, salvageValue: 5000 }));
  });

  it("does not let a profile edit dispose or revive an asset (that goes through disposal approval)", async () => {
    const a = await newAsset();
    await refused(await call(registryItem.PATCH as Handler, `/api/assets/registry/${a.id}`, "PATCH", { lifecycleStatus: "DISPOSED" }, { id: a.id }));
    await refused(await call(registryItem.PATCH as Handler, `/api/assets/registry/${a.id}`, "PATCH", { lifecycleStatus: "NONSENSE" }, { id: a.id }));
  });

  it("does not delete an asset that has history (allocation, financial postings)", async () => {
    const a = await newAsset();
    await data(await call(allocations.POST, "/api/assets/allocations", "POST", { assetId: a.id, employeeName: "Karim" }));
    await refused(await call(registryItem.DELETE as Handler, `/api/assets/registry/${a.id}`, "DELETE", undefined, { id: a.id }));
    expect(await testPrisma().asset.count({ where: { id: a.id } })).toBe(1);
  });
});

// ── Custody ─────────────────────────────────────────────────────────────────

describe("D. Allocation, transfer, return", () => {
  it("allocates several assets at once and refuses allocating an allocated asset", async () => {
    const a = await newAsset("A");
    const b = await newAsset("B");
    const rows = await data<unknown[]>(await call(allocations.POST, "/api/assets/allocations", "POST", { assetIds: [a.id, b.id], employeeName: "Karim" }));
    expect(rows).toHaveLength(2);
    await refused(await call(allocations.POST, "/api/assets/allocations", "POST", { assetId: a.id, employeeName: "Other" }));
    await refused(await call(allocations.POST, "/api/assets/allocations", "POST", { assetIds: [], employeeName: "X" }));
  });

  it("returns several assets with their own condition; a returned assignment cannot be returned again", async () => {
    const a = await newAsset("A");
    const b = await newAsset("B");
    const [ra, rb] = await data<{ id: string }[]>(await call(allocations.POST, "/api/assets/allocations", "POST", { assetIds: [a.id, b.id], employeeName: "Karim", assignedDate: "2026-11-01" }));
    await data(
      await call(allocations.PATCH, "/api/assets/allocations", "PATCH", {
        returnedDate: "2026-11-20",
        items: [
          { assignmentId: ra.id, returnCondition: "GOOD" },
          { assignmentId: rb.id, returnCondition: "DAMAGED", damageNotes: "Hinge broken" },
        ],
      }),
    );
    const bAfter = await testPrisma().asset.findUniqueOrThrow({ where: { id: b.id } });
    expect(bAfter.physicalCondition).toBe("DAMAGED");
    expect(bAfter.allocationStatus).toBe("AVAILABLE");
    await refused(await call(allocations.PATCH, "/api/assets/allocations", "PATCH", { assignmentId: ra.id }));
  });

  it("refuses a return dated before the assignment", async () => {
    const a = await newAsset();
    const r = await data<{ id: string }>(await call(allocations.POST, "/api/assets/allocations", "POST", { assetId: a.id, employeeName: "K", assignedDate: "2026-11-10" }));
    await refused(await call(allocations.PATCH, "/api/assets/allocations", "PATCH", { assignmentId: r.id, returnedDate: "2026-11-01" }));
  });

  it("transfers several assets; needs a destination; receive / reject only from in-transit", async () => {
    const a = await newAsset("A");
    const b = await newAsset("B");
    await refused(await call(transfers.POST, "/api/assets/transfers", "POST", { assetIds: [a.id] }));
    const rows = await data<{ id: string; transferNo: string }[]>(await call(transfers.POST, "/api/assets/transfers", "POST", { assetIds: [a.id, b.id], toOfficeId: office2Id, transferType: "BRANCH_TO_BRANCH" }));
    expect(new Set(rows.map((r) => r.transferNo)).size).toBe(2);
    await refused(await call(transfers.POST, "/api/assets/transfers", "POST", { assetId: a.id, toOfficeId: officeId }));
    await data(await call(transfers.PATCH, "/api/assets/transfers", "PATCH", { id: rows[0].id, status: "COMPLETED" }));
    expect((await testPrisma().asset.findUniqueOrThrow({ where: { id: a.id } })).officeId).toBe(office2Id);
    await refused(await call(transfers.PATCH, "/api/assets/transfers", "PATCH", { id: rows[0].id, status: "REJECTED" }));
    await data(await call(transfers.PATCH, "/api/assets/transfers", "PATCH", { id: rows[1].id, status: "REJECTED" }));
    expect((await testPrisma().asset.findUniqueOrThrow({ where: { id: b.id } })).allocationStatus).toBe("AVAILABLE");
  });

  it("a direct (completed) branch transfer moves the asset to the new office", async () => {
    const a = await newAsset();
    await data(await call(transfers.POST, "/api/assets/transfers", "POST", { assetId: a.id, toOfficeId: office2Id, transferType: "BRANCH_TO_BRANCH", status: "COMPLETED" }));
    expect((await testPrisma().asset.findUniqueOrThrow({ where: { id: a.id } })).officeId).toBe(office2Id);
  });
});

// ── Upkeep ──────────────────────────────────────────────────────────────────

describe("E. Maintenance, schedule, warranty, audit", () => {
  it("work order: create, complete; refuses negative cost on create and on edit; a completed order stays closed", async () => {
    const a = await newAsset();
    await refused(await call(maintenance.POST, "/api/assets/maintenance", "POST", { assetId: a.id, problemDescription: "x", laborCost: -5 }));
    const wo = await data<{ id: string }>(await call(maintenance.POST, "/api/assets/maintenance", "POST", { assetId: a.id, problemDescription: "Fan noise", laborCost: 500 }));
    await refused(await call(maintenance.PATCH, "/api/assets/maintenance", "PATCH", { id: wo.id, partsCost: -100 }));
    await data(await call(maintenance.PATCH, "/api/assets/maintenance", "PATCH", { id: wo.id, status: "COMPLETED" }));
    await refused(await call(maintenance.PATCH, "/api/assets/maintenance", "PATCH", { id: wo.id, status: "OPEN" }));
    await refused(await call(maintenance.PATCH, "/api/assets/maintenance", "PATCH", { id: wo.id, status: "WHATEVER" }));
  });

  it("schedule: create, mark serviced moves the next due date, delete", async () => {
    const a = await newAsset();
    const s = await data<{ id: string; nextDueDate: string }>(await call(schedule.POST, "/api/assets/maintenance-schedule", "POST", { assetId: a.id, title: "AC service", frequency: "MONTHLY", nextDueDate: "2026-12-01" }));
    const done = await data<{ nextDueDate: string }>(await call(schedule.PATCH, "/api/assets/maintenance-schedule", "PATCH", { id: s.id, markServiced: true }));
    expect(done.nextDueDate > s.nextDueDate).toBe(true);
    await data(await call(schedule.DELETE, `/api/assets/maintenance-schedule?id=${s.id}`, "DELETE"));
  });

  it("warranty: refuses expiry before start; edit accepts only known claim states", async () => {
    const a = await newAsset();
    await refused(await call(warranty.POST, "/api/assets/warranty-insurance", "POST", { assetId: a.id, provider: "Dell", startDate: "2027-01-01", expiryDate: "2026-01-01" }));
    const w = await data<{ id: string }>(await call(warranty.POST, "/api/assets/warranty-insurance", "POST", { assetId: a.id, provider: "Dell", startDate: "2026-01-01", expiryDate: "2028-01-01" }));
    await refused(await call(warranty.PATCH, "/api/assets/warranty-insurance", "PATCH", { id: w.id, claimStatus: "BANANA" }));
  });

  it("audit: create, mark items, close; a closed audit cannot be changed", async () => {
    await newAsset();
    const au = await data<{ id: string; items: { id: string }[] }>(await call(audit.POST, "/api/assets/audit", "POST", { title: "Q4", officeId }));
    expect(au.items).toHaveLength(1);
    await data(await call(audit.PATCH, "/api/assets/audit", "PATCH", { itemId: au.items[0].id, result: "VERIFIED" }));
    await data(await call(audit.PATCH, "/api/assets/audit", "PATCH", { auditId: au.id, auditStatus: "COMPLETED" }));
    await refused(await call(audit.PATCH, "/api/assets/audit", "PATCH", { itemId: au.items[0].id, result: "MISSING" }));
    await refused(await call(audit.PATCH, "/api/assets/audit", "PATCH", { auditId: au.id, auditStatus: "NONSENSE" }));
  });
});

// ── Financials ──────────────────────────────────────────────────────────────

describe("F. Capitalization, depreciation, revaluation, disposal", () => {
  it("capitalize → depreciate → reverse → re-post; a period is posted once; bad periods refused", async () => {
    const a = await newAsset("Server", 120000);
    const cap = await data<{ id: string }>(await call(capitalization.POST, "/api/assets/capitalization", "POST", { assetId: a.id, acquisitionCost: 120000 }));
    await data(await call(capitalization.PATCH, "/api/assets/capitalization", "PATCH", { id: cap.id, status: "POSTED" }));
    await refused(await call(capitalization.PATCH, "/api/assets/capitalization", "PATCH", { id: cap.id, status: "REJECTED" }));

    await refused(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: "2026-13" }));
    await refused(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: "hello" }));
    const run = await data<{ id: string; totalDepreciation: number }>(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: THIS_MONTH, periodType: "MONTHLY" }));
    expect(run.totalDepreciation).toBeGreaterThan(0);
    await refused(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: THIS_MONTH, periodType: "MONTHLY" }));
    const nbvAfter = Number((await testPrisma().asset.findUniqueOrThrow({ where: { id: a.id } })).netBookValue);
    await data(await call(depreciation.PATCH, "/api/assets/depreciation", "PATCH", { id: run.id, action: "REVERSE" }));
    const nbvBack = Number((await testPrisma().asset.findUniqueOrThrow({ where: { id: a.id } })).netBookValue);
    expect(nbvBack).toBeGreaterThan(nbvAfter);
    await data(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: THIS_MONTH, periodType: "MONTHLY" }));
    const runs = await data<unknown[]>(await call(depreciation.GET, "/api/assets/depreciation"));
    expect(runs.length).toBeGreaterThan(0);
  });

  it("revaluation posts the new value; disposal retires the asset; a disposed asset cannot be allocated, transferred or disposed again", async () => {
    const a = await newAsset();
    const v = await data<{ id: string }>(await call(revaluation.POST, "/api/assets/revaluation", "POST", { assetId: a.id, valuationType: "IMPAIRMENT", newValue: 80000 }));
    await data(await call(revaluation.PATCH, "/api/assets/revaluation", "PATCH", { id: v.id, status: "POSTED" }));
    expect(Number((await testPrisma().asset.findUniqueOrThrow({ where: { id: a.id } })).netBookValue)).toBe(80000);
    await refused(await call(revaluation.POST, "/api/assets/revaluation", "POST", { assetId: a.id, newValue: -1 }));

    const d = await data<{ id: string; gainOrLoss: number }>(await call(disposal.POST, "/api/assets/disposal", "POST", { assetId: a.id, disposalMethod: "SALE", saleProceeds: 90000, disposalReason: "Upgrade" }));
    expect(d.gainOrLoss).toBe(10000);
    await refused(await call(disposal.POST, "/api/assets/disposal", "POST", { assetId: a.id, disposalReason: "Twice" }));
    await data(await call(disposal.PATCH, "/api/assets/disposal", "PATCH", { id: d.id, status: "APPROVED" }));
    await refused(await call(allocations.POST, "/api/assets/allocations", "POST", { assetId: a.id, employeeName: "K" }));
    await refused(await call(transfers.POST, "/api/assets/transfers", "POST", { assetId: a.id, toOfficeId: office2Id }));
    await refused(await call(maintenance.POST, "/api/assets/maintenance", "POST", { assetId: a.id, problemDescription: "x" }));
  });

  it("a rejected disposal puts the asset back in service", async () => {
    const a = await newAsset();
    const d = await data<{ id: string }>(await call(disposal.POST, "/api/assets/disposal", "POST", { assetId: a.id, disposalReason: "Old" }));
    await data(await call(disposal.PATCH, "/api/assets/disposal", "PATCH", { id: d.id, status: "REJECTED" }));
    expect((await testPrisma().asset.findUniqueOrThrow({ where: { id: a.id } })).lifecycleStatus).toBe("ACTIVE");
  });
});

// ── Multilayer approval ─────────────────────────────────────────────────────

describe("G. Multilayer approval on transfer, capitalization, revaluation, disposal", () => {
  it("each waits for both stages; the approvals hub lists them", async () => {
    const prisma = testPrisma();
    const s1 = await prisma.user.create({ data: { name: "Stage One", phone: "01799100001", passwordHash: "x" } });
    const s2 = await prisma.user.create({ data: { name: "Stage Two", phone: "01799100002", passwordHash: "x" } });
    const sup = await prisma.user.create({ data: { name: "Super", phone: "01799100003", passwordHash: "x" } });
    const approver = (approverId: string) => ({ userType: "USER" as const, businessUnitId: "", approverId, authorizationType: "APPROVAL" as const });
    for (const feature of ["Asset Transfer", "Asset Capitalization", "Asset Revaluation", "Asset Disposal"]) {
      await createPipeline(admin, {
        name: `${feature} 2-stage`,
        feature,
        userType: "USER",
        superApproverId: sup.id,
        remarks: "",
        stages: [
          { name: "Manager", approvalOrder: "ANY", requiredCount: 1, approvers: [approver(s1.id)] },
          { name: "Finance", approvalOrder: "ANY", requiredCount: 1, approvers: [approver(s2.id)] },
        ],
      } as Parameters<typeof createPipeline>[1]);
    }
    const as = (u: { id: string; name: string }): Actor => ({ ...admin, id: u.id, name: u.name, isMaster: false });

    const a = await newAsset("Car", 2000000);
    const trf = await data<{ id: string; status: string }>(await call(transfers.POST, "/api/assets/transfers", "POST", { assetId: a.id, toOfficeId: office2Id, transferType: "BRANCH_TO_BRANCH" }));
    expect(trf.status).toBe("PENDING_APPROVAL");
    const cap = await data<{ id: string }>(await call(capitalization.POST, "/api/assets/capitalization", "POST", { assetId: a.id, acquisitionCost: 2000000 }));

    const summary = await getApprovalSummary(admin);
    expect(summary.categories.find((c) => c.id === "asset-transfer")?.pending).toBe(1);
    expect(summary.categories.find((c) => c.id === "asset-capitalization")?.pending).toBe(1);

    currentActor = as(s2);
    await refused(await call(transfers.PATCH, "/api/assets/transfers", "PATCH", { id: trf.id, status: "APPROVED" }));
    currentActor = as(s1);
    const t1 = await data<{ status: string; final: boolean }>(await call(transfers.PATCH, "/api/assets/transfers", "PATCH", { id: trf.id, status: "APPROVED" }));
    expect(t1).toMatchObject({ status: "PENDING_APPROVAL", final: false });
    const c1 = await data<{ status: string; final: boolean }>(await call(capitalization.PATCH, "/api/assets/capitalization", "PATCH", { id: cap.id, status: "POSTED" }));
    expect(c1).toMatchObject({ status: "PENDING_APPROVAL", final: false });
    currentActor = as(s2);
    const t2 = await data<{ status: string; final: boolean }>(await call(transfers.PATCH, "/api/assets/transfers", "PATCH", { id: trf.id, status: "APPROVED" }));
    expect(t2).toMatchObject({ status: "IN_TRANSIT", final: true });
    const c2 = await data<{ status: string; final: boolean }>(await call(capitalization.PATCH, "/api/assets/capitalization", "PATCH", { id: cap.id, status: "POSTED" }));
    expect(c2).toMatchObject({ status: "POSTED", final: true });
  });
});

// ── General ledger ──────────────────────────────────────────────────────────

describe("H. Asset postings reach the general ledger", () => {
  it("purchase, capitalization, depreciation (reversed and re-posted), revaluation, maintenance and disposal post balanced vouchers", async () => {
    const { postPendingDocuments } = await import("@/lib/accounting/posting.service");
    const prisma = testPrisma();
    const acc = async (code: string, name: string, accountType: string, normalBalance: "DEBIT" | "CREDIT") =>
      (await prisma.account.create({ data: { code, name, accountType, accountSubtype: "Test", normalBalance } })).id;
    const ids = {
      FIXED_ASSET: await acc("1500", "Fixed Assets", "ASSET", "DEBIT"),
      ACCUMULATED_DEPRECIATION: await acc("1590", "Accumulated Depreciation", "ASSET", "CREDIT"),
      DEPRECIATION_EXPENSE: await acc("6100", "Depreciation Expense", "EXPENSE", "DEBIT"),
      ASSET_CLEARING: await acc("2150", "Asset Clearing", "LIABILITY", "CREDIT"),
      REVALUATION_RESERVE: await acc("3300", "Revaluation Reserve", "EQUITY", "CREDIT"),
      IMPAIRMENT_LOSS: await acc("6200", "Impairment Loss", "EXPENSE", "DEBIT"),
      ASSET_DISPOSAL_GAIN_LOSS: await acc("4900", "Gain/Loss on Disposal", "INCOME", "CREDIT"),
      ASSET_DISPOSAL_PROCEEDS: await acc("1110", "Cash", "ASSET", "DEBIT"),
      ASSET_MAINTENANCE_EXPENSE: await acc("6300", "Repairs", "EXPENSE", "DEBIT"),
      ASSET_MAINTENANCE_PAYABLE: await acc("2160", "Maintenance Payable", "LIABILITY", "CREDIT"),
      PAYABLE: await acc("2100", "Accounts Payable", "LIABILITY", "CREDIT"),
    };
    await prisma.postingAccount.createMany({ data: Object.entries(ids).map(([key, accountId]) => ({ key, accountId })) });
    const balance = async (key: keyof typeof ids) => Number((await prisma.account.findUniqueOrThrow({ where: { id: ids[key] } })).currentBalance);

    // A manually registered asset, capitalized at 120,000.
    const a = await newAsset("Server", 120000);
    const cap = await data<{ id: string }>(await call(capitalization.POST, "/api/assets/capitalization", "POST", { assetId: a.id, acquisitionCost: 120000 }));
    await data(await call(capitalization.PATCH, "/api/assets/capitalization", "PATCH", { id: cap.id, status: "POSTED" }));
    // Depreciation for November, reversed, posted again.
    const run1 = await data<{ id: string; totalDepreciation: number }>(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: THIS_MONTH, periodType: "MONTHLY" }));
    await postPendingDocuments("test");
    await data(await call(depreciation.PATCH, "/api/assets/depreciation", "PATCH", { id: run1.id, action: "REVERSE" }));
    const run2 = await data<{ id: string; totalDepreciation: number }>(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: THIS_MONTH, periodType: "MONTHLY" }));
    // Repair, then an impairment, then sale.
    const wo = await data<{ id: string }>(await call(maintenance.POST, "/api/assets/maintenance", "POST", { assetId: a.id, problemDescription: "PSU", partsCost: 3000 }));
    await data(await call(maintenance.PATCH, "/api/assets/maintenance", "PATCH", { id: wo.id, status: "COMPLETED" }));
    const nbv = Number((await prisma.asset.findUniqueOrThrow({ where: { id: a.id } })).netBookValue);
    const val = await data<{ id: string }>(await call(revaluation.POST, "/api/assets/revaluation", "POST", { assetId: a.id, valuationType: "IMPAIRMENT", newValue: nbv - 10000 }));
    await data(await call(revaluation.PATCH, "/api/assets/revaluation", "PATCH", { id: val.id, status: "POSTED" }));
    const d = await data<{ id: string; gainOrLoss: number }>(await call(disposal.POST, "/api/assets/disposal", "POST", { assetId: a.id, disposalMethod: "SALE", saleProceeds: 50000, disposalReason: "Sold" }));
    await data(await call(disposal.PATCH, "/api/assets/disposal", "PATCH", { id: d.id, status: "APPROVED" }));

    const run = await postPendingDocuments("test");
    expect(run.missing).toEqual([]);
    expect(run.failed).toBe(0);

    // Every voucher balances.
    const vouchers = await prisma.journalVoucher.findMany({ where: { sourceType: { startsWith: "ASSET_" } }, include: { lines: true } });
    for (const v of vouchers) {
      const dr = v.lines.reduce((t, l) => t + Number(l.debit), 0);
      const cr = v.lines.reduce((t, l) => t + Number(l.credit), 0);
      expect(Math.abs(dr - cr), v.sourceType ?? "").toBeLessThan(0.01);
    }
    expect(vouchers.map((v) => v.sourceType).sort()).toEqual(
      ["ASSET_CAPITALIZATION", "ASSET_DEPRECIATION", "ASSET_DEPRECIATION", "ASSET_DEPRECIATION_CANCEL", "ASSET_DISPOSAL", "ASSET_MAINTENANCE", "ASSET_REVALUATION"].sort(),
    );

    // The asset is fully out of the books after the sale: cost, depreciation and impairment cleared.
    expect(await balance("FIXED_ASSET")).toBeCloseTo(0, 2);
    expect(await balance("ACCUMULATED_DEPRECIATION")).toBeCloseTo(0, 2);
    // Depreciation counted once (the reversed run cancelled out).
    expect(await balance("DEPRECIATION_EXPENSE")).toBeCloseTo(run2.totalDepreciation, 2);
    expect(await balance("IMPAIRMENT_LOSS")).toBeCloseTo(10000, 2);
    expect(await balance("ASSET_MAINTENANCE_EXPENSE")).toBeCloseTo(3000, 2);
    expect(await balance("ASSET_DISPOSAL_PROCEEDS")).toBeCloseTo(50000, 2);
    // Gain (credit-normal) equals the disposal's computed gain or loss.
    expect(await balance("ASSET_DISPOSAL_GAIN_LOSS")).toBeCloseTo(d.gainOrLoss, 2);
    // Running again posts nothing new.
    const again = await postPendingDocuments("test");
    expect(Object.keys(again.posted)).toEqual([]);
  });

  it("an asset received on a PO is owed to the supplier", async () => {
    const { postPendingDocuments } = await import("@/lib/accounting/posting.service");
    const prisma = testPrisma();
    const fa = (await prisma.account.create({ data: { code: "1500", name: "FA", accountType: "ASSET", accountSubtype: "T", normalBalance: "DEBIT" } })).id;
    const ap = (await prisma.account.create({ data: { code: "2100", name: "AP", accountType: "LIABILITY", accountSubtype: "T", normalBalance: "CREDIT" } })).id;
    await prisma.postingAccount.createMany({ data: [{ key: "FIXED_ASSET", accountId: fa }, { key: "PAYABLE", accountId: ap }] });
    const po = await data<{ id: string }>(await call(purchaseOrders.POST, "/api/assets/purchase-orders", "POST", { supplierName: "Star Tech", officeId, lines: [{ categoryId: catId, itemName: "Laptop", quantity: 2, unitPrice: 50000 }] }));
    await data(await call(approvePo as Handler, `/api/assets/purchase-orders/${po.id}/approve`, "POST", {}, { id: po.id }));
    await data(await call(receivePo as Handler, `/api/assets/purchase-orders/${po.id}/receive`, "POST", {}, { id: po.id }));
    await postPendingDocuments("test");
    expect(Number((await prisma.account.findUniqueOrThrow({ where: { id: fa } })).currentBalance)).toBe(100000);
    expect(Number((await prisma.account.findUniqueOrThrow({ where: { id: ap } })).currentBalance)).toBe(100000);
  });
});

// ── Edit / cancel, fulfilment per line, maintenance approval, every business unit ──

describe("I. Edit, cancel and line-by-line fulfilment", () => {
  it("edits a pending requisition (approvals restart) but not a cancelled one", async () => {
    const r = await data<{ id: string }>(await call(requisitions.POST, "/api/assets/requisitions", "POST", { requestedByName: "R", lines: [{ itemName: "Laptop", quantity: 1 }] }));
    const edited = await data<{ quantity: number; lines: unknown[] }>(
      await call(editRequisition as Handler, `/api/assets/requisitions/${r.id}`, "PUT", { requestedByName: "R", lines: [{ itemName: "Laptop", quantity: 2 }, { itemName: "Mouse", quantity: 2 }] }, { id: r.id }),
    );
    expect(edited.quantity).toBe(4);
    expect(edited.lines).toHaveLength(2);
    await data(await call(requisitions.PATCH, "/api/assets/requisitions", "PATCH", { id: r.id, status: "CANCELLED", rejectionReason: "Not needed" }));
    await refused(await call(editRequisition as Handler, `/api/assets/requisitions/${r.id}`, "PUT", { requestedByName: "R", lines: [{ itemName: "X" }] }, { id: r.id }));
    await refused(await call(requisitions.PATCH, "/api/assets/requisitions", "PATCH", { id: r.id, status: "APPROVED" }));
  });

  it("edits a pending PO; cancelling frees its requisition; a partly received PO closes instead", async () => {
    const r = await data<{ id: string }>(await call(requisitions.POST, "/api/assets/requisitions", "POST", { requestedByName: "R", lines: [{ categoryId: catId, itemName: "Laptop", quantity: 2 }] }));
    await data(await call(approveRequisition as Handler, `/api/assets/requisitions/${r.id}/approve`, "POST", {}, { id: r.id }));
    const po = await data<{ id: string }>(await call(purchaseOrders.POST, "/api/assets/purchase-orders", "POST", { requisitionId: r.id, supplierName: "S", officeId, lines: [{ categoryId: catId, itemName: "Laptop", quantity: 2, unitPrice: 1000 }] }));
    expect((await testPrisma().assetRequisition.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("ORDERED");
    const ed = await data<{ totalAmount: number }>(
      await call(editPo as Handler, `/api/assets/purchase-orders/${po.id}`, "PUT", { requisitionId: r.id, supplierName: "S2", officeId, lines: [{ categoryId: catId, itemName: "Laptop", quantity: 2, unitPrice: 1500 }] }, { id: po.id }),
    );
    expect(ed.totalAmount).toBe(3000);
    await refused(await call(cancelPo as Handler, `/api/assets/purchase-orders/${po.id}/cancel`, "POST", {}, { id: po.id }));
    const c = await data<{ status: string }>(await call(cancelPo as Handler, `/api/assets/purchase-orders/${po.id}/cancel`, "POST", { reason: "Price too high" }, { id: po.id }));
    expect(c.status).toBe("CANCELLED");
    expect((await testPrisma().assetRequisition.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("APPROVED");

    // Partly received: closed, and what arrived stays.
    const po2 = await data<{ id: string; lines: { id: string }[] }>(await call(purchaseOrders.POST, "/api/assets/purchase-orders", "POST", { supplierName: "S", officeId, lines: [{ categoryId: catId, itemName: "Desk", quantity: 3, unitPrice: 100 }] }));
    await data(await call(approvePo as Handler, `/api/assets/purchase-orders/${po2.id}/approve`, "POST", {}, { id: po2.id }));
    await data(await call(receivePo as Handler, `/api/assets/purchase-orders/${po2.id}/receive`, "POST", { lines: [{ lineId: po2.lines[0].id, receiveQty: 1 }] }, { id: po2.id }));
    await refused(await call(editPo as Handler, `/api/assets/purchase-orders/${po2.id}`, "PUT", { supplierName: "S", lines: [{ itemName: "Desk", quantity: 1, unitPrice: 1 }] }, { id: po2.id }));
    const closed = await data<{ status: string }>(await call(cancelPo as Handler, `/api/assets/purchase-orders/${po2.id}/cancel`, "POST", { reason: "Supplier out of stock" }, { id: po2.id }));
    expect(closed.status).toBe("CLOSED");
    expect(await testPrisma().asset.count({ where: { poNumber: { not: null } } })).toBe(1);
  });

  it("a requisition is fulfilled only when every line is given in full", async () => {
    const furn = await data<{ id: string }>(await call(categories.POST, "/api/assets/categories", "POST", { code: "FUR", name: "Furniture" }));
    const r = await data<{ id: string }>(
      await call(requisitions.POST, "/api/assets/requisitions", "POST", {
        requestedByName: "R",
        lines: [
          { categoryId: catId, itemName: "Laptop", quantity: 2 },
          { categoryId: furn.id, itemName: "Chair", quantity: 1 },
        ],
      }),
    );
    await data(await call(approveRequisition as Handler, `/api/assets/requisitions/${r.id}/approve`, "POST", {}, { id: r.id }));
    const l1 = await newAsset("Laptop 1");
    await data(await call(allocations.POST, "/api/assets/allocations", "POST", { assetIds: [l1.id], employeeName: "K", requisitionId: r.id }));
    let req = await testPrisma().assetRequisition.findUniqueOrThrow({ where: { id: r.id }, include: { lines: { orderBy: { lineNo: "asc" } } } });
    expect(req.status).toBe("APPROVED");
    expect(req.lines.map((l) => l.fulfilledQty)).toEqual([1, 0]);
    const l2 = await newAsset("Laptop 2");
    const chair = await data<{ id: string }>(await call(registry.POST, "/api/assets/registry", "POST", { assetName: "Chair", categoryId: furn.id, officeId, purchaseCost: 3000 }));
    await data(await call(allocations.POST, "/api/assets/allocations", "POST", { assetIds: [l2.id, chair.id], employeeName: "K", requisitionId: r.id }));
    req = await testPrisma().assetRequisition.findUniqueOrThrow({ where: { id: r.id }, include: { lines: { orderBy: { lineNo: "asc" } } } });
    expect(req.lines.map((l) => l.fulfilledQty)).toEqual([2, 1]);
    expect(req.status).toBe("FULFILLED");
  });
});

describe("J. Maintenance approval and every business unit", () => {
  it("a costly work order waits for approval; work cannot start before; the hub lists it", async () => {
    const prisma = testPrisma();
    const mgr = await prisma.user.create({ data: { name: "Mgr", phone: "01799200001", passwordHash: "x" } });
    const sup = await prisma.user.create({ data: { name: "Sup", phone: "01799200002", passwordHash: "x" } });
    await createPipeline(admin, {
      name: "Maintenance",
      feature: "Asset Maintenance",
      userType: "USER",
      superApproverId: sup.id,
      remarks: "",
      stages: [{ name: "Manager", approvalOrder: "ANY", requiredCount: 1, approvers: [{ userType: "USER", businessUnitId: "", approverId: mgr.id, authorizationType: "APPROVAL" }] }],
    } as Parameters<typeof createPipeline>[1]);
    const a = await newAsset();
    const wo = await data<{ id: string; status: string }>(await call(maintenance.POST, "/api/assets/maintenance", "POST", { assetId: a.id, problemDescription: "Engine", partsCost: 50000 }));
    expect(wo.status).toBe("PENDING_APPROVAL");
    expect((await getApprovalSummary(admin)).categories.find((c) => c.id === "asset-maintenance")?.pending).toBe(1);
    await refused(await call(maintenance.PATCH, "/api/assets/maintenance", "PATCH", { id: wo.id, status: "IN_PROGRESS" }));
    currentActor = { ...admin, id: mgr.id, name: "Mgr", isMaster: false };
    const ok1 = await data<{ status: string; final: boolean }>(await call(maintenance.PATCH, "/api/assets/maintenance", "PATCH", { id: wo.id, status: "APPROVED" }));
    expect(ok1).toMatchObject({ status: "OPEN", final: true });
    currentActor = admin;
    await data(await call(maintenance.PATCH, "/api/assets/maintenance", "PATCH", { id: wo.id, status: "IN_PROGRESS" }));
  });

  it("depreciation posts a run for every business unit the user has, matching the preview", async () => {
    const prisma = testPrisma();
    const company = await prisma.company.findFirstOrThrow();
    const unit2 = await prisma.businessUnit.create({ data: { ...businessUnitInput, name: "Unit Two", companyId: company.id } as never });
    const office3 = (await prisma.office.create({ data: { ...officeInput, businessUnitId: unit2.id, name: "U2 Office" } })).id;
    const cat2 = await prisma.assetCategory.create({ data: { businessUnitId: unit2.id, code: "IT", name: "IT", usefulLifeYears: 5, depreciationRate: 20, salvagePercent: 0 } });
    await newAsset("A1", 60000);
    await data(await call(registry.POST, "/api/assets/registry", "POST", { assetName: "B1", categoryId: cat2.id, officeId: office3, businessUnitId: unit2.id, purchaseCost: 60000, usefulLifeYears: 5 }));
    const preview = await data<{ totalDepreciation: number }>(await call(depreciation.GET, "/api/assets/depreciation?preview=1&periodType=MONTHLY"));
    const res = await data<{ totalDepreciation: number; runs: unknown[] }>(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: THIS_MONTH, periodType: "MONTHLY" }));
    expect(res.runs).toHaveLength(2);
    expect(res.totalDepreciation).toBeCloseTo(preview.totalDepreciation, 2);
  });
});

describe("K. Attachments and the office filter", () => {
  it("attaches, lists, opens and deletes a file on an asset; refuses a non-image / non-PDF file", async () => {
    setStorage(new MemoryStorage());
    const a = await newAsset();
    const form = (file: File) => {
      const f = new FormData();
      f.append("file", file);
      f.append("entityType", "ASSET");
      f.append("entityId", a.id);
      return f;
    };
    const post = (file: File) => attachments.POST(new NextRequest("http://localhost:3000/api/assets/attachments", { method: "POST", body: form(file) }), {} as never);
    const added = await data<{ id: string; originalName: string }>(await post(new File([pngBytes() as BlobPart], "invoice.png", { type: "image/png" })));
    expect(added.originalName).toBe("invoice.png");
    await refused(await post(new File(["hello"], "note.txt", { type: "text/plain" })));
    const list = await data<{ id: string }[]>(await call(attachments.GET, `/api/assets/attachments?entityType=ASSET&entityId=${a.id}`));
    expect(list).toHaveLength(1);
    const file = await call(attachment.GET as Handler, `/api/assets/attachments/${added.id}`, "GET", undefined, { attachmentId: added.id });
    expect(file.headers.get("Content-Type")).toBe("image/png");
    expect((await attachment.DELETE(new NextRequest(`http://localhost:3000/api/assets/attachments/${added.id}`, { method: "DELETE" }), { params: Promise.resolve({ attachmentId: added.id }) } as never)).status).toBe(204);
    expect(await data<unknown[]>(await call(attachments.GET, `/api/assets/attachments?entityType=ASSET&entityId=${a.id}`))).toHaveLength(0);
  });

  it("the dashboard counts only the chosen office", async () => {
    const a = await newAsset("Here");
    const b = await data<{ id: string }>(await call(registry.POST, "/api/assets/registry", "POST", { assetName: "There", categoryId: catId, officeId: office2Id, purchaseCost: 1000 }));
    await data(await call(transfers.POST, "/api/assets/transfers", "POST", { assetId: b.id, toOfficeId: officeId, transferType: "BRANCH_TO_BRANCH" }));
    const here = await data<{ alerts: { pendingTransfers: number } }>(await call(overview, `/api/assets/overview?officeId=${officeId}`));
    const there = await data<{ alerts: { pendingTransfers: number } }>(await call(overview, `/api/assets/overview?officeId=${office2Id}`));
    const pending = (o: typeof here) => o.alerts.pendingTransfers;
    expect(pending(here)).toBe(0);
    expect(pending(there)).toBe(1);
    void a;
  });
});

// ── Org Access, depreciation dates, capitalization / revaluation / disposal rules ──

describe("L. Fixes: office access, dated depreciation, financial guards", () => {
  it("a user limited to one office sees and works only there", async () => {
    const prisma = testPrisma();
    const here = await newAsset("Here");
    const there = await data<{ id: string }>(await call(registry.POST, "/api/assets/registry", "POST", { assetName: "There", categoryId: catId, officeId: office2Id, purchaseCost: 1000 }));
    const user = await prisma.user.create({ data: { name: "Branch User", phone: "01799300001", passwordHash: "x" } });
    // Org Access as configured for a branch user: their business unit and one office.
    const unit = await prisma.office.findUniqueOrThrow({ where: { id: officeId }, select: { businessUnitId: true } });
    await prisma.userBusinessUnitAccess.create({ data: { userId: user.id, businessUnitId: unit.businessUnitId } });
    await prisma.userOfficeAccess.create({ data: { userId: user.id, officeId } });
    currentActor = { ...admin, id: user.id, name: "Branch User", isMaster: false };

    const visible = await data<{ id: string }[]>(await call(registry.GET, "/api/assets/registry"));
    expect(visible.map((a) => a.id)).toEqual([here.id]);
    await refused(await call(registryItem.GET as Handler, `/api/assets/registry/${there.id}`, "GET", undefined, { id: there.id }));
    await refused(await call(requisitions.POST, "/api/assets/requisitions", "POST", { requestedByName: "B", officeId: office2Id, lines: [{ itemName: "X" }] }));
    await refused(await call(allocations.POST, "/api/assets/allocations", "POST", { assetId: there.id, employeeName: "B" }));
    await refused(await call(overview, `/api/assets/overview?officeId=${office2Id}`));
    // Depreciation changes the whole unit: not for a branch user.
    await refused(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: THIS_MONTH, periodType: "MONTHLY" }));
  });

  it("depreciation: no future period, only assets in use by period end, one period type, in order", async () => {
    const prisma = testPrisma();
    const a = await newAsset("Old", 120000);
    // Put the asset in service two months ago.
    await prisma.asset.update({ where: { id: a.id }, data: { purchaseDate: new Date(`${monthsAgo(2)}-01`), capitalizationDate: null, availableForUseDate: null } });
    await refused(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: monthsAgo(-2), periodType: "MONTHLY" }));
    await data(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: monthsAgo(2), periodType: "MONTHLY" }));
    // A gap (skipping last month) and a different period type are refused.
    await refused(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: THIS_MONTH, periodType: "MONTHLY" }));
    await refused(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: String(new Date().getFullYear()), periodType: "YEARLY" }));
    await data(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: monthsAgo(1), periodType: "MONTHLY" }));
    // An asset registered today is not charged for last month.
    const fresh = await newAsset("New", 60000);
    const entries = await prisma.assetDepreciationEntry.findMany({ where: { assetId: fresh.id } });
    expect(entries).toHaveLength(0);
    // Only the latest run can be reversed.
    const runs = await prisma.assetDepreciationRun.findMany({ orderBy: { createdAt: "asc" } });
    await refused(await call(depreciation.PATCH, "/api/assets/depreciation", "PATCH", { id: runs[0].id, action: "REVERSE" }));
    await data(await call(depreciation.PATCH, "/api/assets/depreciation", "PATCH", { id: runs[1].id, action: "REVERSE" }));
  });

  it("straight line follows a revaluation: the rest of the book value over the rest of the life", async () => {
    const prisma = testPrisma();
    const a = await newAsset("Machine", 120000); // 5 years, no salvage: 2,000 a month
    await prisma.asset.update({ where: { id: a.id }, data: { purchaseDate: new Date(`${monthsAgo(1)}-01`), capitalizationDate: null, availableForUseDate: null } });
    const r1 = await data<{ totalDepreciation: number }>(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: monthsAgo(1), periodType: "MONTHLY" }));
    expect(r1.totalDepreciation).toBe(2000);
    // Impair to 59,000: 59 periods remain → 1,000 a month.
    const v = await data<{ id: string }>(await call(revaluation.POST, "/api/assets/revaluation", "POST", { assetId: a.id, valuationType: "IMPAIRMENT", newValue: 59000 }));
    await data(await call(revaluation.PATCH, "/api/assets/revaluation", "PATCH", { id: v.id, status: "POSTED" }));
    const r2 = await data<{ totalDepreciation: number }>(await call(depreciation.POST, "/api/assets/depreciation", "POST", { periodKey: THIS_MONTH, periodType: "MONTHLY" }));
    expect(r2.totalDepreciation).toBe(1000);
  });

  it("capitalization: one waiting at a time; a later one only adds improvement costs to the cost", async () => {
    const a = await newAsset("Plant", 100000);
    const c1 = await data<{ id: string }>(await call(capitalization.POST, "/api/assets/capitalization", "POST", { assetId: a.id, acquisitionCost: 100000 }));
    await refused(await call(capitalization.POST, "/api/assets/capitalization", "POST", { assetId: a.id, acquisitionCost: 100000 }));
    await data(await call(capitalization.PATCH, "/api/assets/capitalization", "PATCH", { id: c1.id, status: "POSTED" }));
    await refused(await call(capitalization.POST, "/api/assets/capitalization", "POST", { assetId: a.id, acquisitionCost: 100000 }));
    const c2 = await data<{ id: string; capitalizedValue: number }>(await call(capitalization.POST, "/api/assets/capitalization", "POST", { assetId: a.id, additionalCosts: 15000 }));
    expect(c2.capitalizedValue).toBe(15000);
    await data(await call(capitalization.PATCH, "/api/assets/capitalization", "PATCH", { id: c2.id, status: "POSTED" }));
    const asset = await testPrisma().asset.findUniqueOrThrow({ where: { id: a.id } });
    expect(Number(asset.capitalizedCost)).toBe(115000);
    expect(Number(asset.netBookValue)).toBe(115000);
  });

  it("revaluation: measured at approval; refused while another waits, or for an asset being disposed", async () => {
    const prisma = testPrisma();
    const a = await newAsset("Truck", 100000);
    const v = await data<{ id: string }>(await call(revaluation.POST, "/api/assets/revaluation", "POST", { assetId: a.id, newValue: 90000 }));
    await refused(await call(revaluation.POST, "/api/assets/revaluation", "POST", { assetId: a.id, newValue: 80000 }));
    // Book value moves before approval (e.g. depreciation): the adjustment follows it.
    await prisma.asset.update({ where: { id: a.id }, data: { netBookValue: 95000 } });
    await data(await call(revaluation.PATCH, "/api/assets/revaluation", "PATCH", { id: v.id, status: "POSTED" }));
    const posted = await prisma.assetValuation.findUniqueOrThrow({ where: { id: v.id } });
    expect(Number(posted.previousNbv)).toBe(95000);
    expect(Number(posted.adjustmentAmount)).toBe(-5000);
    await data(await call(disposal.POST, "/api/assets/disposal", "POST", { assetId: a.id, disposalReason: "Old" }));
    await refused(await call(revaluation.POST, "/api/assets/revaluation", "POST", { assetId: a.id, newValue: 1000 }));
  });

  it("disposal waits for a transfer on the way; locations must belong to their office", async () => {
    const prisma = testPrisma();
    const a = await newAsset();
    await data(await call(transfers.POST, "/api/assets/transfers", "POST", { assetId: a.id, toOfficeId: office2Id, transferType: "BRANCH_TO_BRANCH" }));
    await refused(await call(disposal.POST, "/api/assets/disposal", "POST", { assetId: a.id, disposalReason: "x" }));
    // locId is in the head office; using it with Branch 2 is refused.
    await refused(await call(registry.POST, "/api/assets/registry", "POST", { assetName: "Y", categoryId: catId, officeId: office2Id, locationId: locId, purchaseCost: 1 }));
    const b = await newAsset("B");
    await prisma.asset.update({ where: { id: b.id }, data: { officeId: office2Id, locationId: null } });
    await refused(await call(allocations.POST, "/api/assets/allocations", "POST", { assetId: b.id, employeeName: "K", locationId: locId }));
  });

  it("open requisitions show live stock; warranties past expiry turn expired; the registry pages", async () => {
    const prisma = testPrisma();
    const r = await data<{ id: string }>(await call(requisitions.POST, "/api/assets/requisitions", "POST", { requestedByName: "R", lines: [{ categoryId: catId, itemName: "Laptop", quantity: 1 }] }));
    await data(await call(approveRequisition as Handler, `/api/assets/requisitions/${r.id}/approve`, "POST", {}, { id: r.id }));
    const before = await data<{ id: string; stockAvailable: boolean }[]>(await call(requisitions.GET, "/api/assets/requisitions"));
    expect(before.find((x) => x.id === r.id)?.stockAvailable).toBe(false);
    const a = await newAsset("Laptop");
    const after = await data<{ id: string; stockAvailable: boolean }[]>(await call(requisitions.GET, "/api/assets/requisitions"));
    expect(after.find((x) => x.id === r.id)?.stockAvailable).toBe(true);

    const w = await data<{ id: string }>(await call(warranty.POST, "/api/assets/warranty-insurance", "POST", { assetId: a.id, provider: "Dell", startDate: "2020-01-01", expiryDate: "2021-01-01" }));
    await data(await call(warranty.GET, "/api/assets/warranty-insurance"));
    expect((await prisma.assetWarrantyInsurance.findUniqueOrThrow({ where: { id: w.id } })).status).toBe("EXPIRED");

    for (let i = 0; i < 3; i++) await newAsset(`Extra ${i}`);
    const page1 = await data<{ rows: unknown[]; total: number }>(await call(registry.GET, "/api/assets/registry?page=1&pageSize=2"));
    expect(page1.rows).toHaveLength(2);
    expect(page1.total).toBe(4);
    const all = await data<unknown[]>(await call(registry.GET, "/api/assets/registry"));
    expect(all).toHaveLength(4);
  });
});
