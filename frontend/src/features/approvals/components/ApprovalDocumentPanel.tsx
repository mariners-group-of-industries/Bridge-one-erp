"use client";

import { ExternalLink, FileImage, FileText, Paperclip } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import type { ApprovalDocumentDetails, ApprovalDocumentFile } from "../types";

const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fileSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const isImage = (file: ApprovalDocumentFile) => file.mimeType.startsWith("image/");

const STAGE_BADGE: Record<string, "success" | "warning" | "danger" | "neutral"> = { APPROVED: "success", PENDING: "warning", REJECTED: "danger", SKIPPED: "neutral" };

/** Everything the approver checks before deciding: fields, voucher lines and the approval stages. */
export function ApprovalDocumentPanel({ details }: { details: ApprovalDocumentDetails }) {
  const debit = details.lines.reduce((sum, line) => sum + line.debit, 0);
  const credit = details.lines.reduce((sum, line) => sum + line.credit, 0);
  return (
    <div className="flex flex-col gap-3 rounded border border-line bg-surface p-3 shadow-2xs">
      <p className="text-sm font-semibold text-ink">{details.heading}</p>

      <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {details.fields.map((field) => (
          <div key={field.label} className="min-w-0">
            <dt className="text-xs font-medium text-ink-muted">{field.label}</dt>
            <dd className="text-[13px] leading-relaxed break-words text-ink">{field.value}</dd>
          </div>
        ))}
      </dl>

      {details.lines.length > 0 && (
        <div className="overflow-x-auto rounded border border-line">
          <table className="w-full min-w-[28rem] text-left text-[13px]">
            <thead className="bg-grid-head text-[13px] font-semibold text-grid-head-ink">
              <tr className="border-b border-line">
                <th scope="col" className="px-2 py-1.5">Account</th>
                <th scope="col" className="px-2 py-1.5">Customer / partner</th>
                <th scope="col" className="px-2 py-1.5 text-right">Debit</th>
                <th scope="col" className="px-2 py-1.5 text-right">Credit</th>
              </tr>
            </thead>
            <tbody>
              {details.lines.map((line, index) => (
                <tr key={index} className="border-b border-line last:border-b-0">
                  <td className="px-2 py-1 text-ink">
                    {line.account}
                    {line.narration && <span className="block text-xs text-ink-muted">{line.narration}</span>}
                  </td>
                  <td className="px-2 py-1 text-ink-muted">{line.partner ?? "—"}</td>
                  <td className="px-2 py-1 text-right text-ink tabular-nums">{line.debit ? money(line.debit) : ""}</td>
                  <td className="px-2 py-1 text-right text-ink tabular-nums">{line.credit ? money(line.credit) : ""}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-line bg-canvas font-semibold">
                <td className="px-2 py-1 text-ink" colSpan={2}>
                  Total
                </td>
                <td className="px-2 py-1 text-right text-ink tabular-nums">{money(debit)}</td>
                <td className="px-2 py-1 text-right text-ink tabular-nums">{money(credit)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {details.stages.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-medium text-ink-muted">Approval stages</p>
          <ol className="flex flex-col gap-1">
            {details.stages.map((stage) => (
              <li key={stage.stageNo} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
                <span className="font-semibold text-ink">
                  {stage.stageNo}. {stage.name}
                </span>
                <Badge variant={STAGE_BADGE[stage.status] ?? "neutral"}>{stage.status === "PENDING" ? "Waiting" : stage.status.charAt(0) + stage.status.slice(1).toLowerCase()}</Badge>
                <span className="text-xs text-ink-muted">
                  {stage.actedBy ? `${stage.actedBy}${stage.actedAt ? ` · ${formatDateTime(stage.actedAt)}` : ""}` : stage.approvers.join(", ")}
                </span>
                {stage.comment && <span className="text-xs text-ink-muted">“{stage.comment}”</span>}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

/** The file icon of a row: shows how many files there are and opens them. */
export function ApprovalFilesButton({ reference, files }: { reference: string; files: ApprovalDocumentFile[] }) {
  const [open, setOpen] = useState(false);
  if (files.length === 0) {
    return (
      <span className="inline-flex size-7 items-center justify-center text-ink-faint" title="No documents attached">
        <Paperclip aria-hidden="true" className="size-3.5" />
        <span className="sr-only">No documents attached</span>
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={`Open ${files.length} attached ${files.length === 1 ? "document" : "documents"}`}
        className={cn(buttonClasses("ghost", "icon"), "w-auto gap-1 px-1.5 text-accent-strong focus-visible:ring-2 focus-visible:ring-blue-500/20")}
      >
        <Paperclip aria-hidden="true" />
        <span className="text-xs font-semibold tabular-nums">{files.length}</span>
        <span className="sr-only">documents of {reference}</span>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} size="lg" title={`Documents — ${reference}`} description="Open a file to verify it. PDFs and pictures open in a new tab.">
        <ul className="flex flex-col gap-2 pt-1">
          {files.map((file) => (
            <li key={file.id} className="flex flex-col gap-2 rounded border border-line p-2">
              <div className="flex items-center gap-2">
                {isImage(file) ? <FileImage aria-hidden="true" className="size-4 shrink-0 text-ink-muted" /> : <FileText aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />}
                <span className="min-w-0 flex-1 truncate text-[13px] text-ink" title={file.name}>
                  {file.name}
                </span>
                <span className="text-xs text-ink-muted tabular-nums">{fileSize(file.size)}</span>
                <a href={file.url} target="_blank" rel="noopener noreferrer" className={cn(buttonClasses("secondary", "sm"), "min-h-8")}>
                  Open
                  <ExternalLink aria-hidden="true" />
                </a>
              </div>
              {isImage(file) && (
                <a href={file.url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded border border-line bg-canvas">
                  {/* eslint-disable-next-line @next/next/no-img-element -- authorised API stream, not a static asset */}
                  <img src={file.url} alt={file.name} loading="lazy" className="mx-auto max-h-72 w-auto object-contain" />
                </a>
              )}
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  );
}
