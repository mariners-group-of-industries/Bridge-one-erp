import { apiRequest } from "@/lib/api/client";
import type {
  AssetAssignmentDto,
  AssetAuditDto,
  AssetCapitalizationDto,
  AssetCategoryDto,
  AssetDepreciationPreviewDto,
  AssetDepreciationRunDto,
  AssetDetailDto,
  AssetDisposalDto,
  AssetDto,
  AssetLocationDto,
  AssetMaintenanceDto,
  AssetMaintenanceScheduleDto,
  AssetMastersDto,
  AssetOverviewDto,
  AssetPurchaseOrderDto,
  AssetRequisitionDto,
  AssetTransferDto,
  AssetValuationDto,
  AssetWarrantyInsuranceDto,
} from "../types";

const qs = (params: Record<string, string | undefined>) => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v) sp.set(k, v);
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
};

export const assetsApi = {
  masters: () => apiRequest<AssetMastersDto>("/api/assets/masters"),
  overview: (q?: { officeId?: string; categoryId?: string }) =>
    apiRequest<AssetOverviewDto>(`/api/assets/overview${qs(q ?? {})}`),

  listAssets: (q?: {
    search?: string;
    categoryId?: string;
    locationId?: string;
    officeId?: string;
    allocationStatus?: string;
    lifecycleStatus?: string;
    physicalCondition?: string;
  }) => apiRequest<AssetDto[]>(`/api/assets/registry${qs(q ?? {})}`),
  /** One page of the registry (server paging) with the total count. */
  listAssetsPage: (filters: Record<string, string | undefined>, page: number, pageSize: number) =>
    apiRequest<{ rows: AssetDto[]; total: number; page: number; pageSize: number }>(
      `/api/assets/registry${qs({ ...filters, page: String(page), pageSize: String(pageSize) })}`,
    ),
  getAsset: (id: string) => apiRequest<AssetDetailDto>(`/api/assets/registry/${id}`),
  createAsset: (body: Record<string, unknown>) =>
    apiRequest<AssetDto>("/api/assets/registry", { method: "POST", body: JSON.stringify(body) }),
  updateAsset: (id: string, body: Record<string, unknown>) =>
    apiRequest<AssetDto>(`/api/assets/registry/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteAsset: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/api/assets/registry/${id}`, { method: "DELETE" }),

  listAssignments: (status?: string) =>
    apiRequest<AssetAssignmentDto[]>(`/api/assets/allocations${qs({ status })}`),
  assignAsset: (body: Record<string, unknown>) =>
    apiRequest<AssetAssignmentDto>("/api/assets/allocations", { method: "POST", body: JSON.stringify(body) }),
  returnAsset: (body: Record<string, unknown>) =>
    apiRequest<AssetAssignmentDto>("/api/assets/allocations", { method: "PATCH", body: JSON.stringify(body) }),

  listTransfers: (status?: string) =>
    apiRequest<AssetTransferDto[]>(`/api/assets/transfers${qs({ status })}`),
  createTransfer: (body: Record<string, unknown>) =>
    apiRequest<AssetTransferDto>("/api/assets/transfers", { method: "POST", body: JSON.stringify(body) }),
  updateTransferStatus: (body: { id: string; status: string; receivedBy?: string; comment?: string }) =>
    apiRequest<AssetTransferDto & { approvalNote?: string | null; final?: boolean }>("/api/assets/transfers", { method: "PATCH", body: JSON.stringify(body) }),

  listCategories: () => apiRequest<AssetCategoryDto[]>("/api/assets/categories"),
  createCategory: (body: Record<string, unknown>) =>
    apiRequest<AssetCategoryDto>("/api/assets/categories", { method: "POST", body: JSON.stringify(body) }),
  updateCategory: (body: Record<string, unknown>) =>
    apiRequest<AssetCategoryDto>("/api/assets/categories", { method: "PATCH", body: JSON.stringify(body) }),
  deleteCategory: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/api/assets/categories${qs({ id })}`, { method: "DELETE" }),

  listLocations: () => apiRequest<AssetLocationDto[]>("/api/assets/locations"),
  createLocation: (body: Record<string, unknown>) =>
    apiRequest<AssetLocationDto>("/api/assets/locations", { method: "POST", body: JSON.stringify(body) }),
  updateLocation: (body: Record<string, unknown>) =>
    apiRequest<AssetLocationDto>("/api/assets/locations", { method: "PATCH", body: JSON.stringify(body) }),
  deleteLocation: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/api/assets/locations${qs({ id })}`, { method: "DELETE" }),

  // Phase 2 APIs
  listRequisitions: (status?: string) =>
    apiRequest<AssetRequisitionDto[]>(`/api/assets/requisitions${qs({ status })}`),
  createRequisition: (body: Record<string, unknown>) =>
    apiRequest<AssetRequisitionDto>("/api/assets/requisitions", { method: "POST", body: JSON.stringify(body) }),
  editRequisition: (id: string, body: Record<string, unknown>) =>
    apiRequest<AssetRequisitionDto>(`/api/assets/requisitions/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(body) }),
  updateRequisition: (body: { id: string; status: string; rejectionReason?: string }) =>
    apiRequest<AssetRequisitionDto>("/api/assets/requisitions", { method: "PATCH", body: JSON.stringify(body) }),
  approveRequisition: (id: string, comment?: string) =>
    apiRequest<AssetRequisitionDto & { approvalNote?: string | null; final?: boolean }>(`/api/assets/requisitions/${encodeURIComponent(id)}/approve`, {
      method: "POST",
      body: JSON.stringify({ comment }),
    }),
  rejectRequisition: (id: string, comment?: string) =>
    apiRequest<AssetRequisitionDto>(`/api/assets/requisitions/${encodeURIComponent(id)}/reject`, {
      method: "POST",
      body: JSON.stringify({ comment }),
    }),

  listPurchaseOrders: (status?: string) =>
    apiRequest<AssetPurchaseOrderDto[]>(`/api/assets/purchase-orders${qs({ status })}`),
  createPurchaseOrder: (body: Record<string, unknown>) =>
    apiRequest<AssetPurchaseOrderDto>("/api/assets/purchase-orders", { method: "POST", body: JSON.stringify(body) }),
  editPurchaseOrder: (id: string, body: Record<string, unknown>) =>
    apiRequest<AssetPurchaseOrderDto>(`/api/assets/purchase-orders/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(body) }),
  cancelPurchaseOrder: (id: string, reason: string) =>
    apiRequest<AssetPurchaseOrderDto>(`/api/assets/purchase-orders/${encodeURIComponent(id)}/cancel`, { method: "POST", body: JSON.stringify({ reason }) }),
  approvePurchaseOrder: (id: string, comment?: string) =>
    apiRequest<AssetPurchaseOrderDto & { approvalNote?: string | null; final?: boolean }>(`/api/assets/purchase-orders/${encodeURIComponent(id)}/approve`, {
      method: "POST",
      body: JSON.stringify({ comment }),
    }),
  rejectPurchaseOrder: (id: string, comment?: string) =>
    apiRequest<AssetPurchaseOrderDto>(`/api/assets/purchase-orders/${encodeURIComponent(id)}/reject`, {
      method: "POST",
      body: JSON.stringify({ comment }),
    }),
  receivePurchaseOrder: (id: string, body?: { lines?: { lineId: string; receiveQty: number }[]; invoiceNumber?: string }) =>
    apiRequest<{ order: AssetPurchaseOrderDto; registeredAssets: { id: string; assetTag: string; assetName: string }[] }>(
      `/api/assets/purchase-orders/${encodeURIComponent(id)}/receive`,
      { method: "POST", body: JSON.stringify(body ?? {}) }
    ),

  listMaintenance: (status?: string) =>
    apiRequest<AssetMaintenanceDto[]>(`/api/assets/maintenance${qs({ status })}`),
  createMaintenance: (body: Record<string, unknown>) =>
    apiRequest<AssetMaintenanceDto>("/api/assets/maintenance", { method: "POST", body: JSON.stringify(body) }),
  updateMaintenance: (body: Record<string, unknown>) =>
    apiRequest<AssetMaintenanceDto & { approvalNote?: string | null; final?: boolean }>("/api/assets/maintenance", { method: "PATCH", body: JSON.stringify(body) }),

  listSchedules: () => apiRequest<AssetMaintenanceScheduleDto[]>("/api/assets/maintenance-schedule"),
  createSchedule: (body: Record<string, unknown>) =>
    apiRequest<AssetMaintenanceScheduleDto>("/api/assets/maintenance-schedule", { method: "POST", body: JSON.stringify(body) }),
  markScheduleServiced: (id: string) =>
    apiRequest<AssetMaintenanceScheduleDto>("/api/assets/maintenance-schedule", { method: "PATCH", body: JSON.stringify({ id, markServiced: true }) }),
  updateSchedule: (body: { id: string; isActive?: boolean; markServiced?: boolean }) =>
    apiRequest<AssetMaintenanceScheduleDto>("/api/assets/maintenance-schedule", { method: "PATCH", body: JSON.stringify(body) }),
  deleteSchedule: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/api/assets/maintenance-schedule${qs({ id })}`, { method: "DELETE" }),

  listWarrantyInsurance: (recordType?: string) =>
    apiRequest<AssetWarrantyInsuranceDto[]>(`/api/assets/warranty-insurance${qs({ recordType })}`),
  createWarrantyInsurance: (body: Record<string, unknown>) =>
    apiRequest<AssetWarrantyInsuranceDto>("/api/assets/warranty-insurance", { method: "POST", body: JSON.stringify(body) }),
  updateWarrantyInsurance: (body: Record<string, unknown>) =>
    apiRequest<AssetWarrantyInsuranceDto>("/api/assets/warranty-insurance", { method: "PATCH", body: JSON.stringify(body) }),

  listAudits: () => apiRequest<AssetAuditDto[]>("/api/assets/audit"),
  createAudit: (body: Record<string, unknown>) =>
    apiRequest<AssetAuditDto>("/api/assets/audit", { method: "POST", body: JSON.stringify(body) }),
  verifyAuditItem: (body: { itemId: string; result: string; physicalCondition?: string; remarks?: string }) =>
    apiRequest("/api/assets/audit", { method: "PATCH", body: JSON.stringify(body) }),
  updateAuditStatus: (body: { auditId: string; auditStatus: string }) =>
    apiRequest("/api/assets/audit", { method: "PATCH", body: JSON.stringify(body) }),

  // Phase 3 Financial APIs
  listCapitalizations: () => apiRequest<AssetCapitalizationDto[]>("/api/assets/capitalization"),
  createCapitalization: (body: Record<string, unknown>) =>
    apiRequest<AssetCapitalizationDto>("/api/assets/capitalization", { method: "POST", body: JSON.stringify(body) }),
  updateCapitalization: (body: { id: string; status: string; comment?: string }) =>
    apiRequest<AssetCapitalizationDto & { approvalNote?: string | null; final?: boolean }>("/api/assets/capitalization", { method: "PATCH", body: JSON.stringify(body) }),

  listDepreciationRuns: () => apiRequest<AssetDepreciationRunDto[]>("/api/assets/depreciation"),
  previewDepreciation: (periodType: string, periodKey?: string, bookType?: string) =>
    apiRequest<AssetDepreciationPreviewDto>(`/api/assets/depreciation${qs({ preview: "1", periodType, periodKey, bookType })}`),
  postDepreciationRun: (body: { periodKey: string; periodType: string; bookType: string }) =>
    apiRequest<AssetDepreciationRunDto>("/api/assets/depreciation", { method: "POST", body: JSON.stringify(body) }),
  reverseDepreciationRun: (id: string) =>
    apiRequest<{ reversed: boolean }>("/api/assets/depreciation", { method: "PATCH", body: JSON.stringify({ id, action: "REVERSE" }) }),

  listValuations: () => apiRequest<AssetValuationDto[]>("/api/assets/revaluation"),
  createValuation: (body: Record<string, unknown>) =>
    apiRequest<AssetValuationDto>("/api/assets/revaluation", { method: "POST", body: JSON.stringify(body) }),
  updateValuation: (body: { id: string; status: string; comment?: string }) =>
    apiRequest<AssetValuationDto & { approvalNote?: string | null; final?: boolean }>("/api/assets/revaluation", { method: "PATCH", body: JSON.stringify(body) }),

  listDisposals: () => apiRequest<AssetDisposalDto[]>("/api/assets/disposal"),
  createDisposal: (body: Record<string, unknown>) =>
    apiRequest<AssetDisposalDto>("/api/assets/disposal", { method: "POST", body: JSON.stringify(body) }),
  updateDisposal: (body: { id: string; status: string; comment?: string }) =>
    apiRequest<AssetDisposalDto & { approvalNote?: string | null; final?: boolean }>("/api/assets/disposal", { method: "PATCH", body: JSON.stringify(body) }),
};
