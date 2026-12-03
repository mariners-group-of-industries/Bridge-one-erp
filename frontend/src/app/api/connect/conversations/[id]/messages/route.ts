import { NextResponse } from "next/server";
import { getConnectPool } from "@/lib/connect/db";
import type { Actor } from "@/lib/auth/actor";
import { getConnectAuthUser } from "@/lib/connect/auth";
import { loadErpCard, type ErpCard } from "@/lib/connect/erp-records";
import { CONNECT_FILE_TYPES, connectFileUrl, fileExtension, isOwnConnectFileKey, MAX_CONNECT_FILE_BYTES } from "@/lib/connect/files";
import { broadcastToConversation, conversationAccess, isUuid, MEMBER_MATCH } from "@/lib/connect/realtime";
import { connectRoute } from "@/lib/connect/route";

async function handleGET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const user = await getConnectAuthUser(req);
    if (!user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const pool = getConnectPool();

    // Only active members can read a conversation — groups included.
    const access = await conversationAccess(id, user.id);
    if (!access.exists) {
      return NextResponse.json({ success: false, error: "Conversation not found" }, { status: 404 });
    }
    if (!access.isMember) {
      return NextResponse.json(
        { success: false, error: "Access denied. You are not a member of this conversation." },
        { status: 403 }
      );
    }

    // A page of messages in chronological order, with reply-to details: the latest
    // PAGE_SIZE, or — with ?before=<messageId> — the PAGE_SIZE just older than that one.
    const PAGE_SIZE = 50;
    const before = new URL(req.url).searchParams.get("before");
    if (before && !isUuid(before)) {
      return NextResponse.json({ success: false, error: "Invalid cursor." }, { status: 400 });
    }
    const query = `
      SELECT * FROM (
        SELECT 
          m.id,
          m.conversation_id AS "conversationId",
          m.sender_id AS "senderId",
          COALESCE(u.name, e.name, 'Colleague') AS "senderName",
          m.client_msg_id AS "clientMsgId",
          m.type,
          m.body,
          m.reply_to_id AS "replyToId",
          (
            SELECT json_build_object(
              'id', rm.id,
              'senderName', COALESCE(ru.name, re.name, 'Colleague'),
              'body', rm.body
            )
            FROM connect_messages rm
            LEFT JOIN users ru ON ru.id = rm.sender_id
            LEFT JOIN employees re ON (re.id = rm.sender_id OR re."userId" = rm.sender_id)
            WHERE rm.id = m.reply_to_id
          ) AS "replyTo",
          m.erp_record_type AS "erpRecordType",
          m.erp_record_id AS "erpRecordId",
          m.erp_record_data AS "erpRecordData",
          m.edited_at AS "editedAt",
          m.deleted_at AS "deletedAt",
          m.created_at AS "createdAt",
          (
            SELECT json_agg(
              json_build_object(
                'id', a.id,
                'name', a.file_name,
                'sizeBytes', a.size_bytes,
                'mimeType', a.mime_type,
                'url', a.cdn_url
              )
            )
            FROM connect_attachments a
            WHERE a.message_id = m.id
          ) AS attachments,
          CASE
            WHEN EXISTS (
              SELECT 1 FROM connect_conversation_members cm
              WHERE cm.conversation_id = m.conversation_id
                AND (cm.user_id != m.sender_id AND cm.employee_id != m.sender_id)
                AND cm.last_read_message_id IS NOT NULL
                AND cm.last_read_message_id IN (
                  SELECT m2.id FROM connect_messages m2 
                  WHERE m2.conversation_id = m.conversation_id 
                    AND m2.created_at >= m.created_at
                )
            ) THEN 'seen'
            ELSE 'delivered'
          END AS status
        FROM connect_messages m
        LEFT JOIN users u ON u.id = m.sender_id
        LEFT JOIN employees e ON (e.id = m.sender_id OR e."userId" = m.sender_id)
        WHERE m.conversation_id = $1::uuid
          AND ($2::uuid IS NULL OR (m.created_at, m.id) < (
            SELECT b.created_at, b.id FROM connect_messages b WHERE b.id = $2::uuid AND b.conversation_id = $1::uuid
          ))
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT ${PAGE_SIZE + 1}
      ) latest_msgs
      ORDER BY "createdAt" ASC;
    `;
    const res = await pool.query(query, [id, before || null]);
    // One extra row was fetched only to know whether older messages exist.
    const hasMore = res.rows.length > PAGE_SIZE;
    if (hasMore) res.rows.shift();

    // Update last_read_message_id for this member if there are messages (latest page only)
    if (!before && res.rows.length > 0) {
      const lastMsgId = res.rows[res.rows.length - 1].id;
      pool.query(
        `UPDATE connect_conversation_members cm
         SET last_read_message_id = $1::uuid
         WHERE cm.conversation_id = $2::uuid AND ${MEMBER_MATCH("$3")};`,
        [lastMsgId, id, user.id]
      ).catch((err) => console.error("Error updating last_read_message_id:", err));

      void broadcastToConversation(id, "messages-seen", {
        conversationId: id,
        readerId: user.id,
        readerName: user.name,
        timestamp: Date.now(),
      });
    }

    return NextResponse.json({ success: true, messages: res.rows, hasMore });
  } catch (error) {
    console.error("Error fetching messages:", error);
    return NextResponse.json({ success: false, error: "Failed to fetch messages" }, { status: 500 });
  }
}

async function handlePOST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
  actor: Actor
) {
  try {
    const { id } = await params;
    const user = await getConnectAuthUser(req);
    if (!user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const pool = getConnectPool();

    // Only active members can post. Nobody joins a group by posting to it — a group
    // admin adds members.
    const access = await conversationAccess(id, user.id);
    if (!access.exists) {
      return NextResponse.json({ success: false, error: "Conversation not found" }, { status: 404 });
    }
    if (!access.isMember) {
      return NextResponse.json(
        { success: false, error: "Access denied. You cannot send messages to this conversation." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const {
      clientMsgId,
      type,
      bodyText,
      replyToId,
      replyTo,
      erpRecordType,
      erpRecordId,
      attachments,
    } = body;

    // A shared ERP record card is rebuilt on the server from the database, for a record
    // this user may see — the browser's copy (amount, status …) is never trusted.
    let erpRecordData: ErpCard | null = null;
    if (erpRecordType || erpRecordId) {
      erpRecordData = await loadErpCard(actor, erpRecordType, erpRecordId);
      if (!erpRecordData) {
        return NextResponse.json(
          { success: false, error: "That record was not found or you do not have access to it." },
          { status: 400 }
        );
      }
    }

    // A reply must point at a real message of this conversation.
    if (replyToId != null && replyToId !== "") {
      if (!isUuid(replyToId)) {
        return NextResponse.json({ success: false, error: "Invalid reply target." }, { status: 400 });
      }
      const target = await pool.query(
        `SELECT 1 FROM connect_messages WHERE id = $1::uuid AND conversation_id = $2::uuid;`,
        [replyToId, id]
      );
      if (!target.rowCount) {
        return NextResponse.json({ success: false, error: "The message you replied to is not in this chat." }, { status: 400 });
      }
    }

    // Attachments must be files this user uploaded through /api/connect/upload —
    // never arbitrary links (javascript:, data:, other sites).
    const attachmentList: Array<{ fileKey: string; name: string; mimeType: string; sizeBytes: number; url: string }> = [];
    if (attachments != null) {
      if (!Array.isArray(attachments) || attachments.length > 10) {
        return NextResponse.json({ success: false, error: "At most 10 attachments per message." }, { status: 400 });
      }
      for (const att of attachments) {
        const fileKey = typeof att?.fileKey === "string" ? att.fileKey : "";
        const mimeType = CONNECT_FILE_TYPES[fileExtension(fileKey)];
        if (!isOwnConnectFileKey(fileKey, user.id) || !mimeType || !/^connect\/[A-Za-z0-9._-]+$/.test(fileKey)) {
          return NextResponse.json({ success: false, error: "Invalid attachment. Please upload the file again." }, { status: 400 });
        }
        attachmentList.push({
          fileKey,
          name: String(att.name ?? "file").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 255) || "file",
          mimeType,
          sizeBytes: Math.max(0, Math.min(Number(att.sizeBytes) || 0, MAX_CONNECT_FILE_BYTES)),
          url: connectFileUrl(fileKey),
        });
      }
    }

    const client = await pool.connect();
    let savedMsg: Record<string, unknown> | null = null;

    try {
      await client.query("BEGIN");

      // Strictly use verified user.id as sender_id to prevent identity spoofing
      const insertMsg = `
        INSERT INTO connect_messages (
          conversation_id, sender_id, client_msg_id, type, body, reply_to_id,
          erp_record_type, erp_record_id, erp_record_data, created_at
        )
        VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP)
        RETURNING *;
      `;
      const msgRes = await client.query(insertMsg, [
        id,
        user.id,
        clientMsgId || `c-${Date.now()}`,
        type || "TEXT",
        bodyText || "",
        replyToId || null,
        erpRecordData?.type ?? null,
        erpRecordData?.id ?? null,
        erpRecordData ? JSON.stringify(erpRecordData) : null,
      ]);

      savedMsg = msgRes.rows[0];
      if (!savedMsg) {
        throw new Error("Failed to insert message");
      }

      // Save attachments if any
      const savedAttachments: Array<Record<string, unknown>> = [];
      for (const att of attachmentList) {
        const attRes = await client.query(
          `INSERT INTO connect_attachments (message_id, file_key, file_name, mime_type, size_bytes, cdn_url)
           VALUES ($1::uuid, $2, $3, $4, $5, $6)
           RETURNING id, file_name AS name, size_bytes AS "sizeBytes", mime_type AS "mimeType", cdn_url AS url;`,
          [savedMsg.id, att.fileKey, att.name, att.mimeType, att.sizeBytes, att.url]
        );
        if (attRes.rows[0]) {
          savedAttachments.push(attRes.rows[0]);
        }
      }

      // Auto update sender's last_read_message_id
      await client.query(
        `UPDATE connect_conversation_members cm
         SET last_read_message_id = $1::uuid
         WHERE cm.conversation_id = $2::uuid AND ${MEMBER_MATCH("$3")};`,
        [savedMsg.id, id, user.id]
      );

      await client.query("COMMIT");

      // Broadcast the new message to this conversation's members only
      if (savedMsg) {
        const broadcastPayload = {
          id: savedMsg.id,
          conversationId: id,
          senderId: savedMsg.sender_id,
          senderName: user.name || "Colleague",
          clientMsgId: savedMsg.client_msg_id,
          type: (savedMsg.type as string)?.toLowerCase() || "text",
          body: savedMsg.body,
          replyTo: replyTo || undefined,
          erpRecord: erpRecordData || undefined,
          attachments: savedAttachments,
          status: "delivered",
          createdAt:
            (savedMsg.created_at instanceof Date
              ? savedMsg.created_at.toISOString()
              : String(savedMsg.created_at)) || new Date().toISOString(),
        };

        await broadcastToConversation(id, "new-message", broadcastPayload);
      }

      return NextResponse.json({ success: true, message: savedMsg });
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("Error creating message:", error);
    return NextResponse.json({ success: false, error: "Failed to send message" }, { status: 500 });
  }
}

export const GET = connectRoute("employees:read", handleGET);
export const POST = connectRoute("configuration:write", handlePOST);
