import { NextResponse } from "next/server";
import { getConnectPool } from "@/lib/connect/db";
import { getConnectAuthUser } from "@/lib/connect/auth";
import { conversationAccess, isUuid } from "@/lib/connect/realtime";
import { connectRoute } from "@/lib/connect/route";

async function handleGET(req: Request) {
  try {
    const user = await getConnectAuthUser(req);
    if (!user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const pool = getConnectPool();
    const query = `
      SELECT 
        c.id,
        c.conversation_id AS "conversationId",
        c.started_by_id AS "startedById",
        c.type,
        c.status,
        c.started_at AS "startedAt",
        c.ended_at AS "endedAt",
        c.duration_sec AS "durationSec",
        conv.name AS "conversationName",
        conv.type AS "conversationType"
      FROM connect_calls c
      LEFT JOIN connect_conversations conv ON conv.id = c.conversation_id
      LEFT JOIN connect_conversation_members cm 
        ON cm.conversation_id = c.conversation_id 
        AND (cm.user_id = $1::uuid OR cm.employee_id = $1::uuid)
      WHERE c.started_by_id = $1::uuid OR cm.id IS NOT NULL
      ORDER BY c.started_at DESC
      LIMIT 50;
    `;
    const res = await pool.query(query, [user.id]);
    return NextResponse.json({ success: true, calls: res.rows });
  } catch (error) {
    console.error("Error fetching calls:", error);
    return NextResponse.json({ success: false, error: "Failed to fetch calls" }, { status: 500 });
  }
}

async function handlePOST(req: Request) {
  try {
    const user = await getConnectAuthUser(req);
    if (!user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const { conversationId, type, status, durationSec } = body;

    // Only members can log a call in a conversation; the id must be a real one.
    if (!isUuid(conversationId)) {
      return NextResponse.json({ success: false, error: "A valid conversationId is required" }, { status: 400 });
    }
    const access = await conversationAccess(conversationId, user.id);
    if (!access.exists) {
      return NextResponse.json({ success: false, error: "Conversation not found" }, { status: 404 });
    }
    if (!access.isMember) {
      return NextResponse.json({ success: false, error: "You are not a member of this conversation." }, { status: 403 });
    }
    const callType = type === "VIDEO" ? "VIDEO" : "AUDIO";
    const callStatus = ["RINGING", "ONGOING", "COMPLETED", "MISSED", "REJECTED"].includes(status) ? status : "COMPLETED";
    const seconds = Math.max(0, Math.min(Math.floor(Number(durationSec) || 0), 86_400));

    const pool = getConnectPool();
    const query = `
      INSERT INTO connect_calls (conversation_id, started_by_id, type, status, duration_sec, started_at, ended_at)
      VALUES ($1::uuid, $2::uuid, $3, $4, $5, CURRENT_TIMESTAMP - ($5 || ' seconds')::interval, CURRENT_TIMESTAMP)
      RETURNING *;
    `;
    const res = await pool.query(query, [
      conversationId,
      user.id,
      callType,
      callStatus,
      seconds,
    ]);
    return NextResponse.json({ success: true, call: res.rows[0] });
  } catch (error) {
    console.error("Error logging call:", error);
    return NextResponse.json({ success: false, error: "Failed to log call" }, { status: 500 });
  }
}

export const GET = connectRoute("employees:read", handleGET);
export const POST = connectRoute("configuration:write", handlePOST);
