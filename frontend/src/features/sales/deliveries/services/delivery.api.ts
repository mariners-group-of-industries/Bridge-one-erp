import { apiRequest } from "@/lib/api/client";
import { downloadFile } from "@/lib/download";
// Type only: erased at build time, so no server code reaches the browser.
import type { DeliveryPrintContext } from "./delivery-pdf";
import type {
  ApprovedOrderQuery,
  ApprovedOrderRow,
  DeliveryDetail,
  DeliveryInput,
  DeliveryList,
  DeliveryListQuery,
  OrderForDelivery,
  PendingNote,
  StockAdjustmentInput,
  StockLevel,
  StockSummary,
  WarehouseOption,
} from "../schemas/delivery.schema";
import type { DriverOption, VehicleInput, VehicleOption, VehicleRow } from "../schemas/vehicle.schema";

const BASE = "/api/sales/deliveries";
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

function query(values: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== "" && value !== false) params.set(key, String(value));
  }
  return params.size ? `?${params}` : "";
}

export const fetchApprovedOrders = (filters: ApprovedOrderQuery) => apiRequest<ApprovedOrderRow[]>(`${BASE}/approved-orders${query(filters)}`);
export const fetchOrderForDelivery = (orderId: string, asOf: string, editing?: string) =>
  apiRequest<OrderForDelivery>(`${BASE}/orders/${orderId}${query({ asOf, editing })}`);
export const setPendingReason = (orderId: string, reasonId: string | null) =>
  apiRequest<void>(`${BASE}/orders/${orderId}/pending-reason`, json("PUT", { reasonId }));

export const fetchDeliveries = (filters: DeliveryListQuery) => apiRequest<DeliveryList>(`${BASE}${query(filters)}`);
export const fetchDelivery = (id: string) => apiRequest<DeliveryDetail>(`${BASE}/${id}`);
/** Letterhead and signers for the browser print pages. */
export const fetchDeliveryPrintContext = (id: string) => apiRequest<DeliveryPrintContext>(`${BASE}/${id}/print-context`);
export const createDelivery = (input: DeliveryInput) => apiRequest<DeliveryDetail>(BASE, json("POST", input));
export const updateDelivery = (id: string, version: string, data: DeliveryInput) =>
  apiRequest<DeliveryDetail>(`${BASE}/${id}`, json("PUT", { version, data }));
export const deleteDelivery = (id: string, version: string, reason: string) =>
  apiRequest<void>(`${BASE}/${id}`, json("DELETE", { version, reason }));
export const updateDeliveryReferences = (id: string, values: Record<string, unknown>) =>
  apiRequest<DeliveryDetail>(`${BASE}/${id}`, json("PATCH", values));
/** The delivery challan PDF: opened to print, or saved with `download`. */
const pdfQuery = (download: boolean, plain: boolean) => {
  const params = [download && "download=1", plain && "plain=1"].filter(Boolean).join("&");
  return params ? `?${params}` : "";
};
/** Delivery Challan PDF (`plain`: without the letterhead, for pre-printed pads). */
export const challanPdfUrl = (id: string, download = false, plain = false) => `${BASE}/${id}/challan-pdf${pdfQuery(download, plain)}`;
/** Sales Invoice PDF (`plain`: without the letterhead). */
export const invoicePdfUrl = (id: string, download = false, plain = false) => `${BASE}/${id}/invoice-pdf${pdfQuery(download, plain)}`;
export const mushakPdfUrl = (id: string, download = false) => `${BASE}/${id}/mushak-pdf${pdfQuery(download, false)}`;
export const confirmDelivery = (
  id: string,
  version: string,
  actualDeliveryDate: string,
  actualDeliveryTime: string | null,
  returns: { deliveryLineId: string; qty: number }[] = [],
) => apiRequest<DeliveryDetail>(`${BASE}/${id}/confirm`, json("POST", { version, actualDeliveryDate, actualDeliveryTime, returns }));

export const fetchWarehouses = () => apiRequest<WarehouseOption[]>("/api/sales/warehouses");
export const fetchStock = (warehouseId: string, itemIds: string[]) =>
  apiRequest<StockLevel[]>(`/api/sales/stock${query({ warehouseId, itemIds: itemIds.join(",") })}`);
export const adjustStock = (input: StockAdjustmentInput) => apiRequest<void>("/api/sales/stock", json("POST", input));
export const fetchItemStock = (itemId: string) => apiRequest<StockSummary>(`/api/sales/items/${itemId}/stock`);

export const fetchPendingNotes = (orderId: string) => apiRequest<PendingNote[]>(`${BASE}/orders/${orderId}/pending-reason`);
export const addPendingNote = (orderId: string, reason: string) =>
  apiRequest<PendingNote[]>(`${BASE}/orders/${orderId}/pending-reason`, json("POST", { reason }));

/** Active vehicles of one business unit, or of every unit in scope when none is given. */
export const fetchVehicles = (businessUnitId?: string) => apiRequest<VehicleOption[]>(`/api/sales/vehicles${query({ businessUnitId })}`);
export const createVehicle = (input: VehicleInput) => apiRequest<VehicleOption>("/api/sales/vehicles", json("POST", input));
/** The Vehicles tab: active vehicles with who added them. */
export const fetchVehicleRows = (businessUnitId?: string) => apiRequest<VehicleRow[]>(`/api/sales/vehicles/list${query({ businessUnitId })}`);
export const updateVehicle = (id: string, input: VehicleInput) => apiRequest<VehicleOption>(`/api/sales/vehicles/${id}`, json("PUT", input));
export const deleteVehicle = (id: string) => apiRequest<{ vehicleNumber: string }>(`/api/sales/vehicles/${id}`, { method: "DELETE" });
export const searchDrivers = (businessUnitId: string, search: string) =>
  apiRequest<DriverOption[]>(`/api/sales/drivers${query({ businessUnitId, search })}`);

/** Excel (.xlsx) of a Sales Delivery tab for the same filters. */
export const downloadDeliveryExcel = (tab: "approved" | "deliveries" | "exchanges" | "challans", filters: Record<string, unknown>) =>
  downloadFile(`${BASE}/export${query({ ...filters, tab })}`, `sales-delivery-${tab}.xlsx`);
