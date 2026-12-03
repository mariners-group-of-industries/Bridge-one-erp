import { getConnectPool } from "@/lib/connect/db";

/**
 * WebRTC session descriptions too large for a Pusher event (10 KB) are parked here
 * for the other side to fetch. Kept in Postgres — not process memory — so it works
 * across server instances and restarts. Rows live for two minutes.
 *
 * Like the other Connect tables (see tasks-db.ts) it is created on first use.
 */
const SDP_TTL_SECONDS = 120;

let ready: Promise<void> | null = null;

function ensureTable(): Promise<void> {
  if (!ready) {
    ready = getConnectPool()
      .query(
        `CREATE TABLE IF NOT EXISTS connect_call_sdp (
           conversation_id UUID PRIMARY KEY,
           sender_id UUID NOT NULL,
           type VARCHAR(40) NOT NULL,
           sdp JSONB NOT NULL,
           created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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

export async function saveCallSdp(conversationId: string, senderId: string, type: string, sdp: unknown): Promise<void> {
  await ensureTable();
  const pool = getConnectPool();
  await pool.query(
    `INSERT INTO connect_call_sdp (conversation_id, sender_id, type, sdp, created_at)
     VALUES ($1::uuid, $2::uuid, $3, $4::jsonb, NOW())
     ON CONFLICT (conversation_id) DO UPDATE
       SET sender_id = EXCLUDED.sender_id, type = EXCLUDED.type, sdp = EXCLUDED.sdp, created_at = NOW();`,
    [conversationId, senderId, type.slice(0, 40), JSON.stringify(sdp)],
  );
  // Housekeeping: drop expired descriptions.
  pool.query(`DELETE FROM connect_call_sdp WHERE created_at < NOW() - INTERVAL '${SDP_TTL_SECONDS} seconds';`).catch(() => {});
}

export async function loadCallSdp(conversationId: string): Promise<{ sdp: unknown; type: string; senderId: string } | null> {
  await ensureTable();
  const res = await getConnectPool().query(
    `SELECT sdp, type, sender_id AS "senderId" FROM connect_call_sdp
     WHERE conversation_id = $1::uuid AND created_at >= NOW() - INTERVAL '${SDP_TTL_SECONDS} seconds';`,
    [conversationId],
  );
  return res.rows[0] ?? null;
}
