import { apiRequest } from "@/lib/api/client";
import type { DisplayLink } from "../schemas/pos-display.schema";
import type { PosOrderDto, PosSessionDto, PosTicketDto, PosTicketStatus } from "../schemas/pos-orders.schema";

const qs = (q: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const posOrdersApi = {
  sessions: (q: { from?: string; to?: string; counterId?: string; status?: string }) => apiRequest<PosSessionDto[]>(`/api/pos/sessions${qs(q)}`),
  session: (id: string) => apiRequest<PosSessionDto>(`/api/pos/sessions/${id}`),
  orders: (q: { counterId?: string; status?: string; from?: string }) => apiRequest<PosOrderDto[]>(`/api/pos/terminal/orders${qs(q)}`),
  cancelOrder: (id: string, reason: string) =>
    apiRequest<PosOrderDto>(`/api/pos/terminal/orders/${id}/cancel`, { method: "POST", body: JSON.stringify({ reason }) }),
  tickets: (q: { counterId?: string; status?: string; sinceHours?: number }) => apiRequest<PosTicketDto[]>(`/api/pos/terminal/kitchen${qs(q)}`),
  setTicketStatus: (id: string, status: PosTicketStatus) =>
    apiRequest<PosTicketDto>(`/api/pos/terminal/kitchen/${id}`, { method: "PATCH", body: JSON.stringify({ status }) }),
  displayLink: (counterId: string, includeDineIn: boolean) =>
    apiRequest<DisplayLink>("/api/pos/terminal/display-link", { method: "POST", body: JSON.stringify({ counterId, includeDineIn }) }),
};
