import { NextResponse } from "next/server";
import { getConnectAuthUser } from "@/lib/connect/auth";
import { getPusherServer } from "@/lib/connect/pusher-server";
import { conversationAccess, isUuid, PRESENCE_CHANNEL } from "@/lib/connect/realtime";
import { connectRoute } from "@/lib/connect/route";

/**
 * Signs Pusher private-channel subscriptions for Bridge Connect.
 *  - private-presence: any signed-in user (online / offline changes).
 *  - private-user-{id}: only the signed-in user themself.
 *  - private-chat-{id}: only active members of that conversation.
 */
async function handlePOST(req: Request) {
  const user = await getConnectAuthUser(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const pusher = getPusherServer();
  if (!pusher) return NextResponse.json({ error: "Realtime is not configured" }, { status: 503 });

  const form = new URLSearchParams(await req.text());
  const socketId = form.get("socket_id") ?? "";
  const channel = form.get("channel_name") ?? "";
  if (!/^\d+\.\d+$/.test(socketId) || !channel) {
    return NextResponse.json({ error: "Invalid subscription request" }, { status: 400 });
  }

  let allowed = false;
  if (channel === PRESENCE_CHANNEL) {
    allowed = true; // any signed-in user (the directory is visible to them too)
  } else if (channel.startsWith("private-user-")) {
    allowed = channel.slice("private-user-".length) === user.id;
  } else if (channel.startsWith("private-chat-")) {
    const conversationId = channel.slice("private-chat-".length);
    allowed = isUuid(conversationId) && (await conversationAccess(conversationId, user.id)).isMember;
  }

  if (!allowed) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return NextResponse.json(pusher.authorizeChannel(socketId, channel));
}

export const POST = connectRoute("employees:read", handlePOST);
