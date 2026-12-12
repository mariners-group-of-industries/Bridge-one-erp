import { apiRequest } from "@/lib/api/client";
import type { ItemDetails, ReportQuery, ReportResult } from "../schemas/report.schema";

export const fetchReportItems = () => apiRequest<{ id: string; code: string; name: string }[]>("/api/sales/reports/items");
export const fetchReportItemDetails = (id: string) => apiRequest<ItemDetails>(`/api/sales/reports/items/${id}`);

export function fetchReport(filters: ReportQuery) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && value !== "" && value !== false) params.set(key, String(value));
  }
  return apiRequest<ReportResult>(`/api/sales/reports?${params}`);
}
