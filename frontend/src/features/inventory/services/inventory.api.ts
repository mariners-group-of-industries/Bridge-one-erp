import { apiRequest } from "@/lib/api/client";
import type { InventoryDocSlug, InventoryDocument } from "../schemas/document.schema";
import type { InventoryOverview, InventoryReportRow, ItemStockDetails, LedgerRow } from "../server/overview.service";

export interface WarehouseOption {
  id: string;
  name: string;
  officeId: string;
  officeName: string;
  businessUnitId: string;
}

export interface ItemOption {
  id: string;
  code: string;
  name: string;
  uom: string;
  businessUnitId: string;
  itemType: string | null;
  /** Category path: Category → Sub Category → Minor Category. */
  category: string;
  subCategory: string | null;
  minorCategory: string | null;
  costPrice: number | null;
  tradePrice: number | null;
  mrp: number | null;
  altUom: string | null;
  altUomFactor: number | null;
  /** Suppliers this item was received from (goods receipts). */
  supplierIds: string[];
  barcode: string | null;
  /** Empty = all warehouses; non-empty = restricted to these warehouse IDs. */
  allowedWarehouseIds?: string[];
}

export interface NamedOption {
  id: string;
  code: string;
  name: string;
}

export interface InventoryMasters {
  warehouses: WarehouseOption[];
  items: ItemOption[];
  employees: Array<{ id: string; code: string; name: string; department: string | null; phone: string | null }>;
  salesOrders: Array<{ id: string; number: string }>;
  suppliers: NamedOption[];
  projects: NamedOption[];
  expenseHeads: NamedOption[];
  /** Company name and address for report headers. */
  company: { name: string; address: string } | null;
  /** Vehicles entered on earlier gate passes. */
  vehicles: { number: string; name: string }[];
}

export interface StockOnHand {
  warehouseId: string;
  itemId: string;
  qty: number;
}

export interface DocumentLineInput {
  itemId: string;
  qty: number;
  toItemId?: string;
  toQty?: number;
  remarks?: string;
}

export interface DocumentInput {
  docDate: string;
  expectedDate?: string;
  warehouseId?: string;
  toWarehouseId?: string;
  requestId?: string;
  subtype?: string;
  partyName?: string;
  reference?: string;
  remarks?: string;
  meta?: Record<string, string>;
  lines: DocumentLineInput[];
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });
const query = (q: Record<string, string | undefined>) =>
  new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== "") as [string, string][]).toString();

export const inventoryApi = {
  masters: () => apiRequest<InventoryMasters>("/api/inventory/masters"),
  stock: (warehouseId?: string) => apiRequest<StockOnHand[]>(`/api/inventory/stock?${query({ warehouseId })}`),
  list: (slug: InventoryDocSlug, q: { from?: string; to?: string; status?: string } = {}) =>
    apiRequest<InventoryDocument[]>(`/api/inventory/${slug}?${query(q)}`),
  create: (slug: InventoryDocSlug, input: DocumentInput) => apiRequest<InventoryDocument>(`/api/inventory/${slug}`, json("POST", input)),
  review: (slug: InventoryDocSlug, id: string, decision: "approve" | "reject", comment?: string) =>
    apiRequest<InventoryDocument>(`/api/inventory/${slug}/${id}/${decision}`, json("POST", { comment })),
  receive: (id: string, lines: { lineId: string; receivedQty: number }[], receiveDate?: string) =>
    apiRequest<InventoryDocument>(`/api/inventory/transfer/${id}/receive`, json("POST", { lines, receiveDate })),
  /** URL of the Excel bulk-import template for a page. */
  importTemplateUrl: (slug: InventoryDocSlug) => `/api/inventory/${slug}/import`,
  /** Uploads a filled template; rows that fail validation are skipped and reported. */
  importFile: (slug: InventoryDocSlug, file: File) => {
    const form = new FormData();
    form.set("file", file);
    return apiRequest<{ created: number; errors: { row: number; message: string }[] }>(`/api/inventory/${slug}/import`, { method: "POST", body: form });
  },
  /** Uploads a store issue attachment (PDF or image, at most 5 MB). */
  uploadIssueAttachment: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return apiRequest<{ id: string; originalName: string; mimeType: string; size: number }>("/api/inventory/store-issue/attachments", { method: "POST", body: form });
  },
  completeGatePass: (id: string) => apiRequest<InventoryDocument>(`/api/inventory/gate-in-out/${id}/complete`, json("POST", {})),
  overview: (q: { from: string; to: string; warehouseId?: string; officeId?: string; category?: string }) =>
    apiRequest<InventoryOverview>(`/api/inventory/overview?${query(q)}`),
  ledger: (q: { from: string; to: string; warehouseId?: string; warehouseIds?: string[]; officeIds?: string[]; category?: string; itemId?: string }) =>
    apiRequest<LedgerRow[]>(
      `/api/inventory/stock-ledger?${query({
        from: q.from,
        to: q.to,
        warehouseId: q.warehouseId,
        warehouseIds: q.warehouseIds?.length ? q.warehouseIds.join(",") : undefined,
        officeIds: q.officeIds?.length ? q.officeIds.join(",") : undefined,
        category: q.category,
        itemId: q.itemId,
      })}`,
    ),
  itemDetails: (q: { from: string; to: string; itemId: string; warehouseId?: string; warehouseIds?: string[]; officeIds?: string[] }) =>
    apiRequest<ItemStockDetails>(
      `/api/inventory/stock-ledger?${query({
        mode: "item-details",
        from: q.from,
        to: q.to,
        itemId: q.itemId,
        warehouseId: q.warehouseId,
        warehouseIds: q.warehouseIds?.length ? q.warehouseIds.join(",") : undefined,
        officeIds: q.officeIds?.length ? q.officeIds.join(",") : undefined,
      })}`,
    ),
  inventoryReport: (q: { from: string; to: string; warehouseId?: string; warehouseIds?: string[]; category?: string }) =>
    apiRequest<InventoryReportRow[]>(
      `/api/inventory/inventory-reports?${query({
        from: q.from,
        to: q.to,
        warehouseId: q.warehouseId,
        warehouseIds: q.warehouseIds?.length ? q.warehouseIds.join(",") : undefined,
        category: q.category,
      })}`,
    ),
  transferReport: (q: { from?: string; to?: string }) =>
    apiRequest<{ transfers: InventoryDocument[]; requests: InventoryDocument[] }>(`/api/inventory/transfer-report?${query(q)}`),
};

/** Status names the inventory screens show. */
export const STATUS_LABEL: Record<InventoryDocument["status"], string> = {
  PENDING: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  IN_TRANSIT: "In Transit",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

/** Pending, but some approval stages have already signed (iBOS "In Review"). */
export const inReview = (d: Pick<InventoryDocument, "status" | "reviewComment">) => d.status === "PENDING" && !!d.reviewComment;

/** "YYYY-MM-DD" → "DD-MM-YYYY", as the inventory tables show dates. */
export const dmy = (date: string | null | undefined) => (date ? date.split("-").reverse().join("-") : "");
/** Local calendar date "YYYY-MM-DD". (toISOString is UTC: in Bangladesh, before 6 am it gave
 * yesterday, so today's transfers and issues fell outside the default report period.) */
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const today = () => localDay(new Date());
export const monthAgo = () => {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return localDay(d);
};
