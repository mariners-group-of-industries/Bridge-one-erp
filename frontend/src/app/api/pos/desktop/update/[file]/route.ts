import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

/**
 * Update feed for the BridgeOne POS desktop app (electron-updater "generic" provider).
 * The counter PCs fetch latest.yml, then the installer it names (with Range requests for
 * differential downloads). Files live outside the release, in
 * POS_DESKTOP_UPDATES_DIR or <STORAGE_LOCAL_DIR>/pos-desktop, so deploys keep them.
 *
 * Public on purpose: the updater runs before anyone signs in, and it only serves the
 * three file types an update needs.
 */
const ALLOWED = /^[A-Za-z0-9][A-Za-z0-9._ -]*\.(yml|exe|blockmap)$/;

function updatesDir() {
  const configured = process.env.POS_DESKTOP_UPDATES_DIR;
  if (configured) return path.resolve(/*turbopackIgnore: true*/ configured);
  const storage = process.env.STORAGE_LOCAL_DIR || path.join(process.cwd(), ".storage");
  return path.resolve(/*turbopackIgnore: true*/ storage, "pos-desktop");
}

const TYPES: Record<string, string> = {
  yml: "text/yaml; charset=utf-8",
  exe: "application/octet-stream",
  blockmap: "application/octet-stream",
};

async function serve(request: Request, file: string, headOnly: boolean) {
  if (!ALLOWED.test(file) || file.includes("..")) return new Response("Not found", { status: 404 });
  const dir = updatesDir();
  const full = path.resolve(/*turbopackIgnore: true*/ dir, file);
  if (path.dirname(full) !== dir) return new Response("Not found", { status: 404 });

  let size: number;
  try {
    const info = await stat(full);
    if (!info.isFile()) return new Response("Not found", { status: 404 });
    size = info.size;
  } catch {
    return new Response("Not found", { status: 404 });
  }

  const ext = file.slice(file.lastIndexOf(".") + 1);
  const headers = new Headers({
    "Content-Type": TYPES[ext] ?? "application/octet-stream",
    "Accept-Ranges": "bytes",
    // latest.yml must never be cached, or PCs miss a new release.
    "Cache-Control": ext === "yml" ? "no-store" : "public, max-age=3600",
  });

  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    } else {
      start = Math.max(0, size - Number(range[2]));
    }
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    status = 206;
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  }
  headers.set("Content-Length", String(end - start + 1));
  if (headOnly) return new Response(null, { status, headers });

  const stream = Readable.toWeb(createReadStream(full, { start, end })) as ReadableStream<Uint8Array>;
  return new Response(stream, { status, headers });
}

type Ctx = { params: Promise<{ file: string }> };

export async function GET(request: Request, { params }: Ctx) {
  return serve(request, decodeURIComponent((await params).file), false);
}

export async function HEAD(request: Request, { params }: Ctx) {
  return serve(request, decodeURIComponent((await params).file), true);
}
