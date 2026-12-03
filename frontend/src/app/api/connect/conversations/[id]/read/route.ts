import { NextResponse } from "next/server";
import { getConnectPool } from "@/lib/connect/db";
import { getConnectAuthUser } from "@/lib/connect/auth";
import { broadcastToConversation, conversationAccess, MEMBER_MATCH } from "@/lib/connect/realtime";
import { connectRoute } from "@/lib/connect/route";

async function handlePOST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const user = await getConnectAuthUser(req);
    if (!user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    // Only members can mark a conversation read (and announce a seen receipt in it).
    const access = await conversationAccess(id, user.id);
    if (!access.exists) {
      return NextResponse.json({ success: false, error: "Conversation not found" }, { status: 404 });
    }
    if (!access.isMember) {
      return NextResponse.json({ success: false, error: "You are not a member of this conversation." }, { status: 403 });
    }

    const pool = getConnectPool();

    // 1. Find the latest message in this conversation
    const latestMsgRes = await pool.query(
      `SELECT id FROM connect_messages
       WHERE conversation_id = $1::uuid
       ORDER BY created_at DESC
       LIMIT 1;`,
      [id]
    );

    if (latestMsgRes.rowCount && latestMsgRes.rowCount > 0) {
      // 2. Update last_read_message_id for this member
      await pool.query(
        `UPDATE connect_conversation_members cm
         SET last_read_message_id = $1::uuid
         WHERE cm.conversation_id = $2::uuid AND cm.left_at IS NULL AND ${MEMBER_MATCH("$3")};`,
        [latestMsgRes.rows[0].id, id, user.id]
      );
    }

    // 3. Seen receipt, to the conversation's members only
    await broadcastToConversation(id, "messages-seen", {
      conversationId: id,
      readerId: user.id,
      readerName: user.name,
      timestamp: Date.now(),
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error marking messages as read:", error);
    return NextResponse.json(
      { success: false, error: "Failed to mark messages as read" },
      { status: 500 }
    );
  }
}

export const POST = connectRoute("configuration:write", handlePOST);
