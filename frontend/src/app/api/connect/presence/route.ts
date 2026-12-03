import { NextResponse } from "next/server";
import { getConnectAuthUser } from "@/lib/connect/auth";
import { getConnectPool } from "@/lib/connect/db";
import { getPusherServer } from "@/lib/connect/pusher-server";
import { PRESENCE_CHANNEL } from "@/lib/connect/realtime";
import { connectRoute } from "@/lib/connect/route";

/**
 * Who is online in Connect. Heartbeats are kept in Postgres (not process memory), so
 * every server instance agrees; changes go out on the private presence channel, which
 * only signed-in users can subscribe to (/api/connect/pusher/auth).
 */

// A user is online while their last heartbeat is younger than 40 seconds.
const PRESENCE_TIMEOUT_SECONDS = 40;

let ready: Promise<void> | null = null;
function ensureTable(): Promise<void> {
  if (!ready) {
    ready = getConnectPool()
      .query(
        `CREATE TABLE IF NOT EXISTS connect_presence (
           user_id UUID PRIMARY KEY,
           employee_id UUID,
           last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
         );`,
      )
      .then(() => undefined)
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}

async function handleGET(req: Request) {
  try {
    const user = await getConnectAuthUser(req);
    if (!user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    await ensureTable();
    const res = await getConnectPool().query(
      `SELECT user_id::text AS "userId", employee_id::text AS "employeeId", last_seen AS "lastSeen"
       FROM connect_presence
       WHERE last_seen > NOW() - INTERVAL '${PRESENCE_TIMEOUT_SECONDS} seconds';`,
    );

    // Same shape as before: ids of online users and their employee records.
    const users: Record<string, { lastSeen: number }> = {};
    for (const row of res.rows) {
      const lastSeen = new Date(row.lastSeen).getTime();
      users[row.userId] = { lastSeen };
      if (row.employeeId) users[row.employeeId] = { lastSeen };
    }
    return NextResponse.json({ success: true, onlineUserIds: Object.keys(users), users });
  } catch (error) {
    console.error("Error fetching presence:", error);
    return NextResponse.json({ success: false, error: "Failed to fetch presence" }, { status: 500 });
  }
}

async function handlePOST(req: Request) {
  try {
    const user = await getConnectAuthUser(req);
    if (!user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    let action = "heartbeat";
    try {
      const body = await req.json();
      if (body?.action === "offline") action = "offline";
    } catch {
      // Body may be empty in a beacon ping
    }

    await ensureTable();
    const pool = getConnectPool();
    const empRes = await pool.query(`SELECT id FROM employees WHERE "userId" = $1::uuid LIMIT 1`, [user.id]);
    const empId: string | null = empRes.rows[0]?.id ?? null;

    // Only announce changes: a heartbeat from someone already online is not news.
    let wasOnline = false;
    if (action === "offline") {
      await pool.query(`DELETE FROM connect_presence WHERE user_id = $1::uuid;`, [user.id]);
    } else {
      const res = await pool.query(
        `WITH prev AS (SELECT last_seen FROM connect_presence WHERE user_id = $1::uuid)
         INSERT INTO connect_presence (user_id, employee_id, last_seen) VALUES ($1::uuid, $2::uuid, NOW())
         ON CONFLICT (user_id) DO UPDATE SET employee_id = EXCLUDED.employee_id, last_seen = NOW()
         RETURNING (SELECT last_seen > NOW() - INTERVAL '${PRESENCE_TIMEOUT_SECONDS} seconds' FROM prev) AS "wasOnline";`,
        [user.id, empId],
      );
      wasOnline = Boolean(res.rows[0]?.wasOnline);
    }

    const pusher = getPusherServer();
    if (pusher && !(action !== "offline" && wasOnline)) {
      pusher
        .trigger(PRESENCE_CHANNEL, "user-presence", {
          userId: user.id,
          employeeId: empId,
          status: action === "offline" ? "offline" : "online",
          lastSeen: Date.now(),
        })
        .catch(() => {});
    }

    return NextResponse.json({ success: true, status: action === "offline" ? "offline" : "online" });
  } catch (error) {
    console.error("Error updating presence:", error);
    return NextResponse.json({ success: false, error: "Failed to update presence" }, { status: 500 });
  }
}

export const GET = connectRoute("employees:read", handleGET);
export const POST = connectRoute("configuration:write", handlePOST);
