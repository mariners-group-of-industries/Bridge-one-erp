import { apiRequest } from "@/lib/api/client";
import type { PosOrderDto } from "../schemas/pos-orders.schema";
import type { QrLinks } from "../schemas/pos-qr.schema";

export const posQrApi = {
  links: (counterId: string) => apiRequest<QrLinks>("/api/pos/qr-menu/links", { method: "POST", body: JSON.stringify({ counterId }) }),
  waiting: (counterId?: string) => apiRequest<PosOrderDto[]>(`/api/pos/qr-menu/orders${counterId ? `?counterId=${counterId}` : ""}`),
  accept: (id: string) => apiRequest<{ order: PosOrderDto; merged: boolean }>(`/api/pos/qr-menu/orders/${id}/accept`, { method: "POST" }),
  decline: (id: string, reason: string) =>
    apiRequest<PosOrderDto>(`/api/pos/qr-menu/orders/${id}/decline`, { method: "POST", body: JSON.stringify({ reason }) }),
};
