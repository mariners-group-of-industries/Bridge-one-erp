import { NextResponse } from "next/server";
import { getConnectAuthUser } from "@/lib/connect/auth";
import { loadCallSdp, saveCallSdp } from "@/lib/connect/call-sdp";
import { getPusherServer } from "@/lib/connect/pusher-server";
import { broadcastToConversation, conversationAccess, isUuid } from "@/lib/connect/realtime";
import { connectRoute } from "@/lib/connect/route";

const SIGNAL_TYPES = new Set([
  "call-request",
  "call-accept",
  "call-reject",
  "call-hangup",
  "call-busy",
  "webrtc-offer",
  "webrtc-answer",
  "ice-candidate",
]);

/** Members only: a call signal can neither be read nor sent by someone outside the chat. */
async function requireMember(conversationId: unknown, userId: string): Promise<NextResponse | null> {
  if (!isUuid(conversationId)) {
    return NextResponse.json({ success: false, error: "A valid conversationId is required" }, { status: 400 });
  }
  const access = await conversationAccess(conversationId, userId);
  if (!access.exists) return NextResponse.json({ success: false, error: "Conversation not found" }, { status: 404 });
  if (!access.isMember) {
    return NextResponse.json({ success: false, error: "You are not a member of this conversation." }, { status: 403 });
  }
  return null;
}

async function handleGET(req: Request) {
  try {
    const user = await getConnectAuthUser(req);
    if (!user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const conversationId = new URL(req.url).searchParams.get("conversationId");
    const denied = await requireMember(conversationId, user.id);
    if (denied) return denied;

    const cached = await loadCallSdp(conversationId as string);
    if (!cached) {
      return NextResponse.json({ success: false, error: "No active SDP session description found" }, { status: 404 });
    }
    return NextResponse.json({ success: true, sdp: cached.sdp, type: cached.type, senderId: cached.senderId });
  } catch (error) {
    console.error("Error retrieving WebRTC call SDP:", error);
    return NextResponse.json({ success: false, error: "Failed to retrieve SDP" }, { status: 500 });
  }
}

async function handlePOST(req: Request) {
  try {
    const user = await getConnectAuthUser(req);
    if (!user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { conversationId, type, callType, sdp, candidate } = await req.json();
    if (typeof type !== "string" || !type) {
      return NextResponse.json({ success: false, error: "conversationId and type are required" }, { status: 400 });
    }
    if (!SIGNAL_TYPES.has(type)) {
      return NextResponse.json({ success: false, error: "Unknown signal type" }, { status: 400 });
    }
    const denied = await requireMember(conversationId, user.id);
    if (denied) return denied;

    if (!getPusherServer()) {
      return NextResponse.json({ success: false, error: "Pusher service unavailable" }, { status: 503 });
    }

    // Park the SDP in the database whenever present (it may be too big for Pusher).
    if (sdp) {
      if (JSON.stringify(sdp).length > 64_000) {
        return NextResponse.json({ success: false, error: "Session description too large" }, { status: 413 });
      }
      await saveCallSdp(conversationId, user.id, type, sdp);
    }

    const signalPayload = {
      conversationId,
      senderId: user.id,
      senderName: user.name,
      type,
      callType: callType === "video" ? "video" : "audio",
      sdp: sdp || null,
      candidate: candidate || null,
      hasRemoteSdp: false,
      timestamp: Date.now(),
    };
    // Pusher's ceiling is 10,240 bytes: past ~8 KB send a pointer and let the peer fetch it.
    if (JSON.stringify(signalPayload).length > 8000) {
      signalPayload.sdp = null;
      signalPayload.hasRemoteSdp = true;
    }

    // To this conversation's members only.
    await broadcastToConversation(conversationId, "call-signal", signalPayload);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error broadcasting WebRTC call signal:", error);
    return NextResponse.json({ success: false, error: "Failed to broadcast signal" }, { status: 500 });
  }
}

export const GET = connectRoute("employees:read", handleGET);
export const POST = connectRoute("configuration:write", handlePOST);
