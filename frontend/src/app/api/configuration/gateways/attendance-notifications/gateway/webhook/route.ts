import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyGatewayBearerToken } from "@/features/configuration/gateways/attendance-notifications/server/whatsapp-gateway.client";
import {
  processPendingAttendanceNotificationsDetailed,
  recordGatewayDeliveryAck,
} from "@/features/configuration/gateways/attendance-notifications/server/attendance-notification.service";

const webhookSchema = z.object({
  event: z.enum(["CONNECTED", "TICK", "MESSAGE_ACK"]),
  messageId: z.string().max(200).optional(),
  ack: z.number().int().optional(),
  phone: z.string().max(60).nullable().optional(),
});

/**
 * Server-to-server callback from the standalone whatsapp-gateway process.
 * Authenticated with constant-time Bearer WHATSAPP_GATEWAY_TOKEN (returns 401 otherwise).
 */
export async function POST(request: Request) {
  if (!verifyGatewayBearerToken(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const raw = await request.json().catch(() => null);
  const parsed = webhookSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid webhook payload" }, { status: 400 });
  }

  const { event, messageId, ack } = parsed.data;
  if (event === "MESSAGE_ACK" && messageId && typeof ack === "number") {
    const updated = await recordGatewayDeliveryAck(messageId, ack);
    return NextResponse.json({ ok: true, updated });
  }

  // CONNECTED or TICK: drain eligible today's pending/retryable notifications (historical ones auto-expire).
  const result = await processPendingAttendanceNotificationsDetailed(30);
  return NextResponse.json({ ok: true, ...result });
}
