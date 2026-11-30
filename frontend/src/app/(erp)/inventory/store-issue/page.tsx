"use client";

import React, { useState, useMemo } from "react";
import { useResource } from "@/hooks/use-resource";
import { InventoryTabBar, tabBarButton } from "@/features/inventory/components/InventoryTabBar";
import { InventoryDocumentDialog, type DocumentFormConfig } from "@/features/inventory/components/InventoryDocumentDialog";
import { dmy, inventoryApi, today } from "@/features/inventory/services/inventory.api";
import type { InventoryDocument } from "@/features/inventory/schemas/document.schema";
import { ModalDialog } from "@/components/purchase/ModalDialog";
import { toast } from "@/components/purchase/Toast";
import {
  Plus,
  Printer,
  Eye,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  FileSpreadsheet,
  Paperclip,
  Upload,
} from "lucide-react";
import { useFeaturePermissions, needsPermission } from "@/lib/permissions/useFeaturePermissions";
import { BulkUploadDialog } from "@/features/configuration/entity-master-data/components/BulkUploadDialog";
import { NativeDateInput } from "@/components/ui/date-input";

// ============================================================================
// TYPES
// ============================================================================
type StoreIssueTab = "APPROVED_REQUISITION" | "ISSUED_ITEM";

interface ApprovedRequisitionRow {
  sl: number;
  id: string;
  docDate: string;
  reqCode: string;
  date: string;
  userType: string;
  user: string;
  remarks: string;
  status: "Approved" | "Pending" | "Rejected";
}

interface IssuedItemRow {
  id: string;
  docDate: string;
  issueCode: string;
  issueDate: string;
  requisitionCode: string;
  productionEntryCode: string;
  userType: string;
  user: string;
  remarks: string;
  /** Attached file (PDF or image), if any. */
  attachment: { id: string; name: string } | null;
}

const USER_TYPES = ["Employee", "Department", "Project"] as const;
const USER_TYPE_OPTIONS = [{ value: "", label: "User Type" }, ...USER_TYPES.map((t) => ({ value: t, label: t }))];

/** Store issues post the issued quantity out of the store (stock ledger). */
const ISSUE_FORM: DocumentFormConfig = {
  slug: "store-issue",
  title: "Create Store Issue",
  warehouses: "one",
  offices: true,
  dateLabel: "Issue Date",
  fulfils: { slug: "store-requisition", label: "Requisition Code" },
  // iBOS: Employee / Department / Project radio; Issue For is the expense account charged.
  subtype: { label: "User Type", options: USER_TYPES, radio: true },
  fields: [
    { key: "createDate", label: "Create Date", kind: "date", required: true },
    { key: "employee", label: "Employee", kind: "employee", required: true, saveAs: "partyName", when: ["Employee"] },
    { key: "department", label: "Department", kind: "department", required: true, saveAs: "partyName", when: ["Department"] },
    { key: "project", label: "Project", kind: "project", required: true, saveAs: "partyName", when: ["Project"] },
    { key: "issueType", label: "Issue Type", kind: "select", options: ["Others"], defaultValue: "Others" },
    { key: "issueFor", label: "Issue For", kind: "expenseHead", required: true, placeholder: "Chart Of Accounts" },
    { key: "receiveBy", label: "Receive By", kind: "employee" },
    { key: "attachment", label: "Attachment", kind: "file" },
  ],
  columns: ["code", "name", "cost", "amount", "uom", "qty"],
  columnLabels: { code: "Code", name: "Item", cost: "Avg. Cost", amount: "Issue Amount", qty: "Quantity" },
  qtyLabel: "Issue Quantity",
};

export default function StoreIssuePage() {
  const perms = useFeaturePermissions("/inventory/store-issue");
  const [activeTab, setActiveTab] = useState<StoreIssueTab>("APPROVED_REQUISITION");
  const [searchTerm, setSearchTerm] = useState("");

  // Tab 1 Filters
  const [reqFromDate, setReqFromDate] = useState("");
  const [reqToDate, setReqToDate] = useState("");
  const [reqRowsPerPage, setReqRowsPerPage] = useState(50);
  const [reqPage, setReqPage] = useState(1);

  // Tab 2 Filters
  const [issueFromDate, setIssueFromDate] = useState("");
  const [issueToDate, setIssueToDate] = useState("");
  const [issueUserType, setIssueUserType] = useState("");
  const [issueRowsPerPage, setIssueRowsPerPage] = useState(50);
  const [issuePage, setIssuePage] = useState(1);

  // Direct Store Issue Modal
  const [isDirectIssueOpen, setIsDirectIssueOpen] = useState(false);

  // Issue Action Modal (for issuing against approved requisition)
  const [activeRequisitionForIssue, setActiveRequisitionForIssue] = useState<ApprovedRequisitionRow | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);

  const approvedDocs = useResource("store-requisition-approved", () => inventoryApi.list("store-requisition", { status: "APPROVED" }));
  const issueDocs = useResource("store-issue-all", () => inventoryApi.list("store-issue"));
  const reload = () => {
    approvedDocs.reload();
    issueDocs.reload();
  };
  const approvedRows = useMemo<ApprovedRequisitionRow[]>(
    () =>
      (approvedDocs.data ?? []).map((d, i) => ({
        sl: i + 1,
        id: d.id,
        docDate: d.docDate,
        reqCode: d.number,
        date: dmy(d.docDate),
        userType: d.subtype ?? "",
        user: d.partyName ?? "",
        remarks: d.remarks ?? "",
        status: "Approved" as const,
      })),
    [approvedDocs.data],
  );
  const issuedRows = useMemo<IssuedItemRow[]>(
    () =>
      (issueDocs.data ?? []).map((d) => ({
        id: d.id,
        docDate: d.docDate,
        issueCode: d.number,
        issueDate: dmy(d.docDate),
        requisitionCode: d.request?.number ?? "Direct",
        productionEntryCode: d.reference ?? "",
        userType: d.subtype ?? "",
        user: d.partyName ?? "",
        remarks: d.remarks ?? "",
        attachment: d.meta?.attachment ? { id: d.meta.attachment, name: d.meta.attachmentName ?? "Attachment" } : null,
      })),
    [issueDocs.data],
  );

  // Filtered Approved Requisitions
  const filteredApproved = useMemo(() => {
    return approvedRows.filter((row) => {
      if ((reqFromDate && row.docDate < reqFromDate) || (reqToDate && row.docDate > reqToDate)) return false;
      if (searchTerm) {
        const s = searchTerm.toLowerCase();
        const match =
          row.reqCode.toLowerCase().includes(s) ||
          row.remarks.toLowerCase().includes(s) ||
          row.status.toLowerCase().includes(s);
        if (!match) return false;
      }
      return true;
    });
  }, [approvedRows, reqFromDate, reqToDate, searchTerm]);

  const totalReqPages = Math.ceil(filteredApproved.length / reqRowsPerPage) || 1;
  const paginatedApproved = useMemo(() => {
    const start = (reqPage - 1) * reqRowsPerPage;
    return filteredApproved.slice(start, start + reqRowsPerPage);
  }, [filteredApproved, reqPage, reqRowsPerPage]);

  // Filtered Issued Items
  const filteredIssued = useMemo(() => {
    return issuedRows.filter((row) => {
      if (issueUserType && row.userType !== issueUserType) return false;
      if ((issueFromDate && row.docDate < issueFromDate) || (issueToDate && row.docDate > issueToDate)) return false;
      if (searchTerm) {
        const s = searchTerm.toLowerCase();
        const match =
          row.issueCode.toLowerCase().includes(s) ||
          row.requisitionCode.toLowerCase().includes(s) ||
          row.productionEntryCode.toLowerCase().includes(s);
        if (!match) return false;
      }
      return true;
    });
  }, [issuedRows, issueUserType, issueFromDate, issueToDate, searchTerm]);

  const totalIssuePages = Math.ceil(filteredIssued.length / issueRowsPerPage) || 1;
  const paginatedIssued = useMemo(() => {
    const start = (issuePage - 1) * issueRowsPerPage;
    return filteredIssued.slice(start, start + issueRowsPerPage);
  }, [filteredIssued, issuePage, issueRowsPerPage]);

  return (
    <div className="bg-surface space-y-2 p-3 flex flex-col md:h-[calc(100dvh-3.5rem)] md:overflow-hidden print:block print:h-auto print:overflow-visible">
      <InventoryTabBar
        title="Store Issue"
        tabs={[
          { id: "APPROVED_REQUISITION", label: "APPROVED REQUISITION LIST" },
          { id: "ISSUED_ITEM", label: "ISSUED ITEM" },
        ]}
        active={activeTab}
        onChange={(id) => {
          setActiveTab(id);
          if (id === "APPROVED_REQUISITION") setReqPage(1);
          else setIssuePage(1);
        }}
        search={searchTerm}
        onSearch={setSearchTerm}
        actions={
          <>
            {perms.import && (<button type="button" onClick={() => setBulkOpen(true)} className={tabBarButton} title="Bulk upload from Excel">
              <Upload /> Bulk Upload
            </button>)}
            {perms.create ? (<button type="button" onClick={() => setIsDirectIssueOpen(true)} className={tabBarButton}>
            <Plus /> Direct Store Issue
          </button>) : null}
          </>
        }
      />
      {/* 3. TAB 1: APPROVED REQUISITION LIST                 */}
      {/* ─────────────────────────────────────────────────── */}
      {activeTab === "APPROVED_REQUISITION" && (
        <div className="space-y-2 flex-1 min-h-0 flex flex-col print:block">
          {/* Filters */}
          <div className="flex flex-wrap items-end gap-3 text-xs py-1.5 shrink-0">
            <div>
              <label className="block text-[11px] text-ink-muted mb-0.5 font-medium">From Date</label>
              <NativeDateInput
                type="date"
                placeholder="mm/dd/yyyy"
                value={reqFromDate}
                onChange={(e) => setReqFromDate(e.target.value)}
                className="border border-line-strong rounded px-2.5 py-1.5 bg-surface text-xs focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-[11px] text-ink-muted mb-0.5 font-medium">To Date</label>
              <NativeDateInput
                type="date"
                placeholder="mm/dd/yyyy"
                value={reqToDate}
                onChange={(e) => setReqToDate(e.target.value)}
                className="border border-line-strong rounded px-2.5 py-1.5 bg-surface text-xs focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <button
                type="button"
                className="px-6 py-1.5 bg-[#2563eb] hover:bg-blue-700 text-white font-bold text-xs rounded shadow-xs transition"
              >
                View
              </button>
            </div>
          </div>

          {/* Table */}
          <div className="border border-line-strong bg-surface rounded shadow-2xs flex-1 min-h-0 overflow-auto print:overflow-visible [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10">
            <table className="erp-table w-full text-left text-xs border-collapse">
              <thead className="bg-blue-100/70 dark:bg-blue-500/15 text-ink font-semibold text-xs select-none">
                <tr>
                  <th className="px-2.5 py-2 border-b border-line w-12 text-center">SL</th>
                  <th className="px-2.5 py-2 border-b border-line w-36">Requisition Code</th>
                  <th className="px-2.5 py-2 border-b border-line w-24">Date</th>
                  <th className="px-2.5 py-2 border-b border-line w-24">User Type</th>
                  <th className="px-2.5 py-2 border-b border-line w-24">User</th>
                  <th className="px-2.5 py-2 border-b border-line">Remarks</th>
                  <th className="px-2.5 py-2 border-b border-line w-24 text-center">Status</th>
                  <th className="px-2.5 py-2 border-b border-line w-28 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[11px] text-ink">
                {paginatedApproved.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-12 text-center text-ink-faint">
                      <div className="flex flex-col items-center gap-2">
                        <FileSpreadsheet className="w-8 h-8 stroke-[1.5] text-slate-300" />
                        <span className="text-sm font-medium">No approved requisitions pending issue.</span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  paginatedApproved.map((row) => (
                    <tr key={row.sl} className="hover:bg-canvas/80 transition-colors">
                      <td className="px-2.5 py-2 border-b border-line text-center font-mono text-ink-muted">
                        {row.sl}
                      </td>
                      <td className="px-2.5 py-2 border-b border-line font-mono font-medium text-ink whitespace-nowrap">
                        {row.reqCode}
                      </td>
                      <td className="px-2.5 py-2 border-b border-line whitespace-nowrap text-ink-muted">
                        {row.date}
                      </td>
                      <td className="px-2.5 py-2 border-b border-line text-ink-muted">
                        {row.userType}
                      </td>
                      <td className="px-2.5 py-2 border-b border-line text-ink-muted">
                        {row.user}
                      </td>
                      <td className="px-2.5 py-2 border-b border-line text-ink">
                        {row.remarks}
                      </td>
                      <td className="px-2.5 py-2 border-b border-line text-center">
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold text-[11px]">
                          {row.status}
                        </span>
                      </td>
                      <td className="px-2.5 py-2 border-b border-line text-center">
                        <div className="row-actions flex items-center justify-center gap-1.5">
                          <button title={!perms.create ? needsPermission("create") : undefined} disabled={!perms.create}
                            type="button"
                            onClick={() => setActiveRequisitionForIssue(row)}
                            className="h-6 px-2.5 bg-[#2563eb] hover:bg-blue-700 text-white text-[11px] font-semibold rounded flex items-center gap-1 shadow-2xs transition disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Issue</span>
                          </button>
                          <button
                            type="button"
                            className="p-1 hover:text-blue-600 dark:hover:text-blue-400 text-ink-muted"
                            title="View"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex flex-col sm:flex-row items-center justify-end gap-6 text-xs text-ink-muted pt-1 shrink-0">
            <div className="flex items-center gap-2">
              <span>Rows per page:</span>
              <select
                value={reqRowsPerPage}
                onChange={(e) => {
                  setReqRowsPerPage(Number(e.target.value));
                  setReqPage(1);
                }}
                className="border border-line-strong rounded px-1.5 py-0.5 bg-surface text-xs"
              >
                <option value={20}>20</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>
            <div className="flex items-center gap-4">
              <span>
                {filteredApproved.length === 0
                  ? "0-0 of 0"
                  : `${(reqPage - 1) * reqRowsPerPage + 1}-${Math.min(reqPage * reqRowsPerPage, filteredApproved.length)} of ${filteredApproved.length}`}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={reqPage <= 1}
                  onClick={() => setReqPage((p) => Math.max(1, p - 1))}
                  className="p-1 border border-line rounded text-ink-faint hover:text-ink-muted disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={reqPage >= totalReqPages}
                  onClick={() => setReqPage((p) => Math.min(totalReqPages, p + 1))}
                  className="p-1 border border-line rounded text-ink-faint hover:text-ink-muted disabled:opacity-40"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────── */}
      {/* 4. TAB 2: ISSUED ITEM                               */}
      {/* ─────────────────────────────────────────────────── */}
      {activeTab === "ISSUED_ITEM" && (
        <div className="space-y-2 flex-1 min-h-0 flex flex-col print:block">
          {/* Filters */}
          <div className="flex flex-wrap items-end gap-3 text-xs py-1.5 shrink-0">
            <div>
              <label className="block text-[11px] text-ink-muted mb-0.5 font-medium">From Date</label>
              <NativeDateInput
                type="date"
                placeholder="mm/dd/yyyy"
                value={issueFromDate}
                onChange={(e) => setIssueFromDate(e.target.value)}
                className="border border-line-strong rounded px-2.5 py-1.5 bg-surface text-xs focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-[11px] text-ink-muted mb-0.5 font-medium">To Date</label>
              <NativeDateInput
                type="date"
                placeholder="mm/dd/yyyy"
                value={issueToDate}
                onChange={(e) => setIssueToDate(e.target.value)}
                className="border border-line-strong rounded px-2.5 py-1.5 bg-surface text-xs focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div className="min-w-[160px]">
              <label className="block text-[11px] text-ink-muted mb-0.5 font-medium">User Type</label>
              <select
                value={issueUserType}
                onChange={(e) => setIssueUserType(e.target.value)}
                className="w-full border border-line-strong rounded px-2.5 py-1.5 bg-surface text-xs focus:ring-1 focus:ring-blue-500"
              >
                {USER_TYPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <button
                type="button"
                className="px-6 py-1.5 bg-[#2563eb] hover:bg-blue-700 text-white font-bold text-xs rounded shadow-xs transition"
              >
                View
              </button>
            </div>
          </div>

          {/* Table */}
          <div className="border border-line-strong bg-surface rounded shadow-2xs flex-1 min-h-0 overflow-auto print:overflow-visible [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10">
            <table className="erp-table w-full text-left text-xs border-collapse">
              <thead className="bg-blue-100/70 dark:bg-blue-500/15 text-ink font-semibold text-xs select-none">
                <tr>
                  <th className="px-2.5 py-2 border-b border-line w-36">Issue Code</th>
                  <th className="px-2.5 py-2 border-b border-line w-24">Issue Date</th>
                  <th className="px-2.5 py-2 border-b border-line w-36">Requisition Code</th>
                  <th className="px-2.5 py-2 border-b border-line w-36">Production Entry Code</th>
                  <th className="px-2.5 py-2 border-b border-line w-24">User Type</th>
                  <th className="px-2.5 py-2 border-b border-line w-24">User</th>
                  <th className="px-2.5 py-2 border-b border-line">Remarks</th>
                  <th className="px-2.5 py-2 border-b border-line w-20 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[11px] text-ink">
                {paginatedIssued.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-12 text-center text-ink-faint">
                      <div className="flex flex-col items-center gap-2">
                        <FileSpreadsheet className="w-8 h-8 stroke-[1.5] text-slate-300" />
                        <span className="text-sm font-medium">No issued records found.</span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  paginatedIssued.map((row) => (
                    <tr key={row.issueCode} className="hover:bg-canvas/80 transition-colors">
                      <td className="px-2.5 py-2 border-b border-line font-mono font-medium text-ink whitespace-nowrap">
                        {row.issueCode}
                      </td>
                      <td className="px-2.5 py-2 border-b border-line whitespace-nowrap text-ink-muted">
                        {row.issueDate}
                      </td>
                      <td className="px-2.5 py-2 border-b border-line font-mono text-ink whitespace-nowrap">
                        {row.requisitionCode}
                      </td>
                      <td className="px-2.5 py-2 border-b border-line font-mono text-ink whitespace-nowrap">
                        {row.productionEntryCode}
                      </td>
                      <td className="px-2.5 py-2 border-b border-line text-ink-muted">
                        {row.userType}
                      </td>
                      <td className="px-2.5 py-2 border-b border-line text-ink-muted">
                        {row.user}
                      </td>
                      <td className="px-2.5 py-2 border-b border-line text-ink-muted">
                        {row.remarks}
                      </td>
                      <td className="px-2.5 py-2 border-b border-line text-center">
                        <div className="row-actions flex items-center justify-center gap-1.5 text-ink-muted">
                          {row.attachment && (
                            <a
                              href={`/api/inventory/store-issue/attachments/${row.attachment.id}`}
                              className="inline-flex size-6 items-center justify-center rounded hover:text-blue-600 dark:hover:text-blue-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20"
                              title={row.attachment.name}
                              aria-label={`Download ${row.attachment.name}`}
                            >
                              <Paperclip className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            className="p-1 hover:text-blue-600 dark:hover:text-blue-400"
                            title="Print"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            className="p-1 hover:text-blue-600 dark:hover:text-blue-400"
                            title="View"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex flex-col sm:flex-row items-center justify-end gap-6 text-xs text-ink-muted pt-1 shrink-0">
            <div className="flex items-center gap-2">
              <span>Rows per page:</span>
              <select
                value={issueRowsPerPage}
                onChange={(e) => {
                  setIssueRowsPerPage(Number(e.target.value));
                  setIssuePage(1);
                }}
                className="border border-line-strong rounded px-1.5 py-0.5 bg-surface text-xs"
              >
                <option value={20}>20</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>
            <div className="flex items-center gap-4">
              <span>
                {filteredIssued.length === 0
                  ? "0-0 of 0"
                  : `${(issuePage - 1) * issueRowsPerPage + 1}-${Math.min(issuePage * issueRowsPerPage, filteredIssued.length)} of ${filteredIssued.length}`}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={issuePage <= 1}
                  onClick={() => setIssuePage((p) => Math.max(1, p - 1))}
                  className="p-1 border border-line rounded text-ink-faint hover:text-ink-muted disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={issuePage >= totalIssuePages}
                  onClick={() => setIssuePage((p) => Math.min(totalIssuePages, p + 1))}
                  className="p-1 border border-line rounded text-ink-faint hover:text-ink-muted disabled:opacity-40"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <BulkUploadDialog
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        onImported={reload}
        noun="store issues"
        templateUrl={inventoryApi.importTemplateUrl("store-issue")}
        maxRows={2000}
        matchHint="Warehouse names must match existing warehouses; Item Code must match an active item. Rows with the same Ref are saved as one issue; use Request Number to fulfil an approved requisition."
        upload={(file) => inventoryApi.importFile("store-issue", file)}
      />
      {/* ─────────────────────────────────────────────────── */}
      {/* 5. MODAL: DIRECT STORE ISSUE                        */}
      {/* ─────────────────────────────────────────────────── */}
      <InventoryDocumentDialog
        open={isDirectIssueOpen}
        onClose={() => setIsDirectIssueOpen(false)}
        onSaved={reload}
        config={ISSUE_FORM}
      />

      {/* ─────────────────────────────────────────────────── */}
      {/* 6. MODAL: ISSUE CREATE (FROM APPROVED REQUISITION)  */}
      {/* ─────────────────────────────────────────────────── */}
      <IssueFromRequisitionModal
        requisition={
          activeRequisitionForIssue
            ? (approvedDocs.data ?? []).find((d) => d.id === activeRequisitionForIssue.id) ?? null
            : null
        }
        onClose={() => setActiveRequisitionForIssue(null)}
        onSaved={() => {
          setActiveRequisitionForIssue(null);
          reload();
        }}
      />
    </div>
  );
}

const fmtQty = (n: number) => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function IssueFromRequisitionModal({
  requisition,
  onClose,
  onSaved,
}: {
  requisition: InventoryDocument | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [issueDate, setIssueDate] = useState(today());
  const [issueType, setIssueType] = useState("Production");
  const [receiveBy, setReceiveBy] = useState("");
  const [attachmentName, setAttachmentName] = useState("");
  const [issueAll, setIssueAll] = useState(false);
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const masters = useResource("inventory-masters", () => inventoryApi.masters());
  const stockRes = useResource(
    `issue-stock-${requisition?.warehouse?.id ?? "all"}`,
    () => (requisition ? inventoryApi.stock(requisition.warehouse?.id) : Promise.resolve([])),
  );

  // Reset per-requisition local inputs when requisition changes
  const [prevReqId, setPrevReqId] = useState<string | null>(null);
  if ((requisition?.id ?? null) !== prevReqId) {
    setPrevReqId(requisition?.id ?? null);
    setIssueDate(today());
    setIssueType("Production");
    setReceiveBy("");
    setAttachmentName("");
    setIssueAll(false);
    setQtys({});
  }

  const stockByItem = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of stockRes.data ?? []) {
      map.set(s.itemId, (map.get(s.itemId) ?? 0) + Number(s.qty || 0));
    }
    return map;
  }, [stockRes.data]);

  const itemById = useMemo(() => {
    const map = new Map<string, (NonNullable<typeof masters.data>["items"])[number]>();
    for (const it of masters.data?.items ?? []) map.set(it.id, it);
    return map;
  }, [masters.data]);

  const lines = requisition?.lines ?? [];
  const totalReqQty = lines.reduce((sum, l) => sum + Number(l.qty || 0), 0);

  const handleToggleIssueAll = (checked: boolean) => {
    setIssueAll(checked);
    if (!checked) {
      setQtys({});
      return;
    }
    const next: Record<string, string> = {};
    for (const l of lines) {
      const rem = Math.max(0, Number(l.qty || 0) - Number(l.processedQty || 0));
      if (rem > 0) next[l.id] = String(rem);
    }
    setQtys(next);
  };

  const handleSave = async () => {
    if (!requisition) return;
    const issueLines = lines
      .map((l) => ({
        itemId: l.itemId,
        qty: Number(qtys[l.id] || 0),
        rem: Math.max(0, Number(l.qty || 0) - Number(l.processedQty || 0)),
        name: l.itemName,
      }))
      .filter((x) => x.qty > 0);

    if (issueLines.length === 0) {
      toast.error("Enter Issue Quantity for at least one item.", { title: "Issue Quantity Required" });
      return;
    }
    const over = issueLines.find((x) => x.qty > x.rem + 1e-6);
    if (over) {
      toast.error(`${over.name}: cannot exceed remaining quantity (${fmtQty(over.rem)}).`, { title: "Quantity Exceeded" });
      return;
    }

    setSaving(true);
    try {
      const meta: Record<string, string> = { issueType };
      if (receiveBy) meta.receiveBy = receiveBy;
      if (attachmentName) meta.attachmentName = attachmentName;

      await inventoryApi.create("store-issue", {
        docDate: issueDate,
        warehouseId: requisition.warehouse?.id,
        requestId: requisition.id,
        subtype: requisition.subtype ?? undefined,
        partyName: requisition.partyName ?? undefined,
        remarks: requisition.remarks ?? undefined,
        meta,
        lines: issueLines.map((x) => ({ itemId: x.itemId, qty: x.qty })),
      });
      toast.success(`Issued against ${requisition.number}.`, { title: "Store Issue Saved" });
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save store issue.", { title: "Failed to Issue" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalDialog isOpen={Boolean(requisition)} onClose={() => !saving && onClose()} title="Issue Create" maxWidth="6xl">
      {requisition && (
        <div className="space-y-3 text-xs">
          {/* Requisition Header Info */}
          <div className="rounded border border-line bg-surface p-3 space-y-1.5">
            <div className="font-semibold text-ink">
              Requisition No: <span className="font-mono">{requisition.number}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-8 gap-y-1 text-ink-muted">
              <span>
                Office: <strong className="font-medium text-ink">{requisition.warehouse?.officeName || "N/A"}</strong>
              </span>
              <span>
                Type: <strong className="font-medium text-ink">{requisition.subtype || "N/A"}</strong>
              </span>
              <span>
                Project: <strong className="font-medium text-ink">{requisition.subtype === "Project" ? requisition.partyName || "" : ""}</strong>
              </span>
              <span>
                Remarks: <strong className="font-medium text-ink">{requisition.remarks || "-"}</strong>
              </span>
            </div>
          </div>

          {/* Issue Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 rounded border border-line bg-surface p-3 items-end">
            <div>
              <label className="block text-[11px] font-medium text-ink-muted mb-1">Issue Date</label>
              <NativeDateInput
                type="date"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted mb-1">Issue Type</label>
              <select
                value={issueType}
                onChange={(e) => setIssueType(e.target.value)}
                className="w-full h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink focus:border-blue-500 focus:outline-none"
              >
                <option value="Production">Production</option>
                <option value="Maintenance">Maintenance</option>
                <option value="Others">Others</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted mb-1">Receive By</label>
              <select
                value={receiveBy}
                onChange={(e) => setReceiveBy(e.target.value)}
                className="w-full h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink focus:border-blue-500 focus:outline-none"
              >
                <option value="">Select/Search Receive By...</option>
                {(masters.data?.employees ?? []).map((emp) => (
                  <option key={emp.id} value={emp.name}>
                    {emp.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted mb-1">Attachment</label>
              <label className="inline-flex h-8 items-center gap-1.5 cursor-pointer text-ink-muted hover:text-ink">
                <Paperclip className="w-4 h-4" />
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => setAttachmentName(e.target.files?.[0]?.name ?? "")}
                />
                {attachmentName && <span className="text-[11px] truncate max-w-[130px]">{attachmentName}</span>}
              </label>
            </div>
          </div>

          {/* Issue All Toggle */}
          <div className="flex justify-end px-1">
            <label className="inline-flex items-center gap-2 cursor-pointer text-sm font-medium text-ink">
              <input
                type="checkbox"
                checked={issueAll}
                onChange={(e) => handleToggleIssueAll(e.target.checked)}
                className="size-4 cursor-pointer accent-primary"
              />
              <span>Issue All?</span>
            </label>
          </div>

          {/* Materials Table */}
          <div className="border border-grid-line rounded overflow-x-auto">
            <table className="erp-table erp-table-compact w-full text-left border-collapse">
              <thead>
                <tr>
                  <th className="w-10 text-center">SL</th>
                  <th className="whitespace-nowrap">Code</th>
                  <th className="min-w-[200px]">Item Name (Materials)</th>
                  <th className="w-16">UoM</th>
                  <th className="text-right whitespace-nowrap">Request QTY</th>
                  <th className="text-right whitespace-nowrap">Stock</th>
                  <th className="text-right whitespace-nowrap">Remaining QTY</th>
                  <th className="w-40 text-right whitespace-nowrap">Issue QTY</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, idx) => {
                  const stock = stockByItem.get(l.itemId) ?? 0;
                  const remaining = Math.max(0, Number(l.qty || 0) - Number(l.processedQty || 0));
                  const itemMeta = itemById.get(l.itemId) as ({ tracking?: string } | undefined);
                  const isBatch = itemMeta?.tracking === "BATCH";
                  return (
                    <tr key={l.id} className="hover:bg-grid-hover">
                      <td className="text-center font-mono text-ink-faint">{idx + 1}</td>
                      <td className="font-mono text-ink-muted whitespace-nowrap">{l.itemCode}</td>
                      <td className="font-medium text-ink">
                        <span className="inline-flex items-center gap-1">
                          {isBatch && (
                            <span
                              title="Batch Item"
                              className="inline-flex items-center justify-center rounded bg-amber-100 dark:bg-amber-500/20 px-0.5 text-amber-600 dark:text-amber-400"
                            >
                              <CreditCard className="h-3 w-3 shrink-0" />
                            </span>
                          )}
                          <span>{l.itemName}</span>
                        </span>
                      </td>
                      <td className="text-ink-muted">{l.uom}</td>
                      <td className="text-right font-mono">{fmtQty(l.qty)}</td>
                      <td className="text-right font-mono">{fmtQty(stock)}</td>
                      <td className="text-right font-mono">{fmtQty(remaining)}</td>
                      <td className="text-right">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          max={remaining}
                          value={qtys[l.id] ?? ""}
                          onChange={(e) => setQtys((prev) => ({ ...prev, [l.id]: e.target.value }))}
                          placeholder="Issue Quantity"
                          className="h-7 w-full rounded border border-line-strong bg-surface px-2 text-right font-mono text-[11px] text-ink placeholder:text-left placeholder:text-ink-faint focus:border-blue-500 focus:outline-none"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-canvas font-semibold">
                  <td colSpan={4} className="text-right text-ink">
                    Total:
                  </td>
                  <td className="text-right font-mono text-ink">{fmtQty(totalReqQty)}</td>
                  <td colSpan={3} />
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Footer Actions */}
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="h-8 px-4 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded font-bold uppercase text-xs disabled:opacity-50"
            >
              CLOSE
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="h-8 px-4 text-primary hover:bg-blue-50 dark:hover:bg-blue-950/30 rounded font-bold uppercase text-xs disabled:opacity-50"
            >
              {saving ? "SAVING..." : "SAVE"}
            </button>
          </div>
        </div>
      )}
    </ModalDialog>
  );
}
