import { apiRequest } from "@/lib/api/client";
import type { DisplayLink } from "../schemas/pos-display.schema";
import type { PosOrderDto, PosOrderType, PosSessionDto, PosTableStatus, PosTicketDto, PosTicketStatus } from "../schemas/pos-orders.schema";
import type { PosPaymentMethod, PosSale } from "../schemas/pos.schema";

const qs = (q: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

const deviceHeaders = (deviceToken?: string | null) => (deviceToken ? { "x-pos-device": deviceToken } : undefined);

export interface CreateOrderPayload {
  counterId: string;
  orderType: PosOrderType;
  tables?: { id: string; name: string }[];
  guestCount?: number | null;
  customerName?: string | null;
  customerMobile?: string | null;
  deliveryAddress?: string | null;
  note?: string | null;
  lines: { itemId: string; qty: number; note?: string | null }[];
  hold?: boolean;
  sendToKitchen?: boolean;
}

export interface UpdateOrderPayload {
  orderType?: PosOrderType;
  tables?: { id: string; name: string }[];
  guestCount?: number | null;
  customerName?: string | null;
  customerMobile?: string | null;
  deliveryAddress?: string | null;
  note?: string | null;
  pendingLines?: { itemId: string; qty: number; note?: string | null }[];
  hold?: boolean;
  sendToKitchen?: boolean;
}

export interface BillOrderPayload {
  discount: number;
  vatPercent: number;
  paymentMethod: PosPaymentMethod;
  paidAmount: number;
  voucherCode?: string | null;
  redeemPoints?: number;
  redeemOtp?: string | null;
  customerName?: string | null;
  customerMobile?: string | null;
}

export const posOrdersApi = {
  sessions: (q: { from?: string; to?: string; counterId?: string; status?: string }) => apiRequest<PosSessionDto[]>(`/api/pos/sessions${qs(q)}`),
  session: (id: string) => apiRequest<PosSessionDto>(`/api/pos/sessions/${id}`),
  currentSession: (counterId: string) => apiRequest<PosSessionDto | null>(`/api/pos/terminal/session${qs({ counterId })}`),
  openSession: (input: { counterId: string; openingCash: number; openingNote?: string }, deviceToken?: string | null) =>
    apiRequest<PosSessionDto>("/api/pos/terminal/session", { method: "POST", body: JSON.stringify(input), headers: deviceHeaders(deviceToken) }),
  closeSession: (input: { counterId: string; closingCash: number; closingNote?: string }, deviceToken?: string | null) =>
    apiRequest<PosSessionDto>("/api/pos/terminal/session/close", { method: "POST", body: JSON.stringify(input), headers: deviceHeaders(deviceToken) }),
  floor: (counterId: string) => apiRequest<PosTableStatus[]>(`/api/pos/terminal/floor${qs({ counterId })}`),
  orders: (q: { counterId?: string; status?: string; from?: string }) => apiRequest<PosOrderDto[]>(`/api/pos/terminal/orders${qs(q)}`),
  order: (id: string) => apiRequest<PosOrderDto>(`/api/pos/terminal/orders/${id}`),
  createOrder: (input: CreateOrderPayload, deviceToken?: string | null) =>
    apiRequest<PosOrderDto>("/api/pos/terminal/orders", { method: "POST", body: JSON.stringify(input), headers: deviceHeaders(deviceToken) }),
  updateOrder: (id: string, input: UpdateOrderPayload, deviceToken?: string | null) =>
    apiRequest<PosOrderDto>(`/api/pos/terminal/orders/${id}`, { method: "PATCH", body: JSON.stringify(input), headers: deviceHeaders(deviceToken) }),
  billOrder: (id: string, input: BillOrderPayload, deviceToken?: string | null) =>
    apiRequest<{ order: PosOrderDto; sale: PosSale }>(`/api/pos/terminal/orders/${id}/bill`, {
      method: "POST",
      body: JSON.stringify(input),
      headers: deviceHeaders(deviceToken),
    }),
  cancelOrder: (id: string, reason: string) =>
    apiRequest<PosOrderDto>(`/api/pos/terminal/orders/${id}/cancel`, { method: "POST", body: JSON.stringify({ reason }) }),
  tickets: (q: { counterId?: string; status?: string; sinceHours?: number }) => apiRequest<PosTicketDto[]>(`/api/pos/terminal/kitchen${qs(q)}`),
  setTicketStatus: (id: string, status: PosTicketStatus) =>
    apiRequest<PosTicketDto>(`/api/pos/terminal/kitchen/${id}`, { method: "PATCH", body: JSON.stringify({ status }) }),
  displayLink: (counterId: string, includeDineIn: boolean) =>
    apiRequest<DisplayLink>("/api/pos/terminal/display-link", { method: "POST", body: JSON.stringify({ counterId, includeDineIn }) }),
};
