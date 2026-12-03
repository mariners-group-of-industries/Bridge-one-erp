import { NextResponse } from "next/server";
import { getConnectAuthUser } from "@/lib/connect/auth";
import { checkConnectFile, connectFileUrl, connectStorage, newConnectFileKey } from "@/lib/connect/files";
import { connectRoute } from "@/lib/connect/route";

/**
 * Uploads chat / task files. Only allow-listed types are accepted, the bytes go to
 * object storage (never /public, never a data: URI), and the returned URL is the
 * signed-in /api/storage route, which checks who may read the file.
 */
async function handlePOST(req: Request) {
  try {
    const user = await getConnectAuthUser(req);
    if (!user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const formData = await req.formData();
    // Support bulk files ("files") and single file ("file")
    const rawFiles = [...formData.getAll("files"), ...formData.getAll("file")].filter(
      (f): f is File => f instanceof File && f.size > 0,
    );
    if (rawFiles.length === 0) {
      return NextResponse.json({ success: false, error: "No file provided" }, { status: 400 });
    }
    if (rawFiles.length > 10) {
      return NextResponse.json({ success: false, error: "Upload at most 10 files at a time." }, { status: 400 });
    }

    // Validate every file before storing any.
    const checked = [];
    for (const file of rawFiles) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = checkConnectFile(file.name, file.type, bytes);
      if ("error" in result) {
        return NextResponse.json({ success: false, error: result.error }, { status: 415 });
      }
      checked.push({ file, bytes, ...result });
    }

    const storage = connectStorage();
    const uploadedAttachments = [];
    for (const { file, bytes, contentType, ext } of checked) {
      const key = newConnectFileKey(user.id, ext);
      await storage.put(key, bytes, contentType);
      uploadedAttachments.push({
        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name.replace(/[\u0000-\u001f\u007f"\/]/g, "_").slice(0, 255),
        fileKey: key,
        sizeBytes: file.size,
        mimeType: contentType,
        url: connectFileUrl(key),
        type: contentType.startsWith("image/")
          ? "image"
          : contentType.startsWith("audio/")
            ? "audio"
            : ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "csv"].includes(ext)
              ? "doc"
              : "file",
      });
    }

    return NextResponse.json({
      success: true,
      attachment: uploadedAttachments[0], // backward compatibility
      attachments: uploadedAttachments, // bulk attachments
    });
  } catch (error) {
    console.error("Error uploading file:", error);
    return NextResponse.json({ success: false, error: "Upload failed" }, { status: 500 });
  }
}

export const POST = connectRoute("configuration:write", handlePOST);
