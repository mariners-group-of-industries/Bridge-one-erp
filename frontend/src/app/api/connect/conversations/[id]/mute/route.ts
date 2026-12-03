import { NextResponse } from "next/server";
import { getConnectAuthUser } from "@/lib/connect/auth";
import { getConnectPool } from "@/lib/connect/db";
import { broadcastToUsers, conversationAccess, MEMBER_MATCH } from "@/lib/connect/realtime";
import { connectRoute } from "@/lib/connect/route";

/**
 * POST { muted: boolean } — mutes or unmutes a conversation for the caller only.
 * Muted chats raise no sound, pop-up or desktop notification (unread counts still grow).
 */
async function handlePOST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const user = await getConnectAuthUser(req);
    if (!user) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

    const access = await conversationAccess(id, user.id);
    if (!access.exists) return NextResponse.json({ success: false, error: "Conversation not found" }, { status: 404 });
    if (!access.isMember) {
      return NextResponse.json({ success: false, error: "You are not a member of this conversation." }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    if (typeof body?.muted !== "boolean") {
      return NextResponse.json({ success: false, error: "muted (true / false) is required" }, { status: 400 });
    }

    await getConnectPool().query(
      `UPDATE connect_conversation_members cm
       SET is_muted = $1, muted_until = NULL
       WHERE cm.conversation_id = $2::uuid AND cm.left_at IS NULL AND ${MEMBER_MATCH("$3")};`,
      [body.muted, id, user.id],
    );
    // The user's other open tabs / floating messenger pick up the change.
    await broadcastToUsers([user.id], "conversation-updated", { conversationId: id, muted: body.muted });

    return NextResponse.json({ success: true, muted: body.muted });
  } catch (error) {
    console.error("Error changing mute:", error);
    return NextResponse.json({ success: false, error: "Failed to change mute" }, { status: 500 });
  }
}

export const POST = connectRoute("configuration:write", handlePOST);
