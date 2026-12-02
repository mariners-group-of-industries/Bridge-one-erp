"use client";

import { useRef, useState } from "react";
import { FileText, Paperclip, Trash2, Upload } from "lucide-react";
import { ModalDialog } from "@/components/purchase/ModalDialog";
import { toast } from "@/components/purchase/Toast";
import { Spinner } from "@/components/ui/spinner";
import { useResource } from "@/hooks/use-resource";
import { apiRequest } from "@/lib/api/client";

interface AttachmentRow {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  createdBy: string | null;
  createdAt: string;
}

export type AttachmentEntity = "ASSET" | "REQUISITION" | "PURCHASE_ORDER" | "MAINTENANCE" | "WARRANTY" | "DISPOSAL";

const kb = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/**
 * Files on one asset record: invoice, warranty card, photos, disposal papers. PDF, PNG,
 * JPEG or WebP up to 5 MB each; opened through the API so access stays checked.
 */
export function AssetAttachments({ entityType, entityId, readOnly = false }: { entityType: AttachmentEntity; entityId: string; readOnly?: boolean }) {
  const files = useResource(`asset-attachments-${entityType}-${entityId}`, () =>
    apiRequest<AttachmentRow[]>(`/api/assets/attachments?entityType=${entityType}&entityId=${encodeURIComponent(entityId)}`),
  );
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setUploading(true);
    try {
      for (const file of Array.from(list)) {
        const form = new FormData();
        form.append("file", file);
        form.append("entityType", entityType);
        form.append("entityId", entityId);
        await apiRequest("/api/assets/attachments", { method: "POST", body: form });
      }
      toast.success(list.length > 1 ? `${list.length} files attached` : "File attached");
      files.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  };

  const remove = async (row: AttachmentRow) => {
    setDeleting(row.id);
    try {
      await apiRequest(`/api/assets/attachments/${row.id}`, { method: "DELETE" });
      files.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeleting(null);
    }
  };

  const rows = files.data ?? [];
  return (
    <div className="space-y-2">
      {!readOnly && (
        <div className="flex items-center gap-2">
          <input ref={input} type="file" multiple accept="application/pdf,image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => upload(e.target.files)} />
          <button
            type="button"
            onClick={() => input.current?.click()}
            disabled={uploading}
            className="inline-flex h-8 items-center gap-1.5 rounded border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-control disabled:opacity-50"
          >
            {uploading ? <Spinner className="size-3.5" /> : <Upload className="size-3.5" />}
            {uploading ? "Uploading…" : "Attach files"}
          </button>
          <span className="text-[11px] text-ink-faint">PDF, PNG, JPEG or WebP · up to 5 MB each</span>
        </div>
      )}
      {files.loading ? (
        <div className="py-3"><Spinner label="Loading attachments..." /></div>
      ) : rows.length === 0 ? (
        <p className="text-[11px] text-ink-faint">No files attached.</p>
      ) : (
        <ul className="divide-y divide-line rounded border border-line">
          {rows.map((row) => (
            <li key={row.id} className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
              <FileText className="size-3.5 shrink-0 text-ink-muted" />
              <a href={`/api/assets/attachments/${row.id}`} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate font-medium text-blue-700 hover:underline dark:text-blue-400">
                {row.originalName}
              </a>
              <span className="shrink-0 text-[11px] text-ink-faint">
                {kb(row.size)} · {row.createdBy ?? ""} · {row.createdAt.slice(0, 10)}
              </span>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => remove(row)}
                  disabled={deleting === row.id}
                  aria-label={`Delete ${row.originalName}`}
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded text-ink-faint hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:hover:bg-rose-500/10"
                >
                  {deleting === row.id ? <Spinner className="size-3" /> : <Trash2 className="size-3.5" />}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Paper-clip button that opens a record's attachments in a dialog (for list rows). */
export function AssetAttachmentsButton({ entityType, entityId, label }: { entityType: AttachmentEntity; entityId: string; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={`Attachments — ${label}`}
        aria-label={`Attachments of ${label}`}
        className="inline-flex size-6 items-center justify-center rounded text-ink-muted hover:bg-control hover:text-ink"
      >
        <Paperclip className="size-3.5" />
      </button>
      {open && (
        <ModalDialog isOpen onClose={() => setOpen(false)} title={`Attachments — ${label}`} maxWidth="xl">
          <AssetAttachments entityType={entityType} entityId={entityId} />
        </ModalDialog>
      )}
    </>
  );
}
