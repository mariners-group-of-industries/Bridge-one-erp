import { NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";
import { apiHandler } from "@/lib/api/handler";
import { canReadConnectFile, CONNECT_FILE_TYPES, connectStorage, fileExtension } from "@/lib/connect/files";
import { getStorage } from "@/lib/storage";

/**
 * Only BRG Connect uploads are served here. Module attachments (customers,
 * suppliers, sales, accounts …) share the bucket but have their own routes and
 * permission checks, so they must not be reachable through this one.
 *
 * A file is served only to someone allowed to read it (see canReadConnectFile):
 * its uploader, members of the conversation it was sent in, or — for task
 * attachments — any Connect user.
 */
const SERVED_PREFIX = "connect/";
const KEY_PATTERN = /^connect\/[A-Za-z0-9._-]+$/;
const LEGACY_UPLOADS_DIR = path.resolve(process.cwd(), "public", "uploads");

/** The validated object key, or null for anything outside Connect uploads (incl. `..` traversal). */
function safeKey(raw: string[] | string | undefined): string | null {
  const key = Array.isArray(raw) ? raw.join("/") : typeof raw === "string" ? raw : "";
  if (!key.startsWith(SERVED_PREFIX) || !KEY_PATTERN.test(key) || key.split("/").some((s) => s === "." || s === "..")) return null;
  return key;
}

const notFound = () => NextResponse.json({ error: "File not found" }, { status: 404 });

function fileResponse(data: Uint8Array, key: string) {
  // Anything not on the allow-list (html, svg, js …) is served as an opaque download.
  const contentType = CONNECT_FILE_TYPES[fileExtension(key)] || "application/octet-stream";
  const inline = contentType === "application/pdf" || /^(image|audio|video)\//.test(contentType);
  return new NextResponse(Buffer.from(data), {
    headers: {
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
      // Signed-in content: browsers may cache it, shared caches may not.
      "Cache-Control": "private, max-age=86400",
      "Content-Disposition": inline ? "inline" : `attachment; filename="${path.basename(key)}"`,
    },
  });
}

async function readObject(key: string): Promise<Uint8Array | null> {
  // 1. Where uploads are written now (R2 when configured, else the app's object storage).
  for (const store of [connectStorage(), getStorage()]) {
    try {
      const data = await store.get(key);
      if (data) return data;
    } catch (err) {
      console.warn("[Storage] get error:", err);
    }
  }
  // 2. Older uploads kept in public/uploads (development). The resolved path must stay inside it.
  const localPath = path.resolve(LEGACY_UPLOADS_DIR, key);
  if (!localPath.startsWith(LEGACY_UPLOADS_DIR + path.sep)) return null;
  try {
    return await fs.readFile(localPath);
  } catch {
    return null;
  }
}

export const GET = apiHandler<{ params: Promise<{ key: string[] | string }> }>("configuration:read", async (_request, props, actor) => {
  const key = safeKey((await props.params)?.key);
  if (!key) return notFound();

  // Same answer for "missing" and "not yours", so keys cannot be probed.
  if (!(await canReadConnectFile(key, { id: actor.id, name: actor.name, isMaster: actor.isMaster }))) return notFound();

  const data = await readObject(key);
  return data ? fileResponse(data, key) : notFound();
});
