"use client";

import { Check, ChevronLeft, ChevronRight, CircleAlert, FileText, Paperclip, RefreshCw, Search, X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { CONTROL, Checkbox, SelectField, TextAreaField, TextField } from "@/components/ui/form-field";
import { Card, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { decide, fetchPendingDocuments, type Decision } from "../services/decisions";
import type { ApprovalDocumentFile, PendingListDocument } from "../types";
import { ApprovalDocumentPanel } from "./ApprovalDocumentPanel";

/**
 * Multilayer Approval › Journal Voucher, as in Managerium: the vouchers waiting for the
 * signed-in approver's stage. Approving clears their stage and the voucher leaves their
 * list (an advance collection then waits for the Manager, then the CEO, whose approval
 * posts it to the ledger).
 */

const CATEGORY = "journal-voucher";
const PAGE_SIZES = [25, 50, 100, 200];
const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (iso: string) => iso.slice(0, 10);
/** dd-mm-yyyy, as Managerium shows dates. */
const dmy = (iso: string) => day(iso).split("-").reverse().join("-");
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

type Filters = { officeId: string; transType: string; createdBy: string; from: string; to: string };
const EMPTY: Filters = { officeId: "", transType: "", createdBy: "", from: "", to: "" };

/** Distinct, sorted select options from the listed vouchers. */
function options(values: [string, string][], all: string) {
  const unique = [...new Map(values.filter(([value]) => value)).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  return [{ value: "", label: all }, ...unique.map(([value, label]) => ({ value, label }))];
}

/** Grid cell: Managerium's bordered table. */
const CELL = "border border-line px-2 py-1.5 align-top";
const HEAD = "border border-line px-2 py-1.5 text-left align-middle";

export function JournalVoucherApprovalView() {
  const toast = useToast();
  const list = useResource(`approval-pending:${CATEGORY}`, () => fetchPendingDocuments(CATEGORY), { refreshOnFocus: true });
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [search, setSearch] = useState("");
  const [pageSize, setPageSize] = useState(50);
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [acting, setActing] = useState<Decision | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState<Map<string, string>>(new Map());
  const [viewing, setViewing] = useState<PendingListDocument | null>(null);
  const [attachments, setAttachments] = useState<PendingListDocument | null>(null);

  const all = useMemo(() => list.data?.documents ?? [], [list.data]);
  const offices = useMemo(() => options(all.map((d) => [d.details?.voucher?.officeId ?? "", d.details?.voucher?.officeName ?? ""]), "All offices"), [all]);
  const types = useMemo(() => options(all.map((d) => [d.details?.voucher?.transType ?? "", d.details?.voucher?.transType ?? ""]), "All types"), [all]);
  const creators = useMemo(() => options(all.map((d) => [d.details?.voucher?.createdBy ?? "", d.details?.voucher?.createdBy ?? ""]), "All users"), [all]);

  const term = search.trim().toLowerCase();
  const rows = all.filter((doc) => {
    const v = doc.details?.voucher;
    if (applied.officeId && v?.officeId !== applied.officeId) return false;
    if (applied.transType && v?.transType !== applied.transType) return false;
    if (applied.createdBy && v?.createdBy !== applied.createdBy) return false;
    const date = v ? day(v.transactionDate) : day(doc.createdAt);
    if (applied.from && date < applied.from) return false;
    if (applied.to && date > applied.to) return false;
    if (!term) return true;
    const text = [doc.reference, v?.number, v?.officeName, v?.transType, v?.narration, v?.createdBy, ...(doc.details?.lines ?? []).flatMap((l) => [l.account, l.partner])];
    return text.some((value) => value?.toLowerCase().includes(term));
  });
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages - 1);
  const shown = rows.slice(current * pageSize, (current + 1) * pageSize);
  // Only rows still listed count as selected (decided ones leave after a reload).
  const selected = rows.filter((row) => picked.has(row.id));
  const allSelected = shown.length > 0 && shown.every((row) => picked.has(row.id));

  function view(event: FormEvent) {
    event.preventDefault();
    setPage(0);
    if (JSON.stringify(filters) === JSON.stringify(applied)) list.reload();
    else setApplied(filters);
  }

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  function toggleAll() {
    setPicked((prev) => {
      const next = new Set(prev);
      for (const row of shown) {
        if (allSelected) next.delete(row.id);
        else next.add(row.id);
      }
      return next;
    });
  }

  function open(decision: Decision) {
    setReason("");
    setActing(decision);
  }

  async function run() {
    if (!acting) return;
    if (acting === "reject" && !reason.trim()) return;
    setBusy(true);
    const failed = new Map<string, string>();
    let done = 0;
    // One at a time: approvals of the same pipeline stage must not race each other.
    for (const doc of selected) {
      try {
        await decide(CATEGORY, acting, { doc, remarks: reason.trim() });
        done += 1;
      } catch (error) {
        failed.set(doc.id, errorMessage(error));
      }
    }
    const verb = acting === "approve" ? "approved" : "rejected";
    setBusy(false);
    setActing(null);
    setFailures(failed);
    setPicked(new Set(failed.keys()));
    if (done > 0) toast.success(`${done} ${done === 1 ? "voucher" : "vouchers"} ${verb}.`);
    if (failed.size === 1) toast.error(`Could not be ${verb}: ${[...failed.values()][0]}`);
    else if (failed.size > 1) toast.error(`${failed.size} could not be ${verb}. See the rows marked in red.`);
    list.reload();
  }

  const filtered = !!(applied.officeId || applied.transType || applied.createdBy || applied.from || applied.to || term);

  return (
    <PageContainer className="max-w-none">
      <PageHead
        title="Journal Voucher"
        actions={
          <>
            <Button variant="primary" disabled={selected.length === 0 || busy} onClick={() => open("approve")} title={selected.length === 0 ? "Select vouchers first" : undefined}>
              <Check aria-hidden="true" />
              Approve
            </Button>
            <Button variant="danger" disabled={selected.length === 0 || busy} onClick={() => open("reject")} title={selected.length === 0 ? "Select vouchers first" : undefined}>
              <X aria-hidden="true" />
              Reject
            </Button>
          </>
        }
      />

      <Card>
        <div className="flex justify-end px-4 pt-3">
          <label className="relative w-full sm:w-72">
            <span className="sr-only">Search vouchers</span>
            <Search aria-hidden="true" className="pointer-events-none absolute top-1.5 right-2 size-4 text-ink-faint" />
            <input
              type="search"
              value={search}
              placeholder="Search…"
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(0);
              }}
              className={cn(CONTROL, "h-7 pr-8")}
            />
          </label>
        </div>
        <form onSubmit={view} className="grid items-end gap-3 px-4 pt-1 pb-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[repeat(5,minmax(0,1fr))_auto]">
          <SelectField label="Office" options={offices} value={filters.officeId} onChange={(event) => setFilters({ ...filters, officeId: event.target.value })} />
          <SelectField label="Transaction Type" options={types} value={filters.transType} onChange={(event) => setFilters({ ...filters, transType: event.target.value })} />
          <SelectField label="Created By" options={creators} value={filters.createdBy} onChange={(event) => setFilters({ ...filters, createdBy: event.target.value })} />
          <TextField label="From Date" type="date" max={filters.to || undefined} value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} />
          <TextField label="To Date" type="date" min={filters.from || undefined} value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} />
          <Button type="submit" variant="primary" loading={list.loading} className="min-w-20">
            {!list.loading && <RefreshCw aria-hidden="true" />}
            View
          </Button>
        </form>

        {list.error && !list.data ? (
          <ErrorState message={errorMessage(list.error)} onRetry={list.reload} />
        ) : !list.data ? (
          <LoadingState label="Loading pending vouchers…" />
        ) : (
          <div aria-busy={list.loading} className={cn("transition-opacity", list.loading && "opacity-60")}>
            <div className="overflow-x-auto px-4">
              <table className="w-full min-w-[1400px] border-collapse text-left text-[13px]">
                <thead className="bg-accent-soft text-[13px] font-semibold text-ink">
                  <tr>
                    <th scope="col" className={cn(HEAD, "w-10 px-1")}>
                      <label className="flex size-8 cursor-pointer items-center justify-center">
                        <Checkbox tone="accent" aria-label={allSelected ? "Clear selection" : "Select all on this page"} checked={allSelected} disabled={busy || shown.length === 0} onChange={toggleAll} />
                      </label>
                    </th>
                    <th scope="col" className={cn(HEAD, "w-10")}>
                      Sl.
                    </th>
                    <th scope="col" className={cn(HEAD, "w-24")}>
                      Create Date
                    </th>
                    <th scope="col" className={cn(HEAD, "w-24")}>
                      Trans. Date
                    </th>
                    <th scope="col" className={cn(HEAD, "w-36")}>
                      Trans. No.
                    </th>
                    <th scope="col" className={cn(HEAD, "w-32")}>
                      Office Name
                    </th>
                    <th scope="col" className={cn(HEAD, "w-32")}>
                      Trans. Type
                    </th>
                    <th scope="col" className={HEAD}>
                      Account Name
                    </th>
                    <th scope="col" className={cn(HEAD, "w-28 text-right")}>
                      Debit
                    </th>
                    <th scope="col" className={cn(HEAD, "w-28 text-right")}>
                      Credit
                    </th>
                    <th scope="col" className={cn(HEAD, "w-44")}>
                      Narration
                    </th>
                    <th scope="col" className={cn(HEAD, "w-36")}>
                      Created By
                    </th>
                    <th scope="col" className={cn(HEAD, "w-16 text-center")}>
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.length === 0 ? (
                    <tr>
                      <td colSpan={13} className={cn(CELL, "py-12 text-center")}>
                        <p className="text-sm font-semibold text-ink">Nothing is waiting</p>
                        <p className="text-xs text-ink-muted">No journal voucher is waiting for your approval{filtered ? " for these filters" : ""}.</p>
                      </td>
                    </tr>
                  ) : (
                    shown.map((doc, index) => {
                      const v = doc.details?.voucher;
                      // Debit lines first, then the credit lines (indented), as in Managerium.
                      const lines = [...(doc.details?.lines ?? [])].sort((a, b) => Number(b.debit > 0) - Number(a.debit > 0));
                      const checked = picked.has(doc.id);
                      const failure = failures.get(doc.id);
                      const files = doc.details?.files ?? [];
                      const created = v?.createdAt ?? doc.createdAt;
                      return (
                        <tr key={doc.id} className={cn(checked ? "bg-accent-soft/50" : "hover:bg-canvas")}>
                          <td className={cn(CELL, "px-1 align-middle")}>
                            <label className="flex size-8 cursor-pointer items-center justify-center">
                              <Checkbox tone="accent" aria-label={`Select ${v?.number ?? doc.reference}`} checked={checked} disabled={busy} onChange={() => toggle(doc.id)} />
                            </label>
                          </td>
                          <td className={cn(CELL, "text-ink-muted tabular-nums")}>{current * pageSize + index + 1}</td>
                          <td className={cn(CELL, "whitespace-nowrap tabular-nums")}>
                            {dmy(created)}
                            <span className="block text-xs text-ink-muted">{clock(created)}</span>
                          </td>
                          <td className={cn(CELL, "whitespace-nowrap tabular-nums")}>{v ? dmy(v.transactionDate) : ""}</td>
                          <td className={CELL}>
                            <button
                              type="button"
                              onClick={() => setViewing(doc)}
                              disabled={!doc.details}
                              title="View details"
                              className="min-h-6 text-left font-mono text-xs font-semibold break-all text-accent-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:text-ink disabled:no-underline"
                            >
                              {v?.number ?? doc.reference}
                            </button>
                            {failure && (
                              <span className="mt-0.5 flex items-start gap-1 text-xs text-danger">
                                <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                                <span className="line-clamp-3" title={failure}>
                                  {failure}
                                </span>
                              </span>
                            )}
                          </td>
                          <td className={CELL}>{v?.officeName ?? ""}</td>
                          <td className={CELL}>{v?.transType ?? ""}</td>
                          <td className={CELL}>
                            <ul className="flex min-w-72 flex-col gap-1">
                              {lines.map((line, i) => (
                                <li key={i} className={cn("leading-snug", line.credit > 0 && !line.debit && "pl-6")}>
                                  {line.account}
                                  {line.partner ? `: ${line.partner}` : ""}
                                </li>
                              ))}
                            </ul>
                          </td>
                          <td className={cn(CELL, "text-right tabular-nums")}>
                            <ul className="flex flex-col gap-1">
                              {lines.map((line, i) => (
                                <li key={i} className="leading-snug">
                                  {line.debit ? money(line.debit) : " "}
                                </li>
                              ))}
                            </ul>
                          </td>
                          <td className={cn(CELL, "text-right tabular-nums")}>
                            <ul className="flex flex-col gap-1">
                              {lines.map((line, i) => (
                                <li key={i} className="leading-snug">
                                  {line.credit ? money(line.credit) : " "}
                                </li>
                              ))}
                            </ul>
                          </td>
                          <td className={cn(CELL, "break-words")}>{v?.narration ?? ""}</td>
                          <td className={CELL}>{v?.createdBy ?? ""}</td>
                          <td className={cn(CELL, "text-center align-middle")}>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={files.length ? `Attachments of ${doc.reference}` : "No attachment"}
                              title={files.length ? `${files.length} attachment${files.length === 1 ? "" : "s"}` : "No attachment"}
                              onClick={() => setAttachments(doc)}
                              disabled={files.length === 0}
                              className={files.length ? "text-accent-strong" : undefined}
                            >
                              <Paperclip />
                            </Button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-2 px-4 py-3 text-xs text-ink-muted" aria-live="polite">
              {selected.length > 0 && (
                <span className="mr-auto">
                  <span className="font-semibold text-ink tabular-nums">{selected.length}</span> selected
                </span>
              )}
              {list.data.truncated && <span className="mr-auto text-warning">Oldest shown first; approve some to see the rest.</span>}
              <label className="flex items-center gap-2">
                Rows per page:
                <select
                  value={pageSize}
                  onChange={(event) => {
                    setPageSize(Number(event.target.value));
                    setPage(0);
                  }}
                  className={cn(CONTROL, "h-7 w-20")}
                >
                  {PAGE_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </label>
              <span className="tabular-nums">
                {rows.length === 0 ? "0–0" : `${current * pageSize + 1}–${current * pageSize + shown.length}`} of {rows.length}
              </span>
              <span className="flex items-center gap-1">
                <Button variant="ghost" size="icon" aria-label="Previous page" disabled={current === 0} onClick={() => setPage(current - 1)}>
                  <ChevronLeft />
                </Button>
                <Button variant="ghost" size="icon" aria-label="Next page" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
                  <ChevronRight />
                </Button>
              </span>
            </div>
          </div>
        )}
      </Card>

      <Dialog
        open={acting !== null}
        title={acting === "reject" ? "Are you sure you want to reject?" : "Are you sure you want to approve?"}
        onClose={busy ? () => undefined : () => setActing(null)}
        onSubmit={run}
        footer={
          <>
            <Button onClick={() => setActing(null)} disabled={busy}>
              No
            </Button>
            <Button type="submit" variant={acting === "reject" ? "danger" : "primary"} loading={busy} disabled={acting === "reject" && !reason.trim()}>
              Yes
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-muted">
          {selected.length === 1 ? (
            <>
              Trans. No : <span className="font-mono text-xs font-semibold text-ink">{selected[0].details?.voucher?.number ?? selected[0].reference}</span>
            </>
          ) : (
            <>
              <span className="font-semibold text-ink tabular-nums">{selected.length}</span> vouchers selected.
            </>
          )}
        </p>
        {acting === "reject" && (
          <div className="mt-3">
            <TextAreaField label="Reason" required hint="The creator sees this reason." rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
          </div>
        )}
      </Dialog>

      <Dialog open={viewing !== null} onClose={() => setViewing(null)} size="xl" title={viewing?.details?.voucher?.number ?? viewing?.reference ?? ""} footer={<Button onClick={() => setViewing(null)}>Close</Button>}>
        {viewing?.details && <ApprovalDocumentPanel details={viewing.details} />}
      </Dialog>

      <AttachmentDialog files={attachments?.details?.files ?? []} open={attachments !== null} onClose={() => setAttachments(null)} />
    </PageContainer>
  );
}

/** Managerium's "Attachment" pop-up: each file shown large, PDFs in a viewer. */
function AttachmentDialog({ files, open, onClose }: { files: ApprovalDocumentFile[]; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} size="xl" title="Attachment" footer={<Button onClick={onClose}>Close</Button>}>
      <ul className="flex flex-col gap-4 pt-1">
        {files.map((file) => (
          <li key={file.id} className="flex flex-col gap-2">
            <a href={file.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center gap-1.5 self-start text-xs font-medium text-accent-strong hover:underline focus-visible:outline-2">
              <FileText aria-hidden="true" className="size-3.5" />
              {file.name}
            </a>
            {file.mimeType.startsWith("image/") ? (
              // eslint-disable-next-line @next/next/no-img-element -- authorised API stream, not a static asset
              <img src={file.url} alt={file.name} className="mx-auto max-h-[65vh] w-auto rounded border border-line object-contain" />
            ) : file.mimeType === "application/pdf" ? (
              <iframe src={file.url} title={file.name} className="h-[65vh] w-full rounded border border-line" />
            ) : null}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
