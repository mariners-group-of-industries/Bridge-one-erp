import { NextResponse } from "next/server";
import type { Actor } from "@/lib/auth/actor";
import { getConnectPool } from "@/lib/connect/db";
import { broadcastToConversation, isUuid, MEMBER_MATCH } from "@/lib/connect/realtime";

/** Shared rules for Connect groups: the caller's membership, admin rights, member list, chat notes. */

export type Params = { params: Promise<{ id: string }> };

export const MAX_GROUP_MEMBERS = 500;
export const bad = (status: number, error: string) => NextResponse.json({ success: false, error }, { status });

export interface Me {
  memberId: string;
  role: "ADMIN" | "MEMBER";
  type: string;
  name: string | null;
}

/** The caller's own active membership row in the conversation, or an error response. */
export async function loadMe(conversationId: string, actor: Actor): Promise<Me | NextResponse> {
  if (!isUuid(conversationId)) return bad(400, "Invalid conversation id.");
  const res = await getConnectPool().query(
    `SELECT c.type, cm.id AS "memberId", cm.role,
            COALESCE(u.name, e.name) AS name
     FROM connect_conversations c
     LEFT JOIN connect_conversation_members cm
       ON cm.conversation_id = c.id AND cm.left_at IS NULL AND ${MEMBER_MATCH("$2")}
     LEFT JOIN users u ON u.id = $2::uuid
     LEFT JOIN employees e ON e."userId" = $2::uuid
     WHERE c.id = $1::uuid
     LIMIT 1;`,
    [conversationId, actor.id],
  );
  if (!res.rowCount) return bad(404, "Conversation not found");
  const row = res.rows[0];
  if (!row.memberId) return bad(403, "You are not a member of this conversation.");
  return { memberId: row.memberId, role: row.role, type: row.type, name: row.name ?? actor.name ?? null };
}

export const canManage = (me: Me, actor: Actor) => me.role === "ADMIN" || actor.isMaster;

export async function listMembers(conversationId: string) {
  const res = await getConnectPool().query(
    `SELECT cm.id AS "memberId",
            COALESCE(cm.user_id, e."userId") AS "userId",
            COALESCE(cm.employee_id, e.id) AS "employeeId",
            COALESCE(u.name, e.name, 'Colleague') AS name,
            e.designation, e.department,
            cm.role, cm.joined_at AS "joinedAt"
     FROM connect_conversation_members cm
     LEFT JOIN employees e ON e.id = cm.employee_id OR (cm.employee_id IS NULL AND e."userId" = cm.user_id)
     LEFT JOIN users u ON u.id = COALESCE(cm.user_id, e."userId")
     WHERE cm.conversation_id = $1::uuid AND cm.left_at IS NULL
     ORDER BY (cm.role = 'ADMIN') DESC, name ASC;`,
    [conversationId],
  );
  return res.rows;
}

/** A short note in the chat so everyone sees who changed the membership. */
export async function postSystemNote(conversationId: string, actor: Actor, body: string) {
  const res = await getConnectPool().query(
    `INSERT INTO connect_messages (conversation_id, sender_id, client_msg_id, type, body, created_at)
     VALUES ($1::uuid, $2::uuid, $3, 'SYSTEM', $4, CURRENT_TIMESTAMP)
     RETURNING id, created_at;`,
    [conversationId, actor.id, `sys-${Date.now()}`, body],
  );
  const msg = res.rows[0];
  await broadcastToConversation(conversationId, "new-message", {
    id: msg.id,
    conversationId,
    senderId: actor.id,
    senderName: actor.name || "Colleague",
    type: "system",
    body,
    attachments: [],
    status: "delivered",
    createdAt: msg.created_at instanceof Date ? msg.created_at.toISOString() : String(msg.created_at),
  });
}

