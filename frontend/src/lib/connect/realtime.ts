import type { Pool, PoolClient } from "pg";
import { getConnectPool } from "@/lib/connect/db";
import { getPusherServer } from "@/lib/connect/pusher-server";

/**
 * Realtime fan-out for Bridge Connect.
 *
 * Chat events never go to a public channel: each one is sent to the conversation's
 * private channel (`private-chat-{id}`, members only) and to every member's own
 * private channel (`private-user-{userId}`). Subscriptions are signed by
 * /api/connect/pusher/auth, which checks the same membership rules as below.
 */

export const chatChannelName = (conversationId: string) => `private-chat-${conversationId}`;
export const userChannelName = (userId: string) => `private-user-${userId}`;
/** Online / offline changes; any signed-in user may subscribe (same audience as the directory). */
export const PRESENCE_CHANNEL = "private-presence";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

type Queryable = Pool | PoolClient;

/** SQL fragment: member row `cm` belongs to the user `$userParam` (directly or through the linked employee). */
export const MEMBER_MATCH = (userParam: string) => `(
  cm.user_id = ${userParam}::uuid
  OR cm.employee_id = ${userParam}::uuid
  OR cm.employee_id IN (SELECT id FROM employees WHERE "userId" = ${userParam}::uuid)
  OR cm.user_id IN (SELECT "userId" FROM employees WHERE id = ${userParam}::uuid)
)`;

export interface ConversationAccess {
  exists: boolean;
  type: string | null;
  isMember: boolean;
}

/** Whether the conversation exists and whether the user is an active member of it. */
export async function conversationAccess(conversationId: string, userId: string, db: Queryable = getConnectPool()): Promise<ConversationAccess> {
  if (!isUuid(conversationId) || !isUuid(userId)) return { exists: false, type: null, isMember: false };
  const res = await db.query(
    `SELECT c.type,
            EXISTS (
              SELECT 1 FROM connect_conversation_members cm
              WHERE cm.conversation_id = c.id AND cm.left_at IS NULL AND ${MEMBER_MATCH("$2")}
            ) AS "isMember"
     FROM connect_conversations c
     WHERE c.id = $1::uuid;`,
    [conversationId, userId],
  );
  if (res.rowCount === 0) return { exists: false, type: null, isMember: false };
  return { exists: true, type: res.rows[0].type ?? null, isMember: Boolean(res.rows[0].isMember) };
}

/** Login (users.id) ids of every active member of a conversation. */
export async function conversationUserIds(conversationId: string, db: Queryable = getConnectPool()): Promise<string[]> {
  if (!isUuid(conversationId)) return [];
  const res = await db.query(
    `SELECT DISTINCT uid FROM (
       SELECT COALESCE(cm.user_id, e."userId") AS uid
       FROM connect_conversation_members cm
       LEFT JOIN employees e ON e.id = cm.employee_id
       WHERE cm.conversation_id = $1::uuid AND cm.left_at IS NULL
     ) t WHERE uid IS NOT NULL;`,
    [conversationId],
  );
  return res.rows.map((r) => String(r.uid));
}

/** Pusher accepts at most 100 channels per trigger call. */
async function triggerMany(channels: string[], event: string, payload: unknown): Promise<void> {
  const pusher = getPusherServer();
  if (!pusher || channels.length === 0) return;
  const unique = [...new Set(channels)];
  for (let i = 0; i < unique.length; i += 100) {
    await pusher.trigger(unique.slice(i, i + 100), event, payload);
  }
}

/**
 * Sends an event to a conversation's members only. Errors are logged, never thrown,
 * so a Pusher outage cannot fail the request that caused the event.
 */
export async function broadcastToConversation(
  conversationId: string,
  event: string,
  payload: unknown,
  options: { includeUsers?: boolean } = {},
): Promise<void> {
  try {
    const channels = [chatChannelName(conversationId)];
    if (options.includeUsers !== false) {
      const userIds = await conversationUserIds(conversationId);
      channels.push(...userIds.map(userChannelName));
    }
    await triggerMany(channels, event, payload);
  } catch (err) {
    console.error(`[Connect realtime] Failed to send ${event}:`, err);
  }
}

/** Sends an event to specific users' private channels. */
export async function broadcastToUsers(userIds: string[], event: string, payload: unknown): Promise<void> {
  try {
    await triggerMany(userIds.filter(isUuid).map(userChannelName), event, payload);
  } catch (err) {
    console.error(`[Connect realtime] Failed to send ${event}:`, err);
  }
}

/** Login ids for a mix of user ids and employee ids (unknown ids are dropped). */
export async function resolveUserIds(ids: Array<string | null | undefined>, db: Queryable = getConnectPool()): Promise<string[]> {
  const list = [...new Set(ids.filter(isUuid))];
  if (list.length === 0) return [];
  const res = await db.query(
    `SELECT u.id::text AS uid FROM users u WHERE u.id::text = ANY($1::text[])
     UNION
     SELECT e."userId"::text FROM employees e WHERE e.id::text = ANY($1::text[]) AND e."userId" IS NOT NULL;`,
    [list],
  );
  return res.rows.map((r) => String(r.uid));
}

/** The people on a Connect task: assignee, assigner, reporting person and collaborators. */
export async function taskPartyUserIds(task: {
  assigned_to_id?: string | null;
  assigned_by_id?: string | null;
  reporting_to_id?: string | null;
  collaborators?: unknown;
}): Promise<string[]> {
  const collaborators = Array.isArray(task.collaborators)
    ? task.collaborators.map((c) => (c && typeof c === "object" ? String((c as { id?: unknown }).id ?? "") : String(c)))
    : [];
  return resolveUserIds([task.assigned_to_id, task.assigned_by_id, task.reporting_to_id, ...collaborators]);
}
