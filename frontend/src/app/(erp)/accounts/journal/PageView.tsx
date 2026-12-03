"use client";

import { toast } from "@/components/purchase/Toast";
import { LETTERHEAD_PRINT_CSS, letterheadHtml, printWhenReady } from "@/components/ui/print-letterhead";
import { usePending } from "@/hooks/use-pending";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsUpDown,
  Columns3,
  Download,
  Eye,
  Minus,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { ModalDialog } from "@/components/purchase/ModalDialog";
import { useAccountingStore } from "@/features/accounts/store/accounting-store";
import { BulkUploadDialog } from "@/features/configuration/entity-master-data/components/BulkUploadDialog";
import { uploadAccountImport } from "@/features/accounts/lib/bulk-import-client";
import { MANUAL_TRANS_TYPES, transTypeBase, transTypeFilterOptions, transTypeLabel } from "@/features/accounts/transaction-types";
import type { AccountItem, JournalLineItem, JournalType, JournalVoucher, VoucherStatus } from "@/features/accounts/types";
import { localDate, localDaysFromToday, localToday } from "@/features/purchase/lib/client";
import { useSession } from "@/lib/auth/session";
import { Spinner } from "@/components/ui/spinner";
import { useFeaturePermissions, needsPermission } from "@/lib/permissions/useFeaturePermissions";
import { useMultilayerFeature } from "@/features/approvals/hooks/use-active-approval-features";
import { MultilayerApprovalLink } from "@/features/approvals/components/MultilayerApprovalLink";
import { DateInput, NativeDateInput } from "@/components/ui/date-input";

const blankLine = (): JournalLineItem => ({
  id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  accountId: "",
  accountCode: "",
  accountName: "",
  debit: 0,
  credit: 0,
  narration: "",
});

/** "2026-11-14", or the date part of "2026-11-14 - 1:12 PM". */
const dayOf = (value: string | undefined) => (value ?? "").slice(0, 10);

/** "2026-12-01" -> "01-12-2026" (table Create Date format). */
const fmtDmyDash = (iso: string | undefined) => {
  const d = dayOf(iso);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return d || "—";
  const [y, m, day] = d.split("-");
  return `${day}-${m}-${y}`;
};

/** "2026-12-01" -> "01/12/2026" (Filter By chip format). */
const fmtDmySlash = (iso: string | undefined) => {
  const d = dayOf(iso);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return d || "";
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
};

/** "2026-12-01 - 4:50 PM" matching iBOS Transaction Date column. */
const fmtTransDateTime = (v: JournalVoucher) => {
  const day = dayOf(v.transactionDate);
  if (v.transactionDate.includes(" - ")) return v.transactionDate;
  if (v.createdAtIso && v.createdAtIso.includes("T")) {
    const dt = new Date(v.createdAtIso);
    if (!Number.isNaN(dt.getTime())) {
      const time = dt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
      return `${day} - ${time}`;
    }
  }
  return day || "—";
};

const fmtMoney = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Fiscal year July–June, as "2026-2027". */
function fiscalYearOf(day: string) {
  const d = new Date(`${day}T00:00:00`);
  const start = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
  return `${start}-${start + 1}`;
}

const escHtml = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function printSingleVoucher(v: JournalVoucher) {
  const win = window.open("", "_blank", "width=960,height=720");
  if (!win) return;
  const rowsHtml = v.lines
    .map(
      (l, idx) => `<tr>
        <td style="text-align:center">${idx + 1}</td>
        <td>${escHtml(l.accountCode || "")}</td>
        <td>${escHtml(l.accountName)}${l.partnerName ? ` : ${escHtml(l.partnerName)}` : ""}</td>
        <td>${escHtml(l.narration || "N/A")}</td>
        <td style="text-align:right">${l.debit > 0 ? escHtml(fmtMoney(l.debit)) : ""}</td>
        <td style="text-align:right">${l.credit > 0 ? escHtml(fmtMoney(l.credit)) : ""}</td>
      </tr>`,
    )
    .join("");
  win.document.write(`<!doctype html><html><head><title>Voucher ${escHtml(v.voucherNumber)}</title>
    <style>
      ${LETTERHEAD_PRINT_CSS}
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 12px; }
      .meta { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px 16px; margin-bottom: 16px; font-size: 12px; }
      .meta strong { color: #0f172a; }
      table { width: 100%; border-collapse: collapse; }
      th, td { border: 1px solid #dbe4f0; padding: 7px 10px; }
      th { background: #edf3fb; font-weight: 600; color: #334155; text-align: left; }
      tfoot td { background: #f8fafc; font-weight: 700; border-top: 2px solid #cbd5e1; }
      .sigs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 32px; margin-top: 56px; text-align: center; }
      .sig { border-top: 1px solid #94a3b8; padding-top: 6px; font-size: 11px; color: #475569; }
    </style>
  </head><body>
    ${letterheadHtml("Account Journal Details", v.voucherNumber, { officeName: v.officeName || undefined })}
    <div class="meta">
      <div><strong>Transaction No:</strong> ${escHtml(v.voucherNumber)}</div>
      <div><strong>Transaction Date:</strong> ${escHtml(fmtTransDateTime(v))}</div>
      <div><strong>Transaction Type:</strong> ${escHtml(transTypeLabel(v.transType, v.journalType))}</div>
      <div><strong>Office Name:</strong> ${escHtml(v.officeName || "N/A")}</div>
      <div><strong>Action By:</strong> ${escHtml(v.employeeName || v.preparedBy || v.createdBy || "N/A")}</div>
      <div><strong>Status:</strong> ${escHtml(v.status)}</div>
      <div style="grid-column:span 3"><strong>Remarks:</strong> ${escHtml(v.narration || "N/A")}</div>
    </div>
    <table>
      <thead>
        <tr>
          <th style="width:44px;text-align:center">Sl</th>
          <th style="width:140px">Chart Of Account No</th>
          <th>Chart Of Account Name</th>
          <th>Remarks</th>
          <th style="width:120px;text-align:right">Debit</th>
          <th style="width:120px;text-align:right">Credit</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot>
        <tr>
          <td colspan="4" style="text-align:right">Total:</td>
          <td style="text-align:right">${escHtml(fmtMoney(v.totalDebit))}</td>
          <td style="text-align:right">${escHtml(fmtMoney(v.totalCredit))}</td>
        </tr>
      </tfoot>
    </table>
    <div class="sigs">
      <div class="sig"><strong>${escHtml(v.preparedBy || v.createdBy || "Prepared By")}</strong><br/>Prepared By</div>
      <div class="sig"><strong>Accounts Officer</strong><br/>Verified By</div>
      <div class="sig"><strong>${escHtml(v.approvedBy || "Finance Controller")}</strong><br/>Approved By</div>
    </div>
  </body></html>`);
  win.document.close();
  printWhenReady(win);
}

const filterFieldCls =
  "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";
const filterLabelCls = "mb-1 block text-[12px] font-semibold text-ink-muted leading-none";

const CONTRA_INSTRUMENTS = ["Cheque", "Advise", "BFTN", "RTGS", "NPSB"] as const;
const BANK_PAYMENT_TYPES = [
  "Cheque",
  "Advise",
  "BEFTN",
  "RTGS",
  "NPSB",
  "EFTN",
  "Bank Deposit",
  "Pay Order",
  "Fund Transfer",
] as const;

type SortKey = "createDate" | "transactionDate" | "voucherNumber" | "officeName" | "transType" | "narration" | "preparedBy" | "amount" | "status";

export default function AccountingJournalPage() {
  const perms = useFeaturePermissions("/accounts/journal");
  const isMultilayerJournal = useMultilayerFeature("Journal Voucher");
  const { pending, run } = usePending();
  const vouchers = useAccountingStore((s) => s.vouchers);
  const accounts = useAccountingStore((s) => s.accounts);
  const dbOffices = useAccountingStore((s) => s.offices);
  const createVoucher = useAccountingStore((s) => s.createVoucher);
  const postVoucher = useAccountingStore((s) => s.postVoucher);
  const reverseVoucher = useAccountingStore((s) => s.reverseVoucher);
  const changeVoucherDate = useAccountingStore((s) => s.changeVoucherDate);
  const { user } = useSession();
  const employees = useAccountingStore((s) => s.employees);
  const costCenters = useAccountingStore((s) => s.costCenters);

  // Header choices iBOS asks for: the employee the voucher is for, a project, one attachment.
  const [voucherEmployeeId, setVoucherEmployeeId] = useState("");
  const [voucherProjectId, setVoucherProjectId] = useState("");
  const [attachment, setAttachment] = useState<{ id: string; name: string } | null>(null);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const uploadAttachment = async (file: File | undefined) => {
    if (!file) return;
    setAttachmentBusy(true);
    setFormError("");
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/accounts/journal/attachments", { method: "POST", body });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error?.message ?? "The file could not be attached.");
      setAttachment({ id: json.data.id, name: json.data.originalName });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "The file could not be attached.");
    } finally {
      setAttachmentBusy(false);
    }
  };

  // Customers and suppliers for the line column, loaded the first time that type is picked.
  const [partyLists, setPartyLists] = useState<{
    CUSTOMER?: Array<{ id: string; code: string; name: string }>;
    SUPPLIER?: Array<{ id: string; code: string; name: string }>;
  }>({});
  const ensureParties = (type: "CUSTOMER" | "SUPPLIER" | "EMPLOYEE") => {
    if (type === "EMPLOYEE" || partyLists[type]) return;
    void fetch(`/api/accounts/parties?type=${type}`)
      .then((r) => r.json())
      .then((json) => json?.success && setPartyLists((prev) => ({ ...prev, [type]: json.data })));
  };
  const partyOptions = (type: string | null | undefined) =>
    type === "EMPLOYEE"
      ? employees.map((e) => ({ id: e.id, label: `${e.employeeCode} - ${e.name}` }))
      : (partyLists[type as "CUSTOMER" | "SUPPLIER"] ?? []).map((p) => ({ id: p.id, label: `${p.code} - ${p.name}` }));

  // Tabs: "ACCOUNTING_JOURNAL" | "PENDING_VOUCHER" | "VOUCHER_REPOSITORY"
  const [activeTab, setActiveTab] = useState<"ACCOUNTING_JOURNAL" | "PENDING_VOUCHER" | "VOUCHER_REPOSITORY">("ACCOUNTING_JOURNAL");

  // Common Filters
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedOffice, setSelectedOffice] = useState<string>("ALL");
  const [selectedTransType, setSelectedTransType] = useState<string>("ALL");
  const [fromDate, setFromDate] = useState(() => localDaysFromToday(-7));
  const [toDate, setToDate] = useState(() => localToday());
  const [repoStatus, setRepoStatus] = useState<string>("ALL");
  const [prepareBy, setPrepareBy] = useState<string>("ALL");

  // Sorting, column visibility & pagination
  const [sortCol, setSortCol] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [hiddenCols, setHiddenCols] = useState<string[]>([]);
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [rowsPerPage, setRowsPerPage] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Modals / Views
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState("");
  const [viewingVoucherId, setViewingVoucherId] = useState<string | null>(null);
  const [dateChangeOpen, setDateChangeOpen] = useState(false);
  const [nextDateInput, setNextDateInput] = useState("");
  const [approveConfirmTarget, setApproveConfirmTarget] = useState<JournalVoucher | null>(null);
  const [reverseTarget, setReverseTarget] = useState<JournalVoucher | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [isJvBasicCollapsed, setIsJvBasicCollapsed] = useState(false);

  const viewingVoucher = useMemo(
    () => (viewingVoucherId ? vouchers.find((v) => v.id === viewingVoucherId) ?? null : null),
    [vouchers, viewingVoucherId],
  );

  // New Voucher Form
  const emptyHeader = () => ({
    transactionDate: localToday(),
    officeId: "",
    officeName: "",
    journalType: "GENERAL" as JournalType,
    transType: MANUAL_TRANS_TYPES[0] as string,
    narration: "",
    referenceNumber: "",
    status: "APPROVED" as VoucherStatus,
  });
  const [newVoucherHeader, setNewVoucherHeader] = useState(emptyHeader);
  const [controlAmount, setControlAmount] = useState("");
  const [cashBankAccountId, setCashBankAccountId] = useState("");
  const [cashBankRemarks, setCashBankRemarks] = useState("");
  const [adjustmentGlId, setAdjustmentGlId] = useState("");
  const [paymentType, setPaymentType] = useState<string>("Cheque");
  const [instrumentNo, setInstrumentNo] = useState("");
  const [instrumentDate, setInstrumentDate] = useState(() => localToday());
  const [acPayeeOnly, setAcPayeeOnly] = useState(false);
  const [acPayeeName, setAcPayeeName] = useState("");
  const [contraInstrumentType, setContraInstrumentType] = useState<string>("Cheque");
  const [contraRemarks, setContraRemarks] = useState("");

  const isCashMode = newVoucherHeader.transType === "Cash Receive" || newVoucherHeader.transType === "Cash Payment";
  const isBankMode = newVoucherHeader.transType === "Bank Receive" || newVoucherHeader.transType === "Bank Payment";
  const isSingleSided = isCashMode || isBankMode;
  const isReceiveMode = newVoucherHeader.transType === "Cash Receive" || newVoucherHeader.transType === "Bank Receive";
  const isContraMode = newVoucherHeader.transType === "Contra Voucher";

  const voucherOffice = dbOffices.find((o) => o.id === newVoucherHeader.officeId) ?? dbOffices[0];
  const [lines, setLines] = useState<JournalLineItem[]>(() => [blankLine(), blankLine()]);

  const totalDebit = useMemo(() => lines.reduce((sum, l) => sum + (Number(l.debit) || 0), 0), [lines]);
  const totalCredit = useMemo(() => lines.reduce((sum, l) => sum + (Number(l.credit) || 0), 0), [lines]);
  const singleSidedTotal = totalDebit;
  const isBalanced = isSingleSided
    ? Boolean(cashBankAccountId) && singleSidedTotal > 0
    : Math.abs(totalDebit - totalCredit) < 0.01 && totalDebit > 0;

  const postableAccounts = useMemo(() => accounts.filter((a) => !a.isGroup && a.status !== "INACTIVE"), [accounts]);
  const cashGlAccounts = useMemo(() => {
    const matched = postableAccounts.filter(
      (a) => a.accountType === "ASSET" && /cash/i.test(`${a.name} ${a.accountSubtype}`),
    );
    return matched.length ? matched : postableAccounts;
  }, [postableAccounts]);
  const bankGlAccounts = useMemo(() => {
    const matched = postableAccounts.filter(
      (a) => a.accountType === "ASSET" && /bank/i.test(`${a.name} ${a.accountSubtype}`),
    );
    return matched.length ? matched : postableAccounts;
  }, [postableAccounts]);
  const selectedCashBankAccount = useMemo(
    () => postableAccounts.find((a) => a.id === cashBankAccountId) ?? null,
    [postableAccounts, cashBankAccountId],
  );
  const accountCategories = useMemo(() => {
    const types = [...new Set(postableAccounts.map((a) => a.accountSubtype || a.accountType).filter(Boolean))].sort();
    return types;
  }, [postableAccounts]);
  const filteredAccounts = useMemo(
    () =>
      categoryFilter
        ? postableAccounts.filter((a) => (a.accountSubtype || a.accountType) === categoryFilter)
        : postableAccounts,
    [postableAccounts, categoryFilter],
  );

  const officeOptions = useMemo(
    () => [{ id: "ALL", name: "Office" }, ...dbOffices.map((o) => ({ id: o.name, name: o.name }))],
    [dbOffices],
  );
  const transTypeOptions = useMemo(() => transTypeFilterOptions(vouchers), [vouchers]);
  const prepareByOptions = useMemo(
    () => ["ALL", ...[...new Set(vouchers.map((v) => v.preparedBy || v.createdBy).filter(Boolean))].sort()],
    [vouchers],
  );

  // Filtered dataset per tab
  const tabVouchers = useMemo(() => {
    return vouchers.filter((v) => {
      if (activeTab === "ACCOUNTING_JOURNAL") {
        if (v.status !== "APPROVED" && v.status !== "POSTED") return false;
      } else if (activeTab === "PENDING_VOUCHER") {
        if (v.status !== "PENDING" && v.status !== "IN_PROGRESS" && v.status !== "DRAFT") return false;
      } else if (activeTab === "VOUCHER_REPOSITORY") {
        if (repoStatus !== "ALL") {
          if (repoStatus === "APPROVED" && v.status !== "APPROVED" && v.status !== "POSTED") return false;
          if (repoStatus === "PENDING" && v.status !== "PENDING") return false;
          if (repoStatus === "IN_PROGRESS" && v.status !== "IN_PROGRESS") return false;
        }
        if (prepareBy !== "ALL" && (v.preparedBy || v.createdBy) !== prepareBy) return false;
      }

      if (selectedOffice !== "ALL" && v.officeName !== selectedOffice) return false;
      if (selectedTransType !== "ALL" && transTypeBase(v.transType, v.journalType) !== selectedTransType) return false;

      const day = dayOf(v.transactionDate);
      if (fromDate && day < fromDate) return false;
      if (toDate && day > toDate) return false;

      if (search.trim()) {
        const q = search.toLowerCase();
        const matches =
          v.voucherNumber.toLowerCase().includes(q) ||
          v.narration.toLowerCase().includes(q) ||
          v.officeName.toLowerCase().includes(q) ||
          (v.transType && v.transType.toLowerCase().includes(q)) ||
          (v.preparedBy && v.preparedBy.toLowerCase().includes(q)) ||
          (v.createDate && v.createDate.toLowerCase().includes(q)) ||
          v.lines.some((l) => l.accountName.toLowerCase().includes(q) || l.accountCode.includes(q));
        if (!matches) return false;
      }
      return true;
    });
  }, [vouchers, activeTab, selectedOffice, selectedTransType, repoStatus, prepareBy, search, fromDate, toDate]);

  const sortedVouchers = useMemo(() => {
    if (!sortCol) return tabVouchers;
    const list = [...tabVouchers];
    list.sort((a, b) => {
      let diff = 0;
      if (sortCol === "amount") {
        diff = (a.amount || a.totalDebit) - (b.amount || b.totalDebit);
      } else if (sortCol === "transType") {
        diff = transTypeLabel(a.transType, a.journalType).localeCompare(transTypeLabel(b.transType, b.journalType));
      } else if (sortCol === "preparedBy") {
        diff = (a.preparedBy || a.createdBy || "").localeCompare(b.preparedBy || b.createdBy || "");
      } else if (sortCol === "createDate") {
        diff = dayOf(a.createDate || a.transactionDate).localeCompare(dayOf(b.createDate || b.transactionDate));
      } else {
        diff = String(a[sortCol] ?? "").localeCompare(String(b[sortCol] ?? ""));
      }
      return sortDir === "asc" ? diff : -diff;
    });
    return list;
  }, [tabVouchers, sortCol, sortDir]);

  const totalRows = sortedVouchers.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / rowsPerPage));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedVouchers = useMemo(
    () => sortedVouchers.slice((safePage - 1) * rowsPerPage, safePage * rowsPerPage),
    [sortedVouchers, safePage, rowsPerPage],
  );

  const toggleSort = (key: SortKey) => {
    if (sortCol === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortCol(key);
      setSortDir("asc");
    }
  };

  const toggleCol = (key: string) => {
    setHiddenCols((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const isColVisible = (key: string) => !hiddenCols.includes(key);

  const openCreateView = () => {
    setFormError("");
    setFormSuccess("");
    setCategoryFilter("");
    if (!voucherEmployeeId && employees.length > 0) {
      const matched = user?.name
        ? employees.find((e) => e.name.toLowerCase() === user.name.toLowerCase())
        : undefined;
      if (matched) setVoucherEmployeeId(matched.id);
    }
    setIsCreateOpen(true);
  };

  const handleAddLineAfter = (afterId?: string) => {
    const fresh = blankLine();
    if (!afterId) {
      setLines((prev) => [...prev, fresh]);
      return;
    }
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.id === afterId);
      if (idx < 0) return [...prev, fresh];
      return [...prev.slice(0, idx + 1), fresh, ...prev.slice(idx + 1)];
    });
  };

  const handleRemoveLine = (id: string) => {
    const minLines = isSingleSided ? 1 : 2;
    if (lines.length <= minLines) return;
    setLines((prev) => prev.filter((l) => l.id !== id));
  };

  const handleLineChange = (id: string, updates: Partial<JournalLineItem>) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.id !== id) return l;
        const next = { ...l, ...updates };
        if (updates.accountId !== undefined) {
          const acc = accounts.find((a) => a.id === updates.accountId);
          next.accountCode = acc ? acc.code : "";
          next.accountName = acc ? acc.name : "";
        }
        if (updates.debit !== undefined && updates.debit > 0) next.credit = 0;
        if (updates.credit !== undefined && updates.credit > 0) next.debit = 0;
        return next;
      }),
    );
  };

  const resetCreateForm = (keepTransType?: string) => {
    const nextHeader = emptyHeader();
    if (keepTransType) nextHeader.transType = keepTransType;
    setNewVoucherHeader(nextHeader);
    const single =
      nextHeader.transType === "Cash Receive" ||
      nextHeader.transType === "Cash Payment" ||
      nextHeader.transType === "Bank Receive" ||
      nextHeader.transType === "Bank Payment";
    setLines(single ? [blankLine()] : [blankLine(), blankLine()]);
    setControlAmount("");
    setVoucherProjectId("");
    setAttachment(null);
    setCategoryFilter("");
    setCashBankAccountId("");
    setCashBankRemarks("");
    setAdjustmentGlId("");
    setPaymentType("Cheque");
    setInstrumentNo("");
    setInstrumentDate(localToday());
    setAcPayeeOnly(false);
    setAcPayeeName("");
    setContraInstrumentType("Cheque");
    setContraRemarks("");
  };

  const handleVoucherTypeChange = (nextType: string) => {
    const nextSingle =
      nextType === "Cash Receive" ||
      nextType === "Cash Payment" ||
      nextType === "Bank Receive" ||
      nextType === "Bank Payment";
    setNewVoucherHeader((prev) => ({ ...prev, transType: nextType }));
    setCashBankAccountId("");
    setLines((prev) => {
      if (nextSingle) return prev.length ? [prev[0]] : [blankLine()];
      return prev.length >= 2 ? prev : [...prev, blankLine()];
    });
  };

  const submitVoucher = async (keepOpen: boolean) => {
    setFormError("");
    setFormSuccess("");

    if (!voucherOffice) {
      setFormError("Select the office.");
      return;
    }
    const voucherEmployee = employees.find((e) => e.id === voucherEmployeeId);
    if (!voucherEmployee) {
      setFormError("Select the employee.");
      return;
    }

    const journalType: JournalType = isReceiveMode
      ? "RECEIPT"
      : isSingleSided
        ? "PAYMENT"
        : isContraMode
          ? "CONTRA"
          : newVoucherHeader.transType === "Adjustment Journal"
            ? "ADJUSTMENT"
            : "GENERAL";

    let finalLines: JournalLineItem[] = [];
    let finalAmount = 0;
    let finalNarration = newVoucherHeader.narration.trim();
    const refParts: string[] = [];

    if (isSingleSided) {
      if (!selectedCashBankAccount) {
        setFormError(isCashMode ? "Select the Cash Account." : "Select the Bank Account.");
        return;
      }
      const entered = lines.filter((l) => l.accountId || (Number(l.debit) || 0) > 0);
      if (!entered.length) {
        setFormError("Add at least one line item with an amount.");
        return;
      }
      const missingAcc = entered.findIndex((l) => !l.accountId);
      if (missingAcc >= 0) {
        setFormError(`Line ${missingAcc + 1}: select the Accounts Head.`);
        return;
      }
      const zeroAmt = entered.findIndex((l) => (Number(l.debit) || 0) <= 0);
      if (zeroAmt >= 0) {
        setFormError(`Line ${zeroAmt + 1}: enter an amount greater than 0.`);
        return;
      }
      const unpicked = entered.findIndex((l) => l.partnerType && !l.partnerId);
      if (unpicked >= 0) {
        setFormError(`Line ${unpicked + 1}: pick the ${(entered[unpicked].partnerType ?? "").toLowerCase()} from the list.`);
        return;
      }
      finalAmount = entered.reduce((sum, l) => sum + (Number(l.debit) || 0), 0);
      if (controlAmount.trim() !== "" && Math.abs(Number(controlAmount) - finalAmount) > 0.005) {
        setFormError(
          `The voucher total (৳${fmtMoney(finalAmount)}) does not match the control amount (৳${fmtMoney(Number(controlAmount))}).`,
        );
        return;
      }
      if (isBankMode) {
        if (paymentType) refParts.push(paymentType);
        if (instrumentNo.trim()) refParts.push(`#${instrumentNo.trim()}`);
        if (instrumentDate) refParts.push(`(${fmtDmySlash(instrumentDate)})`);
        if (acPayeeOnly) refParts.push("A/C Payee Only");
        if (acPayeeName.trim()) refParts.push(`Payee: ${acPayeeName.trim()}`);
      }
      if (adjustmentGlId) {
        const adj = postableAccounts.find((a) => a.id === adjustmentGlId);
        if (adj) refParts.push(`Adj GL: ${adj.code}`);
      }
      const counterLine: JournalLineItem = {
        id: `counter-${Date.now()}`,
        accountId: selectedCashBankAccount.id,
        accountCode: selectedCashBankAccount.code,
        accountName: selectedCashBankAccount.name,
        debit: isReceiveMode ? finalAmount : 0,
        credit: isReceiveMode ? 0 : finalAmount,
        narration: cashBankRemarks.trim() || finalNarration || newVoucherHeader.transType,
      };
      const partyLines: JournalLineItem[] = entered.map((l) => ({
        ...l,
        debit: isReceiveMode ? 0 : Number(l.debit) || 0,
        credit: isReceiveMode ? Number(l.debit) || 0 : 0,
      }));
      finalLines = isReceiveMode ? [counterLine, ...partyLines] : [...partyLines, counterLine];
      if (!finalNarration) {
        finalNarration =
          cashBankRemarks.trim() ||
          `${newVoucherHeader.transType} — ${selectedCashBankAccount.name}${refParts.length ? ` (${refParts.join(" ")})` : ""}`;
      }
    } else {
      if (!finalNarration) {
        setFormError("Narration is required.");
        return;
      }
      const activeLines = lines.filter((l) => l.accountId || l.debit > 0 || l.credit > 0);
      if (activeLines.length < 2) {
        setFormError("Add at least two double-entry lines (Debit and Credit).");
        return;
      }
      const missing = activeLines.findIndex((l) => !l.accountId);
      if (missing >= 0) {
        setFormError(`Line ${missing + 1}: select the Chart Of Account.`);
        return;
      }
      if (activeLines.some((l) => (Number(l.debit) || 0) > 0 && (Number(l.credit) || 0) > 0)) {
        setFormError("A line is either a debit or a credit, not both.");
        return;
      }
      if (!isBalanced) {
        setFormError(
          `Cannot save: Total Debit (৳${fmtMoney(totalDebit)}) must equal Total Credit (৳${fmtMoney(totalCredit)}).`,
        );
        return;
      }
      const unpicked = activeLines.findIndex((l) => l.partnerType && !l.partnerId);
      if (unpicked >= 0) {
        setFormError(`Line ${unpicked + 1}: pick the ${(activeLines[unpicked].partnerType ?? "").toLowerCase()} from the list.`);
        return;
      }
      if (controlAmount.trim() !== "" && Math.abs(Number(controlAmount) - totalDebit) > 0.005) {
        setFormError(
          `The voucher total (৳${fmtMoney(totalDebit)}) does not match the control amount (৳${fmtMoney(Number(controlAmount))}).`,
        );
        return;
      }
      if (isContraMode) {
        if (contraInstrumentType) refParts.push(contraInstrumentType);
        if (contraRemarks.trim()) refParts.push(contraRemarks.trim());
      }
      finalLines = activeLines;
      finalAmount = totalDebit;
    }

    const preparedBy = user?.name ?? "";
    const res = await run("voucher", () =>
      createVoucher({
        ...newVoucherHeader,
        journalType,
        narration: finalNarration,
        referenceNumber: refParts.length ? refParts.join(" · ") : newVoucherHeader.referenceNumber,
        officeId: voucherOffice.id,
        officeName: voucherOffice.name,
        fiscalYear: fiscalYearOf(newVoucherHeader.transactionDate),
        lines: finalLines,
        preparedBy,
        createdBy: preparedBy,
        amount: finalAmount,
        createDate: localDate(new Date()),
        employeeId: voucherEmployee.id,
        employeeName: voucherEmployee.name,
        projectId: voucherProjectId || null,
        projectName: costCenters.find((c) => c.id === voucherProjectId)?.name ?? null,
        attachmentId: attachment?.id ?? null,
      }),
    );

    if (!res.success) {
      setFormError(res.message);
      return;
    }

    toast.success(res.message);
    if (keepOpen) {
      setFormSuccess(res.message);
      resetCreateForm(newVoucherHeader.transType);
    } else {
      resetCreateForm();
      setIsCreateOpen(false);
    }
  };

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    void submitVoucher(false);
  };

  const confirmApproval = async () => {
    if (!approveConfirmTarget) return;
    const res = await run("approve", () => postVoucher(approveConfirmTarget.id));
    if (!res.success) {
      toast.error(res.message, { title: "Not posted" });
      return;
    }
    toast.success(res.message);
    setApproveConfirmTarget(null);
  };

  const confirmReverse = async () => {
    if (!reverseTarget) return;
    const res = await run("reverse", () => reverseVoucher(reverseTarget.id, reverseReason.trim() || "Manual reversal"));
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message);
    setReverseTarget(null);
    setReverseReason("");
    setViewingVoucherId(null);
  };

  const saveDateChange = async () => {
    if (!viewingVoucher || !nextDateInput) return;
    const res = await run("date-change", () => changeVoucherDate(viewingVoucher.id, nextDateInput));
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message);
    setDateChangeOpen(false);
  };

  const handleExportExcel = () => {
    let csv = "SL,Create Date,Transaction Date,Trans Number,Office Name,Trans. Type,Narration,Prepare By,Amount,Status\n";
    sortedVouchers.forEach((v, i) => {
      csv += `"${i + 1}","${fmtDmyDash(v.createDate || v.transactionDate)}","${fmtTransDateTime(v)}","${v.voucherNumber}","${v.officeName}","${transTypeLabel(v.transType, v.journalType)}","${(v.narration || "").replace(/"/g, '""')}","${v.preparedBy || v.createdBy}","${v.amount || v.totalDebit}","${v.status}"\n`;
    });
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `Accounting_Journal_${activeTab}_${localToday()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const getPageNumbers = (): (number | "...")[] => {
    if (totalPages <= 5) return Array.from({ length: totalPages }, (_, i) => i + 1);
    if (safePage <= 3) return [1, 2, 3, 4, "...", totalPages];
    if (safePage >= totalPages - 2) return [1, "...", totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
    return [1, "...", safePage - 1, safePage, safePage + 1, "...", totalPages];
  };

  const toggleableColumns = useMemo(() => {
    if (activeTab === "ACCOUNTING_JOURNAL") {
      return [
        { key: "createDate", label: "Create Date" },
        { key: "transactionDate", label: "Transaction Date" },
        { key: "voucherNumber", label: "Trans Number" },
        { key: "officeName", label: "Office Name" },
        { key: "transType", label: "Trans. Type" },
        { key: "narration", label: "Narration" },
        { key: "amount", label: "Amount" },
      ];
    }
    if (activeTab === "PENDING_VOUCHER") {
      return [
        { key: "createDate", label: "Date" },
        { key: "voucherNumber", label: "Trans Number" },
        { key: "officeName", label: "Office Name" },
        { key: "transType", label: "Trans. Type" },
        { key: "narration", label: "Narration" },
        { key: "amount", label: "Amount" },
        { key: "status", label: "Status" },
      ];
    }
    return [
      { key: "createDate", label: "Date" },
      { key: "voucherNumber", label: "Trans Number" },
      { key: "officeName", label: "Office Name" },
      { key: "transType", label: "Trans. Type" },
      { key: "narration", label: "Narration" },
      { key: "preparedBy", label: "Prepare By" },
      { key: "amount", label: "Amount" },
      { key: "status", label: "Status" },
    ];
  }, [activeTab]);

  // -------------------------------------------------------------
  // FULL-PAGE CREATE VIEW: Journal Voucher Create (Screenshot 3)
  // -------------------------------------------------------------
  if (isCreateOpen) {
    const inputCls =
      "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-blue-500";
    return (
      <div className="min-h-screen bg-[#eff4fa] dark:bg-canvas p-3 md:p-4 text-ink space-y-3">
        {/* Top Bar */}
        <div className="rounded-lg border border-line/80 bg-surface px-4 py-2.5 flex items-center justify-between shadow-2xs">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setIsCreateOpen(false)}
              className="inline-flex size-7 items-center justify-center rounded-md text-ink-muted hover:bg-control hover:text-ink transition"
              title="Back to Accounting Journal"
            >
              <ArrowLeft className="size-4" />
            </button>
            <h1 className="text-[15px] font-bold text-ink tracking-tight">
              {newVoucherHeader.transType} Create
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pending === "voucher"}
              onClick={() => void submitVoucher(true)}
              className="h-8 px-3.5 rounded-md border border-line-strong bg-surface hover:bg-control text-ink font-semibold text-xs transition disabled:opacity-50"
            >
              Save & New
            </button>
            <button
              type="submit"
              form="create-jv-form"
              disabled={pending === "voucher"}
              className="h-8 px-4 rounded-md bg-[#1967d2] hover:bg-blue-700 text-white font-semibold text-xs transition inline-flex items-center gap-1.5 shadow-2xs disabled:opacity-50"
            >
              {pending === "voucher" && <Spinner className="size-3.5" />}
              Save
            </button>
          </div>
        </div>

        {formError && (
          <div className="rounded-md border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}
        {formSuccess && (
          <div className="rounded-md border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="size-4 shrink-0" />
            <span>{formSuccess}</span>
          </div>
        )}

        <form id="create-jv-form" onSubmit={handleSubmitForm} className="space-y-3">
          {/* Card 1: Voucher Header (Screenshot 3 exact grid) */}
          <div className="relative rounded-lg border border-line/80 bg-surface p-4 shadow-2xs">
            <button
              type="button"
              onClick={() => setIsJvBasicCollapsed((c) => !c)}
              title={isJvBasicCollapsed ? "Expand header" : "Collapse header"}
              className="absolute right-3 top-3 inline-flex size-6 items-center justify-center rounded border border-line text-ink-muted hover:bg-control hover:text-ink"
            >
              {isJvBasicCollapsed ? <Plus className="size-3.5" /> : <Minus className="size-3.5" />}
            </button>

            {isJvBasicCollapsed ? (
              <div className="pr-10 text-xs text-ink-muted flex flex-wrap gap-x-4 gap-y-1">
                <span>
                  <strong className="text-ink">Date:</strong> {fmtDmySlash(newVoucherHeader.transactionDate)}
                </span>
                <span>
                  <strong className="text-ink">Office:</strong> {voucherOffice?.name || "—"}
                </span>
                <span>
                  <strong className="text-ink">Type:</strong> {newVoucherHeader.transType}
                </span>
                {newVoucherHeader.narration && (
                  <span>
                    <strong className="text-ink">Narration:</strong> {newVoucherHeader.narration}
                  </span>
                )}
              </div>
            ) : (
              <div className="space-y-3 pr-8">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
                  <div>
                    <label className={filterLabelCls}>
                      Employee <span className="text-rose-600">*</span>
                    </label>
                    <select
                      required
                      value={voucherEmployeeId}
                      onChange={(e) => setVoucherEmployeeId(e.target.value)}
                      className={inputCls}
                    >
                      <option value="">Select Employee</option>
                      {employees.map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={filterLabelCls}>
                      Date <span className="text-rose-600">*</span>
                    </label>
                    <DateInput
                      value={newVoucherHeader.transactionDate}
                      onChange={(v) => setNewVoucherHeader({ ...newVoucherHeader, transactionDate: v })}
                      className={inputCls}
                    />
                  </div>

                  <div>
                    <label className={filterLabelCls}>
                      Office <span className="text-rose-600">*</span>
                    </label>
                    <select
                      value={voucherOffice?.id ?? ""}
                      onChange={(e) => {
                        const office = dbOffices.find((o) => o.id === e.target.value);
                        setNewVoucherHeader({
                          ...newVoucherHeader,
                          officeId: office?.id ?? "",
                          officeName: office?.name ?? "",
                        });
                      }}
                      className={inputCls}
                    >
                      <option value="">Office</option>
                      {dbOffices.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={filterLabelCls}>Voucher Type</label>
                    <select
                      value={newVoucherHeader.transType}
                      onChange={(e) => handleVoucherTypeChange(e.target.value)}
                      className={inputCls}
                    >
                      {MANUAL_TRANS_TYPES.map((tt) => (
                        <option key={tt} value={tt}>
                          {tt}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={filterLabelCls}>Project</label>
                    <select
                      value={voucherProjectId}
                      onChange={(e) => setVoucherProjectId(e.target.value)}
                      className={inputCls}
                    >
                      <option value="">Project</option>
                      {costCenters
                        .filter((c) => c.status === "ACTIVE")
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.code} - {c.name}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <label className={filterLabelCls}>
                      Narration {!isSingleSided && <span className="text-rose-600">*</span>}
                    </label>
                    <input
                      type="text"
                      required={!isSingleSided}
                      placeholder="Narration"
                      value={newVoucherHeader.narration}
                      onChange={(e) => setNewVoucherHeader({ ...newVoucherHeader, narration: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
                  <div>
                    <label className={filterLabelCls}>Control Amount</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Control Amount"
                      value={controlAmount}
                      onChange={(e) => setControlAmount(e.target.value)}
                      className={inputCls}
                    />
                  </div>
                  {isContraMode && (
                    <>
                      <div>
                        <label className={filterLabelCls}>Instrument Type</label>
                        <select
                          value={contraInstrumentType}
                          onChange={(e) => setContraInstrumentType(e.target.value)}
                          className={inputCls}
                        >
                          {CONTRA_INSTRUMENTS.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className={filterLabelCls}>Contra Remarks</label>
                        <input
                          type="text"
                          placeholder="Contra Remarks"
                          value={contraRemarks}
                          onChange={(e) => setContraRemarks(e.target.value)}
                          className={inputCls}
                        />
                      </div>
                    </>
                  )}
                  <div className="sm:col-span-2">
                    <label className={filterLabelCls}>Attachment</label>
                    <div className="flex h-8 items-center gap-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="application/pdf,image/png,image/jpeg,image/webp"
                        className="hidden"
                        disabled={attachmentBusy}
                        onChange={(e) => {
                          void uploadAttachment(e.target.files?.[0]);
                          e.target.value = "";
                        }}
                      />
                      <button
                        type="button"
                        disabled={attachmentBusy}
                        onClick={() => fileInputRef.current?.click()}
                        title="Attach supporting document (PDF/Image)"
                        className="inline-flex size-8 items-center justify-center rounded-md border border-transparent text-ink-muted hover:border-line hover:bg-control hover:text-ink transition"
                      >
                        {attachmentBusy ? <Spinner className="size-3.5" /> : <Paperclip className="size-4" />}
                      </button>
                      {attachment && (
                        <span className="inline-flex items-center gap-1.5 rounded bg-control px-2 py-1 text-xs text-ink">
                          <span className="max-w-[200px] truncate">{attachment.name}</span>
                          <button
                            type="button"
                            onClick={() => setAttachment(null)}
                            className="text-rose-500 hover:text-rose-700 font-bold"
                            aria-label="Remove attachment"
                          >
                            ×
                          </button>
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Cash / Bank Sub-Header Card (for Cash Receive/Payment & Bank Receive/Payment) */}
          {isSingleSided && (
            <div className="rounded-lg border border-line/80 bg-surface p-4 shadow-2xs space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 items-start">
                <div className="sm:col-span-2">
                  <label className={filterLabelCls}>
                    {isCashMode ? "Cash Account" : "Bank Account"} <span className="text-rose-600">*</span>
                  </label>
                  <AccountHeadSearchSelect
                    accounts={isCashMode ? cashGlAccounts : bankGlAccounts}
                    allAccounts={postableAccounts}
                    value={cashBankAccountId}
                    onChange={setCashBankAccountId}
                    placeholder={isCashMode ? "Select Cash Account" : "Select Bank Account"}
                  />
                  {selectedCashBankAccount && (
                    <p className="mt-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 font-mono">
                      Current Balance: {fmtMoney(selectedCashBankAccount.currentBalance)}
                    </p>
                  )}
                </div>

                {isBankMode && (
                  <>
                    <div>
                      <label className={filterLabelCls}>Payment Type</label>
                      <select
                        value={paymentType}
                        onChange={(e) => setPaymentType(e.target.value)}
                        className={inputCls}
                      >
                        {BANK_PAYMENT_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={filterLabelCls}>Instrument / Cheque No</label>
                      <input
                        type="text"
                        placeholder="Instrument / Cheque No"
                        value={instrumentNo}
                        onChange={(e) => setInstrumentNo(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={filterLabelCls}>Instrument Date</label>
                      <DateInput value={instrumentDate} onChange={setInstrumentDate} className={inputCls} />
                    </div>
                  </>
                )}

                <div className={isCashMode ? "sm:col-span-2" : ""}>
                  <label className={filterLabelCls}>{isCashMode ? "Cash Remarks" : "Bank Remarks"}</label>
                  <input
                    type="text"
                    placeholder={isCashMode ? "Cash Remarks" : "Bank Remarks"}
                    value={cashBankRemarks}
                    onChange={(e) => setCashBankRemarks(e.target.value)}
                    className={inputCls}
                  />
                </div>

                <div className={isCashMode ? "sm:col-span-2" : "sm:col-span-2"}>
                  <label className={filterLabelCls}>Adjustment GL</label>
                  <AccountHeadSearchSelect
                    accounts={postableAccounts}
                    allAccounts={postableAccounts}
                    value={adjustmentGlId}
                    onChange={setAdjustmentGlId}
                    placeholder="Adjustment GL (Optional)"
                  />
                </div>

                {isBankMode && (
                  <>
                    <div className="flex items-center gap-2 pt-5">
                      <input
                        id="ac-payee-only"
                        type="checkbox"
                        checked={acPayeeOnly}
                        onChange={(e) => setAcPayeeOnly(e.target.checked)}
                        className="size-3.5 rounded border-line text-blue-600 focus:ring-blue-500"
                      />
                      <label htmlFor="ac-payee-only" className="text-xs font-medium text-ink cursor-pointer">
                        A/C Payee Only
                      </label>
                    </div>
                    <div className="sm:col-span-2">
                      <label className={filterLabelCls}>A/C Payee</label>
                      <input
                        type="text"
                        placeholder="A/C Payee Name"
                        value={acPayeeName}
                        onChange={(e) => setAcPayeeName(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Card 2: Line Items (Single-Amount for Cash/Bank, Debit/Credit for Journal/Contra) */}
          <div className="rounded-lg border border-line/80 bg-surface p-4 shadow-2xs space-y-3">
            {/* Top-right Category filter + Template Download + Bulk Upload */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-ink-muted">
                {isSingleSided && (
                  <span>
                    {isReceiveMode ? "Credits listed below automatically debit " : "Debits listed below automatically credit "}
                    <strong className="text-ink">
                      {selectedCashBankAccount ? `${selectedCashBankAccount.code} - ${selectedCashBankAccount.name}` : isCashMode ? "Cash Account" : "Bank Account"}
                    </strong>
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter Chart Of Account by Category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="h-8 w-44 rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500"
                >
                  <option value="">Category</option>
                  {accountCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
                {!isSingleSided && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        window.open("/api/accounts/journal/import", "_blank", "noopener");
                      }}
                      title="Download Excel Template"
                      className="inline-flex size-8 items-center justify-center rounded-md border border-line text-ink-muted hover:bg-control hover:text-ink transition"
                    >
                      <Download className="size-3.5" />
                    </button>
                    {perms.import && (
                      <button
                        type="button"
                        onClick={() => setBulkOpen(true)}
                        title="Bulk Upload Journal Vouchers"
                        className="inline-flex size-8 items-center justify-center rounded-md border border-line text-ink-muted hover:bg-control hover:text-ink transition"
                      >
                        <Upload className="size-3.5" />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="overflow-visible rounded-md border border-line/80">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-[12.5px] font-semibold text-slate-700 dark:text-blue-100">
                      <th className="px-3 py-2.5 w-24 text-center border-r border-line/60">
                        {isSingleSided ? "A/C Code" : "SL"}
                      </th>
                      <th className="px-3 py-2.5 w-20 text-center border-r border-line/60">Action</th>
                      <th className="px-3 py-2.5 min-w-[260px] border-r border-line/60">
                        {isSingleSided ? "Accounts Head" : "Chart Of Account"}
                      </th>
                      <th className="px-3 py-2.5 min-w-[220px] border-r border-line/60">
                        {isSingleSided ? "Partner Name" : "Customer/Supplier/Employee"}
                      </th>
                      {isSingleSided ? (
                        <th className="px-3 py-2.5 w-40 text-right border-r border-line/60">Amount</th>
                      ) : (
                        <>
                          <th className="px-3 py-2.5 w-36 text-right border-r border-line/60">Debit</th>
                          <th className="px-3 py-2.5 w-36 text-right border-r border-line/60">Credit</th>
                        </>
                      )}
                      <th className="px-3 py-2.5 min-w-[180px]">Remarks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {lines.map((l, idx) => (
                      <tr key={l.id} className="hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                        <td className="px-3 py-2 text-center text-ink-muted border-r border-line/40 font-mono">
                          {isSingleSided ? l.accountCode || "—" : idx + 1}
                        </td>
                        <td className="px-2 py-2 text-center border-r border-line/40">
                          <div className="inline-flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleAddLineAfter(l.id)}
                              title="Add row below"
                              className="inline-flex size-6 items-center justify-center rounded text-ink-muted hover:bg-blue-50 hover:text-blue-600 transition"
                            >
                              <Plus className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={lines.length <= (isSingleSided ? 1 : 2)}
                              onClick={() => handleRemoveLine(l.id)}
                              title="Remove row"
                              className="inline-flex size-6 items-center justify-center rounded text-ink-faint hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30 transition"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        </td>
                        <td className="px-2.5 py-2 border-r border-line/40">
                          <AccountHeadSearchSelect
                            accounts={filteredAccounts}
                            allAccounts={postableAccounts}
                            value={l.accountId}
                            disabled={isSingleSided && !cashBankAccountId}
                            placeholder={
                              isSingleSided && !cashBankAccountId
                                ? isCashMode
                                  ? "Select Cash Account first"
                                  : "Select Bank Account first"
                                : "Accounts Head"
                            }
                            onChange={(accId) => handleLineChange(l.id, { accountId: accId })}
                          />
                        </td>
                        <td className="px-2.5 py-2 border-r border-line/40">
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label="Partner type"
                              value={l.partnerType ?? ""}
                              onChange={(e) => {
                                const type = (e.target.value || null) as JournalLineItem["partnerType"];
                                if (type) ensureParties(type);
                                handleLineChange(l.id, { partnerType: type, partnerId: null, partnerName: null });
                              }}
                              className="h-8 w-24 shrink-0 rounded border border-line bg-surface px-1.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500"
                            >
                              <option value="">N/A</option>
                              <option value="CUSTOMER">Customer</option>
                              <option value="SUPPLIER">Supplier</option>
                              <option value="EMPLOYEE">Employee</option>
                            </select>
                            {l.partnerType && (
                              <>
                                <input
                                  aria-label="Select partner"
                                  list={`jv-party-${l.id}`}
                                  value={l.partnerName ?? ""}
                                  onChange={(e) => {
                                    const match = partyOptions(l.partnerType).find((o) => o.label === e.target.value);
                                    handleLineChange(l.id, { partnerName: e.target.value, partnerId: match?.id ?? null });
                                  }}
                                  placeholder="Search…"
                                  className={`h-8 min-w-0 flex-1 rounded border bg-surface px-2 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500 ${l.partnerName && !l.partnerId ? "border-rose-400" : "border-line"
                                    }`}
                                />
                                <datalist id={`jv-party-${l.id}`}>
                                  {partyOptions(l.partnerType).map((o) => (
                                    <option key={o.id} value={o.label} />
                                  ))}
                                </datalist>
                              </>
                            )}
                          </div>
                        </td>
                        {isSingleSided ? (
                          <td className="px-2.5 py-2 border-r border-line/40">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              disabled={!l.accountId}
                              value={l.debit || ""}
                              onChange={(e) => handleLineChange(l.id, { debit: parseFloat(e.target.value) || 0 })}
                              placeholder="Amount"
                              className="h-8 w-full rounded border border-line bg-[#f8fafc] dark:bg-control px-2.5 text-right font-mono text-xs text-ink placeholder:text-ink-faint focus:bg-surface focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-50"
                            />
                          </td>
                        ) : (
                          <>
                            <td className="px-2.5 py-2 border-r border-line/40">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                disabled={!l.accountId}
                                value={l.debit || ""}
                                onChange={(e) => handleLineChange(l.id, { debit: parseFloat(e.target.value) || 0 })}
                                placeholder="Debit"
                                className="h-8 w-full rounded border border-line bg-[#f8fafc] dark:bg-control px-2.5 text-right font-mono text-xs text-ink placeholder:text-ink-faint focus:bg-surface focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-50"
                              />
                            </td>
                            <td className="px-2.5 py-2 border-r border-line/40">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                disabled={!l.accountId}
                                value={l.credit || ""}
                                onChange={(e) => handleLineChange(l.id, { credit: parseFloat(e.target.value) || 0 })}
                                placeholder="Credit"
                                className="h-8 w-full rounded border border-line bg-[#f8fafc] dark:bg-control px-2.5 text-right font-mono text-xs text-ink placeholder:text-ink-faint focus:bg-surface focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-50"
                              />
                            </td>
                          </>
                        )}
                        <td className="px-2.5 py-2">
                          <input
                            type="text"
                            value={l.narration || ""}
                            onChange={(e) => handleLineChange(l.id, { narration: e.target.value })}
                            placeholder="Enter remarks"
                            className="h-8 w-full rounded border border-line bg-surface px-2.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-blue-500"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-line bg-[#f8fafc] dark:bg-canvas font-semibold text-xs">
                      <td colSpan={4} className="px-3 py-2.5 text-right text-ink-muted border-r border-line/40">
                        Total:
                      </td>
                      {isSingleSided ? (
                        <td className="px-3 py-2.5 text-right font-mono text-ink border-r border-line/40 tabular-nums">
                          {fmtMoney(singleSidedTotal)}
                        </td>
                      ) : (
                        <>
                          <td className="px-3 py-2.5 text-right font-mono text-ink border-r border-line/40 tabular-nums">
                            {fmtMoney(totalDebit)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-ink border-r border-line/40 tabular-nums">
                            {fmtMoney(totalCredit)}
                          </td>
                        </>
                      )}
                      <td className="px-3 py-2.5">
                        {isSingleSided ? (
                          selectedCashBankAccount && singleSidedTotal > 0 ? (
                            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                              <CheckCircle2 className="size-3.5" /> Ready (Auto Double-Entry)
                            </span>
                          ) : (
                            <span className="text-ink-faint">Select account & enter amount</span>
                          )
                        ) : isBalanced ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                            <CheckCircle2 className="size-3.5" /> Balanced
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-medium">
                            Difference: {fmtMoney(Math.abs(totalDebit - totalCredit))}
                          </span>
                        )}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>
        </form>

        <BulkUploadDialog
          open={bulkOpen}
          onClose={() => setBulkOpen(false)}
          onImported={() => {
            void useAccountingStore.getState().syncDatabase();
          }}
          noun="journal vouchers"
          templateUrl="/api/accounts/journal/import"
          maxRows={2000}
          matchHint="Office must match an office in your access; Account Code is the GL code; debits must equal credits within each Ref. Rows with the same Ref are saved as one voucher."
          upload={(file) => uploadAccountImport("/api/accounts/journal/import", file)}
        />
      </div>
    );
  }

  // -------------------------------------------------------------
  // MAIN LIST VIEW (Screenshot 1)
  // -------------------------------------------------------------
  return (
    <div className="bg-[#eff4fa] dark:bg-canvas space-y-2.5 p-3 text-ink flex flex-col md:h-[calc(100dvh-3.5rem)] md:overflow-hidden print:block print:h-auto print:overflow-visible print:bg-white">
      {/* 1. Top Title & Right Controls */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between print:hidden shrink-0">
        <h1 className="text-[15px] font-bold tracking-tight text-ink">Accounting Journal</h1>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative">
            <span className="sr-only">Search</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted" />
            <input
              type="text"
              placeholder="Search..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setCurrentPage(1);
              }}
              className="h-8 w-44 sm:w-56 rounded-md border border-line bg-surface pl-8 pr-2.5 text-xs text-ink shadow-2xs placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </label>

          {activeTab === "VOUCHER_REPOSITORY" && perms.export && (
            <>
              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink shadow-2xs hover:bg-control"
              >
                <Download className="size-3.5 text-emerald-600" /> Excel
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink shadow-2xs hover:bg-control"
              >
                <Printer className="size-3.5 text-ink-muted" /> Print/PDF
              </button>
            </>
          )}

          {perms.create && (
            <button
              type="button"
              onClick={openCreateView}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1967d2] hover:bg-blue-700 px-3.5 text-xs font-semibold text-white shadow-2xs transition-colors"
            >
              <Plus className="size-3.5" />
              <span>Journal</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. Tabs Strip (exact Screenshot 1 pill tabs) */}
      <div className="flex items-center gap-1.5 overflow-x-auto print:hidden shrink-0">
        {(
          [
            { id: "ACCOUNTING_JOURNAL", label: "Accounting Journal" },
            { id: "PENDING_VOUCHER", label: "Pending Voucher" },
            { id: "VOUCHER_REPOSITORY", label: "Voucher Repository" },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setCurrentPage(1);
                setHiddenCols([]);
                setSortCol(null);
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${active
                ? "bg-[#1967d2] text-white shadow-2xs"
                : "text-ink-muted hover:bg-surface/80 hover:text-ink"
                }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* 3. Collapsible Filter By White Card */}
      <div className="rounded-lg border border-line/80 bg-surface shadow-2xs print:hidden shrink-0">
        <div
          className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${filtersOpen ? "border-b border-line/70" : ""
            }`}
        >
          <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-ink-muted mr-1">
              <SlidersHorizontal className="size-3.5" />
              Filter By
            </span>
            {selectedOffice !== "ALL" && (
              <span className="rounded bg-[#f1f5f9] dark:bg-control px-2 py-0.5 text-ink font-medium">
                Office: {selectedOffice}
              </span>
            )}
            {selectedTransType !== "ALL" && (
              <span className="rounded bg-[#f1f5f9] dark:bg-control px-2 py-0.5 text-ink font-medium">
                Transaction Type: {selectedTransType}
              </span>
            )}
            <span className="rounded bg-[#f1f5f9] dark:bg-control px-2 py-0.5 text-ink font-medium">
              From Date: {fmtDmySlash(fromDate)}
            </span>
            <span className="rounded bg-[#f1f5f9] dark:bg-control px-2 py-0.5 text-ink font-medium">
              To Date: {fmtDmySlash(toDate)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setFiltersOpen((o) => !o)}
            aria-label={filtersOpen ? "Collapse filters" : "Expand filters"}
            className="inline-flex size-6 items-center justify-center rounded text-ink-muted hover:bg-control hover:text-ink"
          >
            {filtersOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
          </button>
        </div>

        {filtersOpen && (
          <div className="p-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-6 items-end">
              <div>
                <label className={filterLabelCls}>Office</label>
                <select
                  value={selectedOffice}
                  onChange={(e) => {
                    setSelectedOffice(e.target.value);
                    setCurrentPage(1);
                  }}
                  className={filterFieldCls}
                >
                  {officeOptions.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className={filterLabelCls}>Transaction Type</label>
                <select
                  value={selectedTransType}
                  onChange={(e) => {
                    setSelectedTransType(e.target.value);
                    setCurrentPage(1);
                  }}
                  className={filterFieldCls}
                >
                  <option value="ALL">Transaction Type</option>
                  {transTypeOptions.map((tt) => (
                    <option key={tt} value={tt}>
                      {tt}
                    </option>
                  ))}
                </select>
              </div>

              {activeTab === "VOUCHER_REPOSITORY" && (
                <div>
                  <label className={filterLabelCls}>Status</label>
                  <select
                    value={repoStatus}
                    onChange={(e) => {
                      setRepoStatus(e.target.value);
                      setCurrentPage(1);
                    }}
                    className={filterFieldCls}
                  >
                    <option value="ALL">Status (All)</option>
                    <option value="APPROVED">Approved</option>
                    <option value="PENDING">Pending</option>
                    <option value="IN_PROGRESS">In Progress</option>
                  </select>
                </div>
              )}

              <div>
                <label className={filterLabelCls}>From Date</label>
                <DateInput value={fromDate} onChange={setFromDate} className={filterFieldCls} />
              </div>

              <div>
                <label className={filterLabelCls}>To Date</label>
                <DateInput value={toDate} onChange={setToDate} className={filterFieldCls} />
              </div>

              {activeTab === "VOUCHER_REPOSITORY" && (
                <div>
                  <label className={filterLabelCls}>Prepare By</label>
                  <select
                    value={prepareBy}
                    onChange={(e) => {
                      setPrepareBy(e.target.value);
                      setCurrentPage(1);
                    }}
                    className={filterFieldCls}
                  >
                    {prepareByOptions.map((pb) => (
                      <option key={pb} value={pb}>
                        {pb === "ALL" ? "Prepare By (All)" : pb}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCurrentPage(1);
                    void useAccountingStore.getState().syncDatabase();
                  }}
                  className="h-8 px-5 rounded-md bg-[#1967d2] hover:bg-blue-700 text-white font-semibold text-xs transition-colors shadow-2xs"
                >
                  View
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 4. Main Data Table Card */}
      <div className="relative overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs flex-1 min-h-0 flex flex-col print:block">
        {colMenuOpen && (
          <div className="absolute right-2 top-9 z-30 w-48 rounded-lg border border-line bg-surface p-2 shadow-lg text-xs print:hidden">
            <div className="mb-1.5 flex items-center justify-between border-b border-line pb-1 font-semibold text-ink">
              <span>Show Columns</span>
              <button type="button" onClick={() => setColMenuOpen(false)} className="text-ink-muted hover:text-ink">
                <X className="size-3.5" />
              </button>
            </div>
            {toggleableColumns.map((c) => (
              <label key={c.key} className="flex items-center gap-2 py-1 cursor-pointer hover:bg-control rounded px-1">
                <input
                  type="checkbox"
                  checked={isColVisible(c.key)}
                  onChange={() => toggleCol(c.key)}
                  className="size-3.5 rounded border-line text-blue-600"
                />
                <span className="truncate">{c.label}</span>
              </label>
            ))}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-auto print:overflow-visible [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="bg-[#edf3fb] dark:bg-blue-950/40 text-left text-[12.5px] font-semibold text-slate-700 dark:text-blue-100 border-b border-line">
                <th className="px-3 py-2.5 border-r border-line/60 w-12 text-center whitespace-nowrap">SL</th>
                <th className="px-2.5 py-2.5 border-r border-line/60 text-center whitespace-nowrap w-20 print:hidden">
                  Action
                </th>
                {isColVisible("createDate") && (
                  <th
                    onClick={() => toggleSort("createDate")}
                    className="px-3 py-2.5 border-r border-line/60 whitespace-nowrap cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center gap-1">
                      {activeTab === "ACCOUNTING_JOURNAL" ? "Create Date" : "Date"}
                      <ChevronsUpDown className={`size-3 ${sortCol === "createDate" ? "text-blue-600" : "text-slate-400"}`} />
                    </span>
                  </th>
                )}
                {activeTab === "ACCOUNTING_JOURNAL" && isColVisible("transactionDate") && (
                  <th
                    onClick={() => toggleSort("transactionDate")}
                    className="px-3 py-2.5 border-r border-line/60 whitespace-nowrap cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center gap-1">
                      Transaction Date
                      <ChevronsUpDown className={`size-3 ${sortCol === "transactionDate" ? "text-blue-600" : "text-slate-400"}`} />
                    </span>
                  </th>
                )}
                {isColVisible("voucherNumber") && (
                  <th
                    onClick={() => toggleSort("voucherNumber")}
                    className="px-3 py-2.5 border-r border-line/60 whitespace-nowrap cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center gap-1">
                      Trans Number
                      <ChevronsUpDown className={`size-3 ${sortCol === "voucherNumber" ? "text-blue-600" : "text-slate-400"}`} />
                    </span>
                  </th>
                )}
                {isColVisible("officeName") && (
                  <th
                    onClick={() => toggleSort("officeName")}
                    className="px-3 py-2.5 border-r border-line/60 whitespace-nowrap cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center gap-1">
                      Office Name
                      <ChevronsUpDown className={`size-3 ${sortCol === "officeName" ? "text-blue-600" : "text-slate-400"}`} />
                    </span>
                  </th>
                )}
                {isColVisible("transType") && (
                  <th
                    onClick={() => toggleSort("transType")}
                    className="px-3 py-2.5 border-r border-line/60 whitespace-nowrap cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center gap-1">
                      Trans. Type
                      <ChevronsUpDown className={`size-3 ${sortCol === "transType" ? "text-blue-600" : "text-slate-400"}`} />
                    </span>
                  </th>
                )}
                {isColVisible("narration") && (
                  <th
                    onClick={() => toggleSort("narration")}
                    className="px-3 py-2.5 border-r border-line/60 whitespace-nowrap cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center gap-1">
                      Narration
                      <ChevronsUpDown className={`size-3 ${sortCol === "narration" ? "text-blue-600" : "text-slate-400"}`} />
                    </span>
                  </th>
                )}
                {activeTab === "VOUCHER_REPOSITORY" && isColVisible("preparedBy") && (
                  <th
                    onClick={() => toggleSort("preparedBy")}
                    className="px-3 py-2.5 border-r border-line/60 whitespace-nowrap cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center gap-1">
                      Prepare By
                      <ChevronsUpDown className={`size-3 ${sortCol === "preparedBy" ? "text-blue-600" : "text-slate-400"}`} />
                    </span>
                  </th>
                )}
                {isColVisible("amount") && (
                  <th
                    onClick={() => toggleSort("amount")}
                    className="px-3 py-2.5 border-r border-line/60 whitespace-nowrap text-right cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center justify-end gap-1">
                      <ChevronsUpDown className={`size-3 ${sortCol === "amount" ? "text-blue-600" : "text-slate-400"}`} />
                      Amount
                    </span>
                  </th>
                )}
                {activeTab !== "ACCOUNTING_JOURNAL" && isColVisible("status") && (
                  <th
                    onClick={() => toggleSort("status")}
                    className="px-3 py-2.5 border-r border-line/60 whitespace-nowrap text-center cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center gap-1">
                      Status
                      <ChevronsUpDown className={`size-3 ${sortCol === "status" ? "text-blue-600" : "text-slate-400"}`} />
                    </span>
                  </th>
                )}
                <th className="px-2 py-2.5 w-9 text-center whitespace-nowrap print:hidden">
                  <button
                    type="button"
                    onClick={() => setColMenuOpen((o) => !o)}
                    title="Toggle Columns"
                    className="inline-flex size-6 items-center justify-center rounded text-blue-600 hover:bg-blue-100/70 dark:text-blue-400"
                  >
                    <Columns3 className="size-3.5" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60 text-ink">
              {paginatedVouchers.length === 0 ? (
                <tr>
                  <td colSpan={13} className="py-12 text-center text-ink-faint">
                    No journal vouchers found for the selected filter criteria.
                  </td>
                </tr>
              ) : (
                paginatedVouchers.map((v, idx) => {
                  const sl = (safePage - 1) * rowsPerPage + idx + 1;
                  return (
                    <tr key={v.id} className="hover:bg-[#f8fbff] dark:hover:bg-blue-950/20 transition-colors">
                      <td className="px-3 py-2 text-center text-ink-muted border-r border-line/40 whitespace-nowrap">
                        {sl}
                      </td>
                      <td className="px-2 py-2 text-center border-r border-line/40 whitespace-nowrap print:hidden">
                        <div className="row-actions flex items-center justify-center">
                          {activeTab === "PENDING_VOUCHER" ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setViewingVoucherId(v.id);
                                  setDateChangeOpen(false);
                                  setNextDateInput(dayOf(v.transactionDate));
                                }}
                                title="Review Voucher"
                                className="text-ink-muted hover:text-blue-600"
                              >
                                <Pencil className="size-3.5" />
                              </button>
                              {isMultilayerJournal ? (
                                <MultilayerApprovalLink />
                              ) : (
                                <button
                                  type="button"
                                  disabled={!perms.approve}
                                  onClick={() => setApproveConfirmTarget(v)}
                                  title={!perms.approve ? needsPermission("approve") : "Approve & Post Voucher"}
                                  className="text-amber-600 hover:text-emerald-700 disabled:opacity-40"
                                >
                                  <ShieldCheck className="size-3.5" />
                                </button>
                              )}
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => printSingleVoucher(v)}
                                title="Print Voucher"
                                className="text-ink-muted hover:text-blue-600"
                              >
                                <Printer className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setViewingVoucherId(v.id);
                                  setDateChangeOpen(false);
                                  setNextDateInput(dayOf(v.transactionDate));
                                }}
                                title="View Account Journal Details"
                                className="text-ink-muted hover:text-blue-600"
                              >
                                {activeTab === "ACCOUNTING_JOURNAL" ? (
                                  <Tag className="size-3.5" />
                                ) : (
                                  <Eye className="size-3.5" />
                                )}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                      {isColVisible("createDate") && (
                        <td className="px-3 py-2 text-ink-muted border-r border-line/40 whitespace-nowrap tabular-nums">
                          {fmtDmyDash(v.createDate || v.transactionDate)}
                        </td>
                      )}
                      {activeTab === "ACCOUNTING_JOURNAL" && isColVisible("transactionDate") && (
                        <td className="px-3 py-2 text-ink-muted border-r border-line/40 whitespace-nowrap tabular-nums">
                          {fmtTransDateTime(v)}
                        </td>
                      )}
                      {isColVisible("voucherNumber") && (
                        <td className="px-3 py-2 border-r border-line/40 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setViewingVoucherId(v.id);
                              setDateChangeOpen(false);
                              setNextDateInput(dayOf(v.transactionDate));
                            }}
                            className="font-mono font-medium text-[#1967d2] dark:text-blue-400 hover:underline text-left cursor-pointer"
                          >
                            {v.voucherNumber}
                          </button>
                        </td>
                      )}
                      {isColVisible("officeName") && (
                        <td className="px-3 py-2 text-ink border-r border-line/40 whitespace-nowrap">
                          {v.officeName}
                        </td>
                      )}
                      {isColVisible("transType") && (
                        <td className="px-3 py-2 text-ink-muted border-r border-line/40 whitespace-nowrap">
                          {transTypeLabel(v.transType, v.journalType)}
                        </td>
                      )}
                      {isColVisible("narration") && (
                        <td className="px-3 py-2 text-ink-muted border-r border-line/40 max-w-[260px] truncate" title={v.narration}>
                          {v.narration}
                        </td>
                      )}
                      {activeTab === "VOUCHER_REPOSITORY" && isColVisible("preparedBy") && (
                        <td className="px-3 py-2 text-ink-muted border-r border-line/40 whitespace-nowrap">
                          {v.preparedBy || v.createdBy}
                        </td>
                      )}
                      {isColVisible("amount") && (
                        <td className="px-3 py-2 text-right font-mono font-medium text-ink border-r border-line/40 whitespace-nowrap tabular-nums">
                          {fmtMoney(v.amount || v.totalDebit)}
                        </td>
                      )}
                      {activeTab !== "ACCOUNTING_JOURNAL" && isColVisible("status") && (
                        <td className="px-3 py-2 text-center border-r border-line/40 whitespace-nowrap">
                          {v.status === "APPROVED" || v.status === "POSTED" ? (
                            <span className="px-2 py-0.5 rounded text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30">
                              Approved
                            </span>
                          ) : v.status === "PENDING" ? (
                            <span className="px-2 py-0.5 rounded text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30">
                              Pending
                            </span>
                          ) : v.status === "REVERSED" ? (
                            <span className="px-2 py-0.5 rounded text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30">
                              Reversed
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-[11px] font-semibold text-ink-muted bg-control border border-line">
                              {v.status}
                            </span>
                          )}
                        </td>
                      )}
                      <td className="print:hidden" />
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. Bottom Pagination Bar (exact Screenshot 1 style) */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5 text-xs text-ink-muted print:hidden shrink-0">
        <div className="flex items-center gap-2.5">
          <select
            value={rowsPerPage}
            onChange={(e) => {
              setRowsPerPage(Number(e.target.value));
              setCurrentPage(1);
            }}
            className="h-7 rounded-md border border-line bg-surface px-2 text-xs text-ink shadow-2xs focus:outline-none focus:ring-1 focus:ring-blue-500"
          >
            {[25, 50, 100, 200].map((n) => (
              <option key={n} value={n}>
                {n} / page
              </option>
            ))}
          </select>
          <span>
            Showing {totalRows ? (safePage - 1) * rowsPerPage + 1 : 0}–
            {Math.min(safePage * rowsPerPage, totalRows)} of {totalRows}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous page"
            disabled={safePage <= 1}
            onClick={() => setCurrentPage(safePage - 1)}
            className="size-7 rounded-md border border-line bg-surface text-ink-muted shadow-2xs hover:bg-control disabled:opacity-40 flex items-center justify-center"
          >
            <ChevronLeft className="size-3.5" />
          </button>
          {getPageNumbers().map((p, idx) =>
            p === "..." ? (
              <span key={`dots-${idx}`} className="size-7 flex items-center justify-center text-ink-faint">
                ...
              </span>
            ) : (
              <button
                key={p}
                type="button"
                onClick={() => setCurrentPage(p)}
                className={`size-7 rounded-md text-xs font-semibold flex items-center justify-center shadow-2xs ${p === safePage
                  ? "bg-[#1967d2] text-white"
                  : "border border-line bg-surface text-ink hover:bg-control"
                  }`}
              >
                {p}
              </button>
            ),
          )}
          <button
            type="button"
            aria-label="Next page"
            disabled={safePage >= totalPages}
            onClick={() => setCurrentPage(safePage + 1)}
            className="size-7 rounded-md border border-line bg-surface text-ink-muted shadow-2xs hover:bg-control disabled:opacity-40 flex items-center justify-center"
          >
            <ChevronRight className="size-3.5" />
          </button>
        </div>
      </div>

      {/* 6. ACCOUNT JOURNAL DETAILS MODAL (exact Screenshot 2) */}
      {viewingVoucher && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="journal-details-title"
          onClick={() => {
            setViewingVoucherId(null);
            setDateChangeOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-6 backdrop-blur-[1px] print:hidden"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-xl border border-line/80 bg-surface shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-line/70 px-5 py-3.5 shrink-0">
              <h2 id="journal-details-title" className="text-[15px] font-bold text-ink">
                Account Journal Details
              </h2>
              <button
                type="button"
                onClick={() => {
                  setViewingVoucherId(null);
                  setDateChangeOpen(false);
                }}
                aria-label="Close journal details"
                className="inline-flex size-8 items-center justify-center rounded-md border border-blue-200 dark:border-line text-ink-muted hover:bg-control hover:text-ink transition"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 min-h-0 overflow-auto px-5 py-4 space-y-4 text-xs">
              {/* Top-right Date Change control */}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {dateChangeOpen ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-canvas px-2.5 py-1.5">
                    <span className="font-semibold text-ink-muted">New Date:</span>
                    <NativeDateInput
                      type="date"
                      value={nextDateInput}
                      onChange={(e) => setNextDateInput(e.target.value)}
                      className="h-7 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                    />
                    <button
                      type="button"
                      disabled={pending === "date-change" || !nextDateInput}
                      onClick={() => void saveDateChange()}
                      className="h-7 px-3 rounded bg-[#1967d2] hover:bg-blue-700 text-white font-semibold text-xs disabled:opacity-50 inline-flex items-center gap-1"
                    >
                      {pending === "date-change" && <Spinner className="size-3" />} Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setDateChangeOpen(false)}
                      className="h-7 px-2.5 rounded border border-line bg-surface text-ink-muted hover:bg-control text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  perms.edit && (
                    <button
                      type="button"
                      onClick={() => {
                        setNextDateInput(dayOf(viewingVoucher.transactionDate));
                        setDateChangeOpen(true);
                      }}
                      className="h-8 px-3.5 rounded-md border border-line bg-surface hover:bg-control text-xs font-semibold text-ink shadow-2xs transition"
                    >
                      Date Change
                    </button>
                  )
                )}
              </div>

              {/* 3-Column Metadata Block (Screenshot 2) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-2.5 text-xs">
                <div>
                  <span className="font-bold text-ink">Transaction No:</span>{" "}
                  <span className="text-ink-muted font-mono">{viewingVoucher.voucherNumber}</span>
                </div>
                <div>
                  <span className="font-bold text-ink">Transaction Date:</span>{" "}
                  <span className="text-ink-muted">{fmtTransDateTime(viewingVoucher)}</span>
                </div>
                <div>
                  <span className="font-bold text-ink">Transaction Type:</span>{" "}
                  <span className="text-ink-muted">{transTypeLabel(viewingVoucher.transType, viewingVoucher.journalType)}</span>
                </div>

                <div>
                  <span className="font-bold text-ink">Office Name:</span>{" "}
                  <span className="text-ink-muted">{viewingVoucher.officeName || "N/A"}</span>
                </div>
                <div>
                  <span className="font-bold text-ink">Action By:</span>{" "}
                  <span className="text-ink-muted">
                    {viewingVoucher.employeeName || viewingVoucher.preparedBy || viewingVoucher.createdBy || "N/A"}
                  </span>
                </div>
                <div>
                  <span className="font-bold text-ink">Attachment:</span>{" "}
                  {viewingVoucher.attachmentId ? (
                    <a
                      href={`/api/accounts/journal/attachments/${encodeURIComponent(viewingVoucher.attachmentId)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-600 hover:underline font-medium"
                    >
                      View Attachment
                    </a>
                  ) : (
                    <span className="text-ink-muted">N/A</span>
                  )}
                </div>

                <div>
                  <span className="font-bold text-ink">Manual Remarks:</span>{" "}
                  <span className="text-ink-muted">
                    {viewingVoucher.transType && viewingVoucher.transType.includes("(Auto)")
                      ? "N/A"
                      : viewingVoucher.narration || "N/A"}
                  </span>
                </div>
                <div className="sm:col-span-2">
                  <span className="font-bold text-ink">Auto Remarks:</span>{" "}
                  <span className="text-ink-muted">
                    {viewingVoucher.referenceNumber
                      ? `${viewingVoucher.narration ? `${viewingVoucher.narration} (${viewingVoucher.referenceNumber})` : viewingVoucher.referenceNumber}`
                      : viewingVoucher.narration || "N/A"}
                  </span>
                </div>
              </div>

              {/* Voucher Lines Table (Screenshot 2 exact columns) */}
              <div className="overflow-x-auto rounded-lg border border-line/80">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-[12.5px] font-semibold text-slate-700 dark:text-blue-100">
                      <th className="px-3 py-2.5 w-14 text-center border-r border-line/60">Sl</th>
                      <th className="px-3 py-2.5 w-40 text-left border-r border-line/60">Chart Of Account No</th>
                      <th className="px-3 py-2.5 text-left border-r border-line/60">Chart Of Account Name</th>
                      <th className="px-3 py-2.5 text-left border-r border-line/60">Remarks</th>
                      <th className="px-3 py-2.5 w-32 text-right border-r border-line/60">Debit</th>
                      <th className="px-3 py-2.5 w-32 text-right">Credit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {viewingVoucher.lines.map((l, idx) => (
                      <tr key={l.id || idx} className="hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                        <td className="px-3 py-2.5 text-center text-ink-muted border-r border-line/40">{idx + 1}</td>
                        <td className="px-3 py-2.5 font-mono text-ink-muted border-r border-line/40 whitespace-nowrap">
                          {l.accountCode || "—"}
                        </td>
                        <td className="px-3 py-2.5 text-ink border-r border-line/40">
                          {l.accountName}
                          {l.partnerName ? ` : ${l.partnerName}` : ""}
                        </td>
                        <td className="px-3 py-2.5 text-ink-muted border-r border-line/40">
                          {l.narration || "N/A"}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-ink border-r border-line/40 whitespace-nowrap tabular-nums">
                          {l.debit > 0 ? fmtMoney(l.debit) : ""}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-ink whitespace-nowrap tabular-nums">
                          {l.credit > 0 ? fmtMoney(l.credit) : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-line bg-surface font-bold text-ink">
                      <td colSpan={4} className="px-3 py-3 text-right border-r border-line/40">
                        Total:
                      </td>
                      <td className="px-3 py-3 text-right font-mono border-r border-line/40 tabular-nums">
                        {fmtMoney(viewingVoucher.totalDebit)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums">
                        {fmtMoney(viewingVoucher.totalCredit)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Footer Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div>
                  {viewingVoucher.status === "POSTED" && !viewingVoucher.reversedById && perms.edit && (
                    <button
                      type="button"
                      onClick={() => setReverseTarget(viewingVoucher)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 px-3 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 transition"
                    >
                      <RotateCcw className="size-3.5" /> Reverse Voucher
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => printSingleVoucher(viewingVoucher)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1967d2] hover:bg-blue-700 px-3.5 text-xs font-semibold text-white shadow-2xs"
                  >
                    <Printer className="size-3.5" /> Print Voucher
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 7. MODAL: APPROVE PENDING VOUCHER */}
      <ModalDialog
        isOpen={Boolean(approveConfirmTarget)}
        onClose={() => setApproveConfirmTarget(null)}
        title="Approve Voucher"
        maxWidth="sm"
      >
        {approveConfirmTarget && (
          <div className="space-y-3 text-xs">
            <p className="text-ink-muted">
              Are you sure you want to approve voucher{" "}
              <strong className="text-blue-600 dark:text-blue-400">{approveConfirmTarget.voucherNumber}</strong> for amount{" "}
              <strong>৳{fmtMoney(approveConfirmTarget.amount || approveConfirmTarget.totalDebit)}</strong>?
            </p>
            <p className="text-ink-faint text-[12px]">
              Upon final approval, the voucher posts directly to the General Ledger and moves to Accounting Journal.
            </p>
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-line">
              <button
                type="button"
                onClick={() => setApproveConfirmTarget(null)}
                className="px-4 py-1.5 border border-line-strong rounded text-xs font-medium text-ink-muted hover:bg-canvas"
              >
                Cancel
              </button>
              <button
                title={!perms.approve ? needsPermission("approve") : undefined}
                disabled={pending === "approve" || !perms.approve}
                type="button"
                onClick={() => void confirmApproval()}
                className="inline-flex items-center justify-center gap-1.5 disabled:opacity-60 px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-semibold shadow-2xs"
              >
                {pending === "approve" && <Spinner className="size-3.5" />}
                Confirm Approval
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* 8. MODAL: REVERSE POSTED VOUCHER */}
      <ModalDialog
        isOpen={Boolean(reverseTarget)}
        onClose={() => {
          setReverseTarget(null);
          setReverseReason("");
        }}
        title="Reverse Voucher"
        maxWidth="sm"
      >
        {reverseTarget && (
          <div className="space-y-3 text-xs">
            <p className="text-ink-muted">
              This will create a counter-entry reversal voucher for{" "}
              <strong className="font-mono text-ink">{reverseTarget.voucherNumber}</strong>.
            </p>
            <div>
              <label className={filterLabelCls}>Reversal Reason</label>
              <input
                type="text"
                placeholder="Reason for reversal..."
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                className={filterFieldCls}
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
              <button
                type="button"
                onClick={() => {
                  setReverseTarget(null);
                  setReverseReason("");
                }}
                className="px-4 py-1.5 border border-line-strong rounded text-xs font-medium text-ink-muted hover:bg-canvas"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pending === "reverse"}
                onClick={() => void confirmReverse()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded text-xs font-semibold disabled:opacity-50"
              >
                {pending === "reverse" && <Spinner className="size-3.5" />}
                Confirm Reversal
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      <BulkUploadDialog
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        onImported={() => {
          void useAccountingStore.getState().syncDatabase();
        }}
        noun="journal vouchers"
        templateUrl="/api/accounts/journal/import"
        maxRows={2000}
        matchHint="Office must match an office in your access; Account Code is the GL code; debits must equal credits within each Ref. Rows with the same Ref are saved as one voucher."
        upload={(file) => uploadAccountImport("/api/accounts/journal/import", file)}
      />
    </div>
  );
}

/** Searchable Chart Of Account selector (search by account code or name). */
function AccountHeadSearchSelect({
  accounts,
  allAccounts,
  value,
  onChange,
  disabled = false,
  placeholder = "Accounts Head",
}: {
  accounts: AccountItem[];
  allAccounts: AccountItem[];
  value: string;
  onChange: (accountId: string) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = useMemo(
    () => allAccounts.find((a) => a.id === value) ?? null,
    [allAccounts, value],
  );

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return accounts.slice(0, 80);
    const tokens = q.split(/\s+/).filter(Boolean);
    return accounts
      .filter((a) => {
        const hay = `${a.code} ${a.name} ${a.accountSubtype} ${a.accountType}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      })
      .slice(0, 80);
  }, [accounts, query]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const labelText = selected ? `${selected.code} - ${selected.name}` : "";

  return (
    <div ref={rootRef} className="relative">
      <input
        type="text"
        disabled={disabled}
        value={open ? query : labelText}
        placeholder={selected ? labelText : placeholder}
        onFocus={() => {
          if (disabled) return;
          setOpen(true);
          setQuery("");
        }}
        onChange={(e) => {
          if (disabled) return;
          if (!open) setOpen(true);
          setQuery(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setOpen(false);
            setQuery("");
          } else if (e.key === "Enter" && open && matches[0]) {
            e.preventDefault();
            onChange(matches[0].id);
            setOpen(false);
            setQuery("");
          }
        }}
        className="h-8 w-full rounded border border-line bg-surface pl-2.5 pr-7 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-control disabled:opacity-60 disabled:cursor-not-allowed"
      />
      <ChevronDown
        className={`pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted transition-transform ${open ? "rotate-180" : ""
          }`}
      />
      {open && !disabled && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-md border border-line bg-surface py-1 shadow-lg">
          {matches.length === 0 ? (
            <div className="px-3 py-2 text-center text-xs text-ink-faint">No account head found</div>
          ) : (
            matches.map((a) => {
              const active = a.id === value;
              return (
                <button
                  key={a.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onChange(a.id);
                    setOpen(false);
                    setQuery("");
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-blue-50 dark:hover:bg-blue-950/40 ${active ? "bg-blue-50/70 font-semibold text-blue-700 dark:text-blue-300" : "text-ink"
                    }`}
                >
                  <span className="truncate">
                    <span className="font-mono font-semibold text-blue-700 dark:text-blue-300">{a.code}</span>
                    <span className="mx-1.5 text-ink-faint">-</span>
                    <span>{a.name}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono text-[11px] text-ink-faint tabular-nums">
                      {fmtMoney(a.currentBalance)}
                    </span>
                    {active && <Check className="size-3.5 text-blue-600" />}
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
