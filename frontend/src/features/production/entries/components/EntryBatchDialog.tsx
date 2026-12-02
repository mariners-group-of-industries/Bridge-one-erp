"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextField } from "@/components/ui/form-field";
import { cn } from "@/lib/cn";
import { qty2 } from "@/features/production/orders/components/OrderParts";
import { batchSchema, formatLocalDateTime, shelfLifeDays, type BatchInput } from "../schemas/entry.schema";

/** A batch / lot row of the form ("key" only identifies it on screen). */
export type BatchRow = BatchInput & { qty: number; key: string };

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** The browser's current local date and time, as a datetime-local value ("2026-12-01T16:14"). */
export function nowLocal(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export const batchedQty = (batches: { qty: number }[]) => round3(batches.reduce((sum, batch) => sum + batch.qty, 0));

/**
 * "Create Batch/Lot" (Managerium): splits the entry's good units into batches / lots,
 * each with its manufacturing date, expiry date (shelf life shown) and quantity.
 */
export function EntryBatchDialog({
  open,
  onClose,
  quantity,
  uom,
  batches,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  /** Good units to split (Total − Reject). */
  quantity: number;
  uom: string;
  batches: BatchRow[];
  onChange: (batches: BatchRow[]) => void;
}) {
  const remaining = round3(quantity - batchedQty(batches));
  const [draft, setDraft] = useState({ mfgDate: nowLocal(), expiryDate: "", batchNo: "", qty: "" });
  const [error, setError] = useState<string>();
  const shelfLife = draft.mfgDate && draft.expiryDate ? shelfLifeDays(draft.mfgDate, draft.expiryDate) : null;

  function add() {
    if (quantity <= 0) return setError("Enter Total QTY (more than 0) on the Production Entry form first.");
    // Quantity left blank takes everything still to batch.
    const qty = draft.qty.trim() === "" ? remaining : Number(draft.qty);
    const parsed = batchSchema.safeParse({ ...draft, qty });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message);
    if (qty > remaining + 1e-9) return setError(remaining > 0 ? `Only ${qty2(remaining)} ${uom} are left to batch.` : "Every good unit is already in a batch.");
    if (batches.some((batch) => batch.batchNo.trim().toLowerCase() === parsed.data.batchNo.toLowerCase())) return setError(`Batch / lot ${parsed.data.batchNo} is already added.`);
    onChange([...batches, { ...parsed.data, qty: round3(qty), key: crypto.randomUUID() }]);
    // The dates usually stay the same for the next batch.
    setDraft({ ...draft, batchNo: "", qty: "" });
    setError(undefined);
  }

  return (
    <Dialog
      open={open}
      title="Create Batch/Lot"
      size="2xl"
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
      footer={
        <Button type="button" variant="ghost" className="!text-danger hover:!text-danger" onClick={onClose}>
          CLOSE
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-base font-semibold text-ink">
          <span>
            Quantity: {qty2(quantity)} {uom}
          </span>
          <span className={cn(remaining < 0 ? "text-danger" : remaining > 0 ? "text-warning" : "text-success")}>Remaining: {qty2(remaining)}</span>
        </div>
        {quantity <= 0 && (
          <p className="rounded-md bg-control px-3 py-2 text-xs text-ink-muted">
            Enter <span className="font-semibold text-ink">Total QTY</span> on the Production Entry form first, then add batches / lots here.
          </p>
        )}
        <div className="grid items-end gap-3 sm:grid-cols-3">
          <TextField
            label="Manufacturing Date"
            required
            type="datetime-local"
            value={draft.mfgDate}
            onChange={(event) => setDraft({ ...draft, mfgDate: event.target.value })}
          />
          <TextField
            label="Shelf Life"
            value={shelfLife === null ? "" : shelfLife <= 0 ? "Must be after Mfg. Date" : `${shelfLife} Days`}
            placeholder="Shelf Life"
            className="bg-control/60 text-ink-muted"
            readOnly
            tabIndex={-1}
          />
          <TextField
            label="Expired Date"
            required
            type="datetime-local"
            min={draft.mfgDate || undefined}
            value={draft.expiryDate}
            onChange={(event) => setDraft({ ...draft, expiryDate: event.target.value })}
          />
          <TextField
            label="Batch/Lot No."
            required
            maxLength={60}
            placeholder="Batch/Lot No."
            value={draft.batchNo}
            onChange={(event) => setDraft({ ...draft, batchNo: event.target.value })}
          />
          <TextField
            label={`Quantity (${uom})`}
            type="number"
            min={0}
            step="any"
            placeholder={remaining > 0 ? qty2(remaining) : "0"}
            value={draft.qty}
            onChange={(event) => setDraft({ ...draft, qty: event.target.value })}
          />
          <Button type="submit" variant="primary" disabled={remaining <= 0}>
            <Plus aria-hidden="true" />
            Add
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="data-grid w-full min-w-[640px]">
            <thead>
              <tr>
                {["Mfg. Date", "Shelf Life", "Expired Date", "Batch/Lot No.", "Quantity", "Action"].map((header, index) => (
                  <th key={header} scope="col" className={cn("px-2.5 py-2", index === 4 ? "text-right" : index === 5 ? "text-center" : "text-left")}>
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {batches.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-2.5 py-4 text-center text-ink-faint">
                    No batch yet. Fill in the dates, batch / lot no and quantity, then Add.
                  </td>
                </tr>
              ) : (
                batches.map((batch) => (
                  <tr key={batch.key}>
                    <td className="px-2.5 py-1.5 whitespace-nowrap">{formatLocalDateTime(batch.mfgDate)}</td>
                    <td className="px-2.5 py-1.5 whitespace-nowrap tabular-nums">{shelfLifeDays(batch.mfgDate, batch.expiryDate)} Days</td>
                    <td className="px-2.5 py-1.5 whitespace-nowrap">{formatLocalDateTime(batch.expiryDate)}</td>
                    <td className="px-2.5 py-1.5 font-medium text-ink">{batch.batchNo}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{qty2(batch.qty)}</td>
                    <td className="px-2.5 py-1 text-center">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove batch ${batch.batchNo}`}
                        title="Remove"
                        onClick={() => onChange(batches.filter((candidate) => candidate.key !== batch.key))}
                      >
                        <Trash2 />
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Dialog>
  );
}
