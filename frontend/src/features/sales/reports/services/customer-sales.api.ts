import { apiRequest } from "@/lib/api/client";
import type { CustomerLedger, CustomerLedgerQuery, CustomerSalesQuery, CustomerSalesReport, JournalDetail, SalesAreaTree } from "../schemas/customer-sales.schema";

const BASE = "/api/sales/reports/customer-sales";

function query(filters: Record<string, unknown>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== null && value !== "" && value !== false) params.set(key, String(value));
  }
  return params.toString();
}

export const fetchCustomerSales = (filters: CustomerSalesQuery) => apiRequest<CustomerSalesReport>(`${BASE}?${query(filters)}`);
export const fetchCustomerLedger = (filters: CustomerLedgerQuery) => apiRequest<CustomerLedger>(`${BASE}/ledger?${query(filters)}`);
export const fetchSalesAreaTree = () => apiRequest<SalesAreaTree>(`${BASE}/areas`);
export const fetchSalesJournal =(voucherId: string) => apiRequest<JournalDetail>(`${BASE}/vouchers/${voucherId}`);
