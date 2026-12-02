export interface AssetCategoryDto {
  id: string;
  businessUnitId: string;
  code: string;
  name: string;
  depreciationMethod: string;
  usefulLifeYears: number;
  depreciationRate: number;
  salvagePercent: number;
  description: string | null;
  isActive: boolean;
  assetCount?: number;
}

export interface AssetLocationDto {
  id: string;
  businessUnitId: string;
  officeId: string | null;
  officeName?: string | null;
  code: string;
  name: string;
  building: string | null;
  floor: string | null;
  room: string | null;
  isActive: boolean;
  assetCount?: number;
}

export interface AssetDto {
  id: string;
  businessUnitId: string;
  officeId: string | null;
  officeName?: string | null;
  department: string | null;
  assetTag: string;
  assetName: string;
  categoryId: string;
  categoryName?: string;
  categoryCode?: string;
  subCategory: string | null;
  description: string | null;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  barcode: string | null;
  locationId: string | null;
  locationName?: string | null;
  custodianEmployeeId: string | null;
  custodianName: string | null;
  supplierId: string | null;
  supplierName: string | null;
  acquisitionType: string;
  poNumber: string | null;
  grnNumber: string | null;
  invoiceNumber: string | null;
  purchaseDate: string | null;
  capitalizationDate: string | null;
  purchaseCost: number;
  capitalizedCost: number;
  salvageValue: number;
  usefulLifeYears: number;
  depreciationMethod: string;
  depreciationRate: number;
  accumulatedDepreciation: number;
  netBookValue: number;
  currencyCode: string;
  warrantyProvider: string | null;
  warrantyStartDate: string | null;
  warrantyExpiryDate: string | null;
  insurancePolicyNo: string | null;
  insuranceProvider: string | null;
  insuranceCoverage: number | null;
  insuranceExpiryDate: string | null;
  lifecycleStatus: string;
  allocationStatus: string;
  physicalCondition: string;
  remarks: string | null;
  tags: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssetAssignmentDto {
  id: string;
  assetId: string;
  assetTag?: string;
  assetName?: string;
  employeeId: string | null;
  employeeName: string;
  department: string | null;
  locationId: string | null;
  locationName: string | null;
  assignedDate: string;
  expectedReturnDate: string | null;
  returnedDate: string | null;
  handoverCondition: string;
  returnCondition: string | null;
  accessories: string | null;
  damageNotes: string | null;
  receivingOfficer: string | null;
  acknowledged: boolean;
  status: string;
  remarks: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface AssetTransferDto {
  id: string;
  transferNo: string;
  assetId: string;
  assetTag?: string;
  assetName?: string;
  transferType: string;
  fromLocationId: string | null;
  fromLocationName: string | null;
  toLocationId: string | null;
  toLocationName: string | null;
  fromEmployeeId: string | null;
  fromEmployeeName: string | null;
  toEmployeeId: string | null;
  toEmployeeName: string | null;
  fromDepartment: string | null;
  toDepartment: string | null;
  transferDate: string;
  receivedDate: string | null;
  status: string;
  reason: string | null;
  approvedBy: string | null;
  receivedBy: string | null;
  createdBy: string | null;
  createdAt: string;
  /** Stage a document waiting for approval is on (multilayer approval). */
  currentStage?: AssetApprovalStageInfo | null;
}

export interface AssetActivityLogDto {
  id: string;
  assetId: string;
  action: string;
  description: string;
  actorName: string | null;
  createdAt: string;
}

export interface AssetDetailDto extends AssetDto {
  assignments: AssetAssignmentDto[];
  transfers: AssetTransferDto[];
  activityLogs: AssetActivityLogDto[];
  maintenances?: AssetMaintenanceDto[];
  warranties?: AssetWarrantyInsuranceDto[];
}

export interface AssetMastersDto {
  businessUnits: { id: string; name: string; companyName: string }[];
  offices: { id: string; name: string; businessUnitId: string }[];
  employees: { id: string; code: string; name: string; department: string | null; officeId: string }[];
  suppliers: { id: string; code: string; name: string }[];
  categories: AssetCategoryDto[];
  locations: AssetLocationDto[];
}

export interface AssetOverviewDto {
  kpis: {
    totalAssets: number;
    acquisitionCost: number;
    netBookValue: number;
    accumulatedDepreciation: number;
    allocatedAssets: number;
    availableAssets: number;
    inTransitAssets: number;
    damagedAssets: number;
  };
  byCategory: { name: string; count: number; value: number; pct: number }[];
  alerts: {
    warrantyExpiring30d: number;
    insuranceExpiring30d: number;
    overdueReturns: number;
    pendingTransfers: number;
  };
  recentActivities: (AssetActivityLogDto & { assetTag: string; assetName: string })[];
}

export const LIFECYCLE_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "REGISTERED",
  "ACTIVE",
  "PENDING_DISPOSAL",
  "DISPOSED",
  "WRITTEN_OFF",
] as const;

export const ALLOCATION_STATUSES = [
  "UNASSIGNED",
  "AVAILABLE",
  "ALLOCATED",
  "IN_TRANSIT",
  "RETURNED",
] as const;

export const PHYSICAL_CONDITIONS = [
  "NEW",
  "GOOD",
  "FAIR",
  "POOR",
  "DAMAGED",
  "UNSERVICEABLE",
] as const;

export const DEPRECIATION_METHODS = [
  { value: "STRAIGHT_LINE", label: "Straight-Line Method" },
  { value: "REDUCING_BALANCE", label: "Reducing Balance Method" },
  { value: "UNITS_OF_PRODUCTION", label: "Units of Production" },
  { value: "MANUAL", label: "Manual Depreciation" },
  { value: "NON_DEPRECIABLE", label: "Non-Depreciable (Land)" },
] as const;

export const ACQUISITION_TYPES = [
  { value: "DIRECT_PURCHASE", label: "Direct Purchase" },
  { value: "PO_GRN", label: "Purchase Order / GRN" },
  { value: "OPENING_BALANCE", label: "Opening Balance / Existing Asset" },
  { value: "DONATION", label: "Donation or Gift" },
  { value: "INTER_COMPANY", label: "Inter-Company Acquisition" },
  { value: "SELF_CONSTRUCTED", label: "Self-Constructed Asset" },
  { value: "LEASE_ROU", label: "Lease / Right-of-Use Asset" },
] as const;

export const TRANSFER_TYPES = [
  { value: "EMPLOYEE_TO_EMPLOYEE", label: "Employee to Employee" },
  { value: "DEPARTMENT_TO_DEPARTMENT", label: "Department to Department" },
  { value: "BRANCH_TO_BRANCH", label: "Branch to Branch" },
  { value: "LOCATION_TO_LOCATION", label: "Location to Location" },
  { value: "COMPANY_TO_COMPANY", label: "Company to Company" },
] as const;

export function fmtBdt(amount: number): string {
  return `৳ ${Number(amount || 0).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}


// ── Phase 2 Types ────────────────────────────────────────────────────────────

export interface AssetApprovalStageInfo {
  stageNo: number;
  name: string;
  approvalOrder: string;
  stages: number;
}

export interface AssetRequisitionDto {
  id: string;
  requisitionNo: string;
  officeId?: string | null;
  requestedById?: string | null;
  department: string | null;
  requestedByName: string;
  categoryId: string | null;
  categoryName: string | null;
  itemName: string;
  specification: string | null;
  quantity: number;
  estimatedBudget: number;
  priority: string;
  purpose: string | null;
  requiredDate: string | null;
  stockAvailable: boolean;
  status: string;
  approvedBy: string | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  currentStage?: AssetApprovalStageInfo | null;
  createdAt: string;
  /** Requested items; the header itemName/quantity/estimatedBudget summarise them. */
  lines?: AssetRequisitionLineDto[];
}

export interface AssetRequisitionLineDto {
  id: string;
  lineNo: number;
  categoryId: string | null;
  categoryName: string | null;
  itemName: string;
  specification: string | null;
  quantity: number;
  estimatedBudget: number;
  stockAvailable: boolean;
  /** Units already given against this line (allocated, received or registered). */
  fulfilledQty?: number;
}

export interface AssetPurchaseOrderLineDto {
  id: string;
  orderId: string;
  categoryId: string | null;
  categoryName: string | null;
  itemName: string;
  brand: string | null;
  model: string | null;
  specification: string | null;
  quantity: number;
  receivedQuantity: number;
  unitPrice: number;
  vatPercent: number;
  lineTotal: number;
}

export interface AssetPurchaseOrderDto {
  id: string;
  businessUnitId: string;
  poNumber: string;
  requisitionId: string | null;
  requisitionNo: string | null;
  officeId: string | null;
  officeName: string | null;
  locationId: string | null;
  locationName: string | null;
  department: string | null;
  supplierId: string | null;
  supplierName: string;
  orderDate: string;
  expectedDeliveryDate: string | null;
  paymentTerms: string | null;
  currencyCode: string;
  subtotal: number;
  vatAmount: number;
  discountAmount: number;
  totalAmount: number;
  status: string;
  approvedBy: string | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  remarks: string | null;
  createdBy: string | null;
  createdAt: string;
  currentStage?: AssetApprovalStageInfo | null;
  lines: AssetPurchaseOrderLineDto[];
}

export interface AssetMaintenanceDto {
  id: string;
  workOrderNo: string;
  assetId: string;
  assetTag: string;
  assetName: string;
  maintenanceType: string;
  problemDescription: string;
  assignedTechnician: string | null;
  serviceVendor: string | null;
  scheduledDate: string;
  completionDate: string | null;
  spareParts: string | null;
  laborCost: number;
  partsCost: number;
  totalCost: number;
  downtimeHours: number;
  status: string;
  serviceReport: string | null;
  createdBy: string | null;
  createdAt: string;
  /** Stage a work order waiting for approval is on (multilayer approval). */
  currentStage?: AssetApprovalStageInfo | null;
}

export interface AssetMaintenanceScheduleDto {
  id: string;
  assetId: string;
  assetTag: string;
  assetName: string;
  title: string;
  maintenanceType: string;
  frequency: string;
  intervalValue: number;
  lastServiceDate: string | null;
  nextDueDate: string;
  assignedTo: string | null;
  estimatedCost: number;
  isActive: boolean;
  notes: string | null;
}

export interface AssetWarrantyInsuranceDto {
  id: string;
  assetId: string;
  assetTag: string;
  assetName: string;
  recordType: string;
  provider: string;
  policyNumber: string | null;
  coverageAmount: number;
  premiumAmount: number;
  startDate: string;
  expiryDate: string;
  claimStatus: string;
  claimNotes: string | null;
  status: string;
}

export interface AssetAuditItemDto {
  id: string;
  auditId: string;
  assetId: string | null;
  assetTag: string;
  assetName: string;
  expectedLocation: string | null;
  expectedCustodian: string | null;
  result: string;
  physicalCondition: string | null;
  verifiedAt: string | null;
  remarks: string | null;
}

export interface AssetAuditDto {
  id: string;
  auditNo: string;
  title: string;
  officeName: string | null;
  locationName: string | null;
  auditDate: string;
  auditorName: string;
  status: string;
  remarks: string | null;
  items: AssetAuditItemDto[];
  createdAt: string;
}

export const MAINTENANCE_TYPES = ["PREVENTIVE", "CORRECTIVE", "BREAKDOWN", "CONDITION_BASED", "INSPECTION"] as const;
export const WORK_ORDER_STATUSES = ["OPEN", "ASSIGNED", "IN_PROGRESS", "PENDING_PARTS", "COMPLETED", "VERIFIED", "CLOSED"] as const;
export const SCHEDULE_FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "HALF_YEARLY", "YEARLY", "RUNNING_HOURS", "MILEAGE"] as const;
export const AUDIT_RESULTS = ["PENDING_VERIFICATION", "VERIFIED", "LOCATION_MISMATCH", "CUSTODIAN_MISMATCH", "DAMAGED", "MISSING", "UNREGISTERED"] as const;


// ── Phase 3 Financial Types ──────────────────────────────────────────────────

export interface AssetCapitalizationDto {
  id: string;
  capitalizationNo: string;
  assetId: string;
  assetTag: string;
  assetName: string;
  capitalizationDate: string;
  availableForUseDate: string | null;
  isCwip: boolean;
  acquisitionCost: number;
  additionalCosts: number;
  capitalizedValue: number;
  glAssetAccount: string | null;
  glClearingAccount: string | null;
  journalVoucherRef: string | null;
  status: string;
  approvedBy: string | null;
  approvedAt: string | null;
  remarks: string | null;
  /** Stage a document waiting for approval is on (multilayer approval). */
  currentStage?: AssetApprovalStageInfo | null;
}

export interface AssetDepreciationEntryDto {
  id?: string;
  assetId: string;
  assetTag: string;
  assetName: string;
  method: string;
  openingNbv: number;
  depreciationAmount: number;
  closingNbv: number;
}

export interface AssetDepreciationRunDto {
  id: string;
  runNo: string;
  periodKey: string;
  periodType: string;
  bookType: string;
  runDate: string;
  assetCount: number;
  totalDepreciation: number;
  journalVoucherRef: string | null;
  status: string;
  postedBy: string | null;
  reversedBy: string | null;
  entries: AssetDepreciationEntryDto[];
}

export interface AssetDepreciationPreviewDto {
  assetCount: number;
  totalDepreciation: number;
  lines: AssetDepreciationEntryDto[];
}

export interface AssetValuationDto {
  id: string;
  valuationNo: string;
  assetId: string;
  assetTag: string;
  assetName: string;
  valuationType: string;
  valuationDate: string;
  previousNbv: number;
  newValue: number;
  adjustmentAmount: number;
  valuerName: string | null;
  reportReference: string | null;
  journalVoucherRef: string | null;
  status: string;
  approvedBy: string | null;
  remarks: string | null;
  /** Stage a document waiting for approval is on (multilayer approval). */
  currentStage?: AssetApprovalStageInfo | null;
}

export interface AssetDisposalDto {
  id: string;
  disposalNo: string;
  assetId: string;
  assetTag: string;
  assetName: string;
  disposalMethod: string;
  disposalDate: string;
  disposalReason: string;
  buyerName: string | null;
  netBookValue: number;
  saleProceeds: number;
  disposalExpenses: number;
  gainOrLoss: number;
  journalVoucherRef: string | null;
  status: string;
  approvedBy: string | null;
  /** Stage a document waiting for approval is on (multilayer approval). */
  currentStage?: AssetApprovalStageInfo | null;
}

export const DISPOSAL_METHODS = [
  { value: "SALE", label: "Sale" },
  { value: "SCRAP", label: "Scrap" },
  { value: "WRITE_OFF", label: "Write-off" },
  { value: "DONATION", label: "Donation" },
  { value: "TRADE_IN", label: "Trade-in" },
  { value: "LOST_WRITE_OFF", label: "Lost Asset Write-off" },
] as const;
