import { apiRequest } from "@/lib/api/client";
import type { CounterInput, PosCounter, PosPaymentMethod, PosPaymentSplit, PosQuote, PosSale, PosTable } from "../schemas/pos.schema";
import type { PosDashboard } from "../server/pos-reports.service";
import type { PosReportTab, ReportResult } from "../server/pos-report-engine";

export interface PosReportOptions {
  reportTypes: Record<PosReportTab, { id: string; label: string }[]>;
  businessUnits: { id: string; name: string }[];
  counters: { id: string; code: string; name: string; businessUnitId: string }[];
}

export interface CatalogItem {
  id: string;
  code: string;
  name: string;
  imageUrl?: string | null;
  uom: string;
  category: string;
  rate: number;
  isService?: boolean;
  inStock: number;
}

export interface SalePayload {
  counterId: string;
  customerName?: string;
  customerMobile?: string;
  tableRef?: string;
  discount: number;
  vatPercent: number;
  paymentMethod: PosPaymentMethod;
  paidAmount: number;
  paymentSplits?: PosPaymentSplit[];
  voucherCode?: string;
  redeemPoints?: number;
  redeemOtp?: string;
  managerPin?: string;
  orderType?: import("../schemas/pos-orders.schema").PosOrderType;
  lines: { itemId: string; qty: number; rate: number; discount: number }[];
}

export type QuotePayload = Omit<SalePayload, "paymentMethod" | "paidAmount">;

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });
const query = (q: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])).toString();

export const posApi = {
  terminalCounters: () => apiRequest<PosCounter[]>("/api/pos/terminal"),
  catalog: (counterId: string) => apiRequest<CatalogItem[]>(`/api/pos/terminal/catalog?${query({ counterId })}`),
  counterSales: (counterId: string) => apiRequest<PosSale[]>(`/api/pos/terminal/sales?${query({ counterId })}`),
  quote: (payload: QuotePayload) => apiRequest<PosQuote>("/api/pos/terminal/quote", json("POST", payload)),
  tables: (counterId: string) => apiRequest<PosTable[]>(`/api/pos/terminal/tables?${query({ counterId })}`),
  sell: (payload: SalePayload, deviceToken?: string | null) =>
    apiRequest<PosSale>("/api/pos/terminal", { ...json("POST", payload), headers: deviceToken ? { "x-pos-device": deviceToken } : undefined }),
  /** Records a terminal event for the Data Log report; never blocks the cashier. */
  log: (entry: { counterId: string; type: "DELETE_ITEM" | "SALES_PAGE_CLEAR"; itemId?: string; itemName?: string; qty?: number; amount?: number; customer?: string }) =>
    apiRequest<void>("/api/pos/terminal/log", json("POST", entry)).catch(() => undefined),
  activateDevice: (input: { key: string; counterId: string; name: string }) =>
    apiRequest<{ deviceId: string; deviceToken: string }>("/api/pos/terminal/activate", json("POST", input)),
  voidSale: (id: string, reason: string, managerPin?: string | null) =>
    apiRequest<PosSale>(`/api/pos/terminal/${id}/cancel`, json("POST", { reason, managerPin: managerPin || undefined })),
  counters: () => apiRequest<PosCounter[]>("/api/pos/setup/counters"),
  setupRecords: <T>(kind: string, businessUnitId?: string) =>
    apiRequest<T[]>(`/api/pos/setup/records/${kind}?${query({ businessUnitId })}`),
  createCounter: (input: CounterInput) => apiRequest<PosCounter>("/api/pos/setup/counters", json("POST", input)),
  updateCounter: (id: string, patch: Partial<CounterInput> & { isActive?: boolean }) =>
    apiRequest<PosCounter>(`/api/pos/setup/counters/${id}`, json("PATCH", patch)),
  dashboard: (q: { from: string; to: string; year: number }) => apiRequest<PosDashboard>(`/api/pos/dashboard?${query(q)}`),
  reportOptions: () => apiRequest<PosReportOptions>("/api/pos/reports/options"),
  report: (q: { tab: PosReportTab; type: string; from: string; to: string; businessUnitId?: string; counterId?: string; viewBy?: string }) =>
    apiRequest<ReportResult>(`/api/pos/reports?${query(q)}`),
};

export interface DeleteHistoryRow {
  id: string;
  date: string;
  transactionCode: string;
  transactionType: string;
  actionBy: string;
  reason: string;
  amount: number;
  saleId: string | null;
}

export interface DeletedSale {
  number: string;
  soldAt: string;
  counter: string;
  customer: string;
  createdBy: string;
  status: string;
  voidedBy: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  subtotal: number;
  discount: number;
  vatAmount: number;
  total: number;
  lines: { code: string; name: string; uom: string; qty: number; rate: number; discount: number; amount: number }[];
}

export const posHistoryApi = {
  purchaseReport: (q: { basedOn: string; view: string; from: string; to: string; businessUnitId?: string }) =>
    apiRequest<ReportResult>(`/api/pos/purchase-report?${query(q)}`),
  deleteHistory: (q: { from: string; to: string; deletedBy?: string }) =>
    apiRequest<{ rows: DeleteHistoryRow[]; users: string[] }>(`/api/pos/transaction-delete-history?${query(q)}`),
  deletedSale: (saleId: string) => apiRequest<DeletedSale>(`/api/pos/transaction-delete-history/${saleId}`),
};
