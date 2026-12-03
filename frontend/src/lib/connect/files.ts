import { randomUUID } from "node:crypto";
import { getConnectPool } from "@/lib/connect/db";
import { MEMBER_MATCH } from "@/lib/connect/realtime";
import { canViewConnectTask, mapTaskRow } from "@/lib/connect/tasks-db";
import { getStorage, type ObjectStorage } from "@/lib/storage";
import { R2Storage, r2ConfigFromEnv } from "@/lib/storage/r2";

/**
 * Bridge Connect file policy.
 *
 * Uploads are limited to the types below (no HTML, SVG, scripts or executables), are
 * stored in object storage — never in /public — and are only served through
 * /api/storage/connect/…, which checks who may read them.
 */

export const MAX_CONNECT_FILE_BYTES = 25 * 1024 * 1024;

/** Extension → content type served. The extension decides; the browser's claimed type must agree. */
export const CONNECT_FILE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  pdf: "application/pdf",
  webm: "audio/webm",
  ogg: "audio/ogg",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  mp4: "video/mp4",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv",
  txt: "text/plain",
  zip: "application/zip",
};

/** Browser types accepted for each extension (recorders and OSes differ). */
const ACCEPTED_CLAIMS: Record<string, string[]> = {
  webm: ["audio/webm", "video/webm"],
  ogg: ["audio/ogg", "video/ogg", "application/ogg"],
  mp3: ["audio/mpeg", "audio/mp3"],
  m4a: ["audio/mp4", "audio/x-m4a", "audio/m4a"],
  wav: ["audio/wav", "audio/x-wav", "audio/wave"],
  mp4: ["video/mp4", "audio/mp4"],
  csv: ["text/csv", "application/vnd.ms-excel", "text/plain"],
  zip: ["application/zip", "application/x-zip-compressed"],
};

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

const startsWith = (b: Uint8Array, sig: number[], offset = 0) => sig.every((v, i) => b[offset + i] === v);

/** Magic-byte check for the types a browser would render inline. */
function contentMatches(ext: string, b: Uint8Array): boolean {
  switch (ext) {
    case "png": return startsWith(b, [0x89, 0x50, 0x4e, 0x47]);
    case "jpg":
    case "jpeg": return startsWith(b, [0xff, 0xd8, 0xff]);
    case "gif": return startsWith(b, [0x47, 0x49, 0x46, 0x38]);
    case "webp": return startsWith(b, [0x52, 0x49, 0x46, 0x46]) && startsWith(b, [0x57, 0x45, 0x42, 0x50], 8);
    case "pdf": return startsWith(b, [0x25, 0x50, 0x44, 0x46]);
    default: return true;
  }
}

/** Returns the content type to store, or an error message. */
export function checkConnectFile(name: string, claimedType: string, bytes: Uint8Array): { contentType: string; ext: string } | { error: string } {
  const ext = fileExtension(name);
  const contentType = CONNECT_FILE_TYPES[ext];
  if (!contentType) return { error: `"${name}": this file type is not allowed.` };
  if (bytes.length === 0) return { error: `"${name}" is empty.` };
  if (bytes.length > MAX_CONNECT_FILE_BYTES) return { error: `"${name}" exceeds the 25 MB limit.` };
  const claim = (claimedType || "").split(";")[0].trim().toLowerCase();
  const accepted = ACCEPTED_CLAIMS[ext] ?? [contentType];
  if (claim && claim !== "application/octet-stream" && !accepted.includes(claim)) {
    return { error: `"${name}": the file type does not match its extension.` };
  }
  if (!contentMatches(ext, bytes)) return { error: `"${name}": the file content does not match its type.` };
  return { contentType, ext };
}

/** New uploads: `connect/{uploaderId}_{uuid}.{ext}` — the uploader is readable from the key. */
export const newConnectFileKey = (userId: string, ext: string) => `connect/${userId}_${randomUUID()}.${ext}`;
export const connectFileUrl = (key: string) => `/api/storage/${key}`;
export const isOwnConnectFileKey = (key: string, userId: string) => key.startsWith(`connect/${userId}_`);

/** The store Connect files are written to: R2 when configured (as before), else the app's object storage. */
export function connectStorage(): ObjectStorage {
  const r2 = r2ConfigFromEnv();
  return r2 ? new R2Storage(r2) : getStorage();
}

export interface ConnectFileReader {
  id: string;
  name?: string | null;
  isMaster?: boolean;
}

/**
 * Who may read a Connect file: its uploader; members of a conversation it was sent in;
 * and, for task attachments / evidence, the people who can see that task.
 */
export async function canReadConnectFile(key: string, reader: ConnectFileReader): Promise<boolean> {
  const userId = reader.id;
  if (isOwnConnectFileKey(key, userId)) return true;
  const url = connectFileUrl(key);
  const pool = getConnectPool();
  const chat = await pool.query(
    `SELECT 1 FROM connect_attachments a
     JOIN connect_messages m ON m.id = a.message_id
     JOIN connect_conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.left_at IS NULL
     WHERE (a.file_key = $1 OR a.cdn_url = $3) AND ${MEMBER_MATCH("$2")}
     LIMIT 1;`,
    [key, userId, url],
  );
  if ((chat.rowCount ?? 0) > 0) return true;
  try {
    // The task tables are created on first use (lib/connect/tasks-db.ts), so they may not exist.
    const tasks = await pool.query(
      `SELECT t.* FROM connect_tasks t
       WHERE t.attachment_url = $1 OR t.evidence_url = $1
          OR EXISTS (SELECT 1 FROM connect_task_logs l WHERE l.task_id::text = t.id::text AND l.attachment_url = $1)
       LIMIT 20;`,
      [url],
    );
    if (!tasks.rowCount) return false;
    const emp = await pool.query(`SELECT id::text AS id FROM employees WHERE "userId" = $1::uuid LIMIT 1;`, [userId]);
    const employeeId: string | null = emp.rows[0]?.id ?? null;
    return tasks.rows.some((row) => canViewConnectTask(mapTaskRow(row), reader, employeeId));
  } catch {
    return false;
  }
}
