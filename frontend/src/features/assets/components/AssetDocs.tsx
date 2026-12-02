"use client";

import { useState } from "react";
import { Printer } from "lucide-react";
import { ModalDialog } from "@/components/purchase/ModalDialog";
import {
  PrintablePurchaseDoc,
  PurchasePrintToolbar,
  type PrintableColumn,
  type PrintableSignature,
} from "@/components/purchase/PrintablePurchaseDoc";
import { Spinner } from "@/components/ui/spinner";
import { assetInputCls } from "./AssetErpUi";

export interface AssetPrintSpec {
  title: string;
  officeName?: string | null;
  metaLeft: [string, string][];
  metaRight: [string, string][];
  columns: PrintableColumn[];
  rows: (string | number)[][];
  totalRows?: (string | number)[][];
  signatures?: [PrintableSignature, PrintableSignature, PrintableSignature];
}

/**
 * A4 print of an asset document (requisition, PO, handover, disposal …) in the same
 * letterhead, bordered layout and "Made by BridgeOne" footer as purchase documents.
 */
export function AssetPrintModal({ spec, onClose }: { spec: AssetPrintSpec | null; onClose: () => void }) {
  if (!spec) return null;
  return (
    <ModalDialog isOpen onClose={onClose} title={`Print — ${spec.title}`} maxWidth="4xl">
      <PrintablePurchaseDoc
        officeName={spec.officeName ?? undefined}
        title={spec.title}
        metaLeft={spec.metaLeft}
        metaRight={spec.metaRight}
        columns={spec.columns}
        rows={spec.rows}
        totalRows={spec.totalRows}
        signatures={spec.signatures}
      />
      <PurchasePrintToolbar pdfUrl="" onClose={onClose} canExportPdf={false} />
    </ModalDialog>
  );
}

/** Small icon button that opens a document's print view. */
export function AssetPrintButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className="inline-flex size-6 items-center justify-center rounded text-ink-muted hover:bg-control hover:text-ink"
    >
      <Printer className="size-3.5" />
    </button>
  );
}

/**
 * Asks for a reason before a destructive action (cancel a requisition / PO). The confirm
 * button shows a spinner while the action runs; the dialog stays open if it fails.
 */
export function AssetReasonPrompt({
  open,
  title,
  detail,
  confirmLabel = "Confirm",
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  detail?: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  if (!open) return null;
  const close = () => {
    if (pending) return;
    setReason("");
    onCancel();
  };
  return (
    <ModalDialog isOpen onClose={close} title={title} maxWidth="md">
      <div className="space-y-3">
        {detail && <p className="text-xs text-ink-muted">{detail}</p>}
        <label className="block text-xs font-semibold text-ink-muted">
          Reason <span className="text-rose-600">*</span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            autoFocus
            className={`${assetInputCls} mt-1 h-auto py-1.5`}
            placeholder="Why is this being cancelled?"
          />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={close} disabled={pending} className="h-8 rounded border border-line px-3 text-xs font-medium text-ink hover:bg-control disabled:opacity-50">
            Back
          </button>
          <button
            type="button"
            disabled={pending || !reason.trim()}
            onClick={async () => {
              setPending(true);
              try {
                await onConfirm(reason.trim());
                setReason("");
              } finally {
                setPending(false);
              }
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            {pending && <Spinner className="size-3.5" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}

export const fmtDate = (iso?: string | null) => {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
};
