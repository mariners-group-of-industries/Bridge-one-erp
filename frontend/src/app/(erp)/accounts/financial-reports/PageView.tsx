"use client";

import React, { useEffect, useMemo, useState } from "react";
import { LETTERHEAD_PRINT_CSS, letterheadHtml, printWhenReady } from "@/components/ui/print-letterhead";
import {
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  Columns3,
  Download,
  Inbox,
  Printer,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useAccountingStore } from "@/features/accounts/store/accounting-store";
import { transTypeLabel } from "@/features/accounts/transaction-types";
import type { JournalVoucher } from "@/features/accounts/types";
import { localToday } from "@/features/purchase/lib/client";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { DateInput } from "@/components/ui/date-input";
import { FilterMultiSelect } from "@/components/ui/filter-multi-select";

/** The first day of the current month, yyyy-mm-dd. */
const monthStart = () => `${localToday().slice(0, 8)}01`;

const fmtDmySlash = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
};

const fmtDmyDash = (iso: string) => {
  const s = (iso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const [y, m, d] = s.split("-");
  return `${d}-${m}-${y}`;
};

/** Report and ledger types as iBOS lists them. */
const REPORT_TYPES = ["Ledger", "Trial Balance", "Income Statement", "Balance Sheet", "Cash Flow"] as const;
const LEDGER_TYPES = [
  "General Ledger",
  "Bank Account",
  "Customer",
  "Supplier",
  "Loan Partner",
  "Loan Employee",
  "Inter Company Receivable",
  "Promoter",
  "Customer & Supplier[Both]",
  "Customer, Supplier, Customer & Supplier[Both] & Loan Partner",
  "Advance to Employee",
] as const;
const UNRECORDED_LEDGERS = new Set(["Loan Employee", "Inter Company Receivable", "Promoter"]);

interface PartyOption {
  id: string;
  code: string;
  name: string;
  phone?: string;
  partnerGroup?: string;
}

interface PartySummaryRow {
  partyId: string;
  code: string;
  name: string;
  phone?: string;
  partnerGroup: string;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
}

interface LedgerRow {
  date: string;
  voucherNumber: string;
  voucherId?: string | null;
  contraAccountName?: string;
  particulars: string;
  detail?: string;
  officeName?: string;
  debit: number;
  credit: number;
  balance: number;
}

interface GlSummaryRow {
  accountId: string;
  code: string;
  name: string;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
}

type DrillTarget =
  | { kind: "GL"; accountId: string; code: string; name: string }
  | { kind: "CUSTOMER" | "SUPPLIER"; partyId: string; code: string; name: string };

interface GlDrillRow {
  date: string;
  bankDate: string;
  office: string;
  transactionNo: string;
  voucherId?: string | null;
  contraAccountName: string;
  narration: string;
  debit: number;
  credit: number;
  closingBalance: number;
  isOpening?: boolean;
}

function cashFlowSection(acc: { name: string; accountSubtype: string; accountType: string } | undefined): "Operating" | "Investing" | "Financing" {
  if (!acc) return "Operating";
  const text = `${acc.name} ${acc.accountSubtype}`;
  if (acc.accountType === "EQUITY") return "Financing";
  if (acc.accountType === "LIABILITY" && /loan|borrow|debenture|lease|overdraft/i.test(text)) return "Financing";
  if (acc.accountType === "ASSET" && /fixed|property|plant|equipment|non.?current|investment|land|building|vehicle|furniture|machinery/i.test(text)) return "Investing";
  return "Operating";
}

const isCashOrBank = (a: { accountType: string; isGroup: boolean; name: string; accountSubtype: string }) =>
  a.accountType === "ASSET" && !a.isGroup && /cash|bank/i.test(`${a.name} ${a.accountSubtype}`);

const escHtml = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const fieldCls =
  "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-control disabled:text-ink-faint";
const labelCls = "mb-1 block text-[12px] font-semibold text-ink-muted leading-none";
const outlineBtn =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink shadow-2xs hover:bg-control";

/**
 * An account's Chart of Accounts Opening Balance belongs to the account's office:
 * it counts for Office ALL and for that office. An account without an office counts only under ALL.
 */
function accountOpening(
  acc: { openingBalance?: number; officeId?: string | null } | undefined,
  office: string,
  offices: { id: string; name: string }[],
): number {
  if (!acc) return 0;
  if (office === "ALL") return Number(acc.openingBalance || 0);
  const own = acc.officeId ? offices.find((o) => o.id === acc.officeId)?.name : undefined;
  return own === office ? Number(acc.openingBalance || 0) : 0;
}

/** Opening balance for the offices picked in the report (none picked = all offices). */
function openingForOffices(
  acc: { openingBalance?: number; officeId?: string | null } | undefined,
  picked: string[],
  offices: { id: string; name: string }[],
): number {
  if (picked.length === 0) return accountOpening(acc, "ALL", offices);
  // An account belongs to one office at most, so this counts its opening once.
  return picked.reduce((sum, office) => sum + accountOpening(acc, office, offices), 0);
}

export default function FinancialReportsPage() {
  const perms = useFeaturePermissions("/accounts/financial-reports");
  const accounts = useAccountingStore((s) => s.accounts);
  const getTrialBalance = useAccountingStore((s) => s.getTrialBalance);
  const getProfitAndLoss = useAccountingStore((s) => s.getProfitAndLoss);
  const getBalanceSheet = useAccountingStore((s) => s.getBalanceSheet);
  const getGeneralLedger = useAccountingStore((s) => s.getGeneralLedger);
  const offices = useAccountingStore((s) => s.offices);
  const vouchers = useAccountingStore((s) => s.vouchers);
  const bankAccounts = useAccountingStore((s) => s.bankAccounts);
  const advances = useAccountingStore((s) => s.advances);
  const loanPartners = useAccountingStore((s) => s.loanPartners);

  const [suppliers, setSuppliers] = useState<PartyOption[]>([]);
  const [customers, setCustomers] = useState<PartyOption[]>([]);

  const [filtersOpen, setFiltersOpen] = useState(true);
  const [reportType, setReportType] = useState<string>("Ledger");
  const [selectedOffices, setSelectedOffices] = useState<string[]>([]);
  const [ledgerType, setLedgerType] = useState<string>("General Ledger");
  const [selectedPartyGroups, setSelectedPartyGroups] = useState<string[]>([]);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [fromDate, setFromDate] = useState<string>(monthStart);
  const [toDate, setToDate] = useState<string>(localToday);
  const [partySearch, setPartySearch] = useState<string>("");
  const [officeWise, setOfficeWise] = useState<boolean>(false);
  const [withoutDecimal, setWithoutDecimal] = useState<boolean>(false);
  const [negativeOnly, setNegativeOnly] = useState<boolean>(false);

  const [glSortCol, setGlSortCol] = useState<"code" | "name" | "opening" | "debit" | "credit" | "closing" | null>(null);
  const [glSortDir, setGlSortDir] = useState<"asc" | "desc">("asc");
  const [hiddenGlCols, setHiddenGlCols] = useState<string[]>([]);
  const [colMenuOpen, setColMenuOpen] = useState(false);
  const [drillTarget, setDrillTarget] = useState<DrillTarget | null>(null);
  const [drillOffice, setDrillOffice] = useState<string>("ALL");
  const [drillFrom, setDrillFrom] = useState<string>(monthStart);
  const [drillTo, setDrillTo] = useState<string>(localToday);
  const [drillApplied, setDrillApplied] = useState<{ office: string; from: string; to: string }>({
    office: "ALL",
    from: monthStart(),
    to: localToday(),
  });
  const [drillSearch, setDrillSearch] = useState("");
  const [detailVoucher, setDetailVoucher] = useState<JournalVoucher | null>(null);

  const openDrillModal = (row: GlSummaryRow) => {
    const off = activeReport.offices.length === 1 ? activeReport.offices[0] : "ALL";
    setDrillTarget({ kind: "GL", accountId: row.accountId, code: row.code, name: row.name });
    setDrillOffice(off);
    setDrillFrom(activeReport.fromDate);
    setDrillTo(activeReport.toDate);
    setDrillApplied({ office: off, from: activeReport.fromDate, to: activeReport.toDate });
    setDrillSearch("");
  };

  const openPartyDrillModal = (kind: "CUSTOMER" | "SUPPLIER", row: PartySummaryRow) => {
    const off = activeReport.offices.length === 1 ? activeReport.offices[0] : "ALL";
    setDrillTarget({ kind, partyId: row.partyId, code: row.code, name: row.name });
    setDrillOffice(off);
    setDrillFrom(activeReport.fromDate);
    setDrillTo(activeReport.toDate);
    setDrillApplied({ office: off, from: activeReport.fromDate, to: activeReport.toDate });
    setDrillSearch("");
  };

  const openVoucherDetails = (transactionNo: string, voucherId?: string | null) => {
    if (!transactionNo || transactionNo === "N/A") return;
    const found =
      (voucherId ? vouchers.find((v) => v.id === voucherId) : undefined) ??
      vouchers.find((v) => v.voucherNumber === transactionNo);
    if (found) setDetailVoucher(found);
  };

  const [activeReport, setActiveReport] = useState({
    reportType: "Ledger",
    offices: [] as string[],
    ledgerType: "General Ledger",
    partyGroups: [] as string[],
    accountIds: [] as string[],
    fromDate: monthStart(),
    toDate: localToday(),
    partySearch: "",
    officeWise: false,
    withoutDecimal: false,
    negativeOnly: false,
  });

  const handleView = () => {
    setActiveReport({
      reportType,
      offices: selectedOffices,
      ledgerType,
      partyGroups: selectedPartyGroups,
      accountIds: selectedAccountIds,
      fromDate,
      toDate,
      partySearch,
      officeWise,
      withoutDecimal,
      negativeOnly,
    });
  };

  const formatAmount = (val: number | undefined | null) => {
    if (val === undefined || val === null) return "0.00";
    if (activeReport.withoutDecimal) return Math.round(val).toLocaleString("en-US");
    return val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  const needsSuppliers = ["Supplier", "Customer & Supplier[Both]", "Customer, Supplier, Customer & Supplier[Both] & Loan Partner"].includes(ledgerType);
  const needsCustomers = ["Customer", "Customer & Supplier[Both]", "Customer, Supplier, Customer & Supplier[Both] & Loan Partner"].includes(ledgerType);

  useEffect(() => {
    let cancelled = false;
    const load = async (list: "SUPPLIER" | "CUSTOMER", set: (rows: PartyOption[]) => void) => {
      const res = await fetch(`/api/accounts/party-ledger?list=${list}`, { cache: "no-store" }).catch(() => null);
      const json = res && res.ok ? await res.json().catch(() => null) : null;
      if (!cancelled && json?.success) set(json.data as PartyOption[]);
    };
    if (needsSuppliers && suppliers.length === 0) void load("SUPPLIER", setSuppliers);
    if (needsCustomers && customers.length === 0) void load("CUSTOMER", setCustomers);
    return () => {
      cancelled = true;
    };
  }, [needsSuppliers, needsCustomers, suppliers.length, customers.length]);

  const isPartyLedgerMode = ledgerType === "Customer" || ledgerType === "Supplier";
  const partyGroupOptions = useMemo(() => {
    const src = ledgerType === "Customer" ? customers : ledgerType === "Supplier" ? suppliers : [];
    return [...new Set(src.map((r) => r.partnerGroup).filter((g): g is string => Boolean(g)))].sort();
  }, [ledgerType, customers, suppliers]);

  const choiceOptions = useMemo(() => {
    const both = ledgerType === "Customer & Supplier[Both]" || ledgerType.startsWith("Customer, Supplier");
    const partyOpts = (rows: PartyOption[], kind: string, tag: string) =>
      rows
        .filter((r) => selectedPartyGroups.length === 0 || (r.partnerGroup ? selectedPartyGroups.includes(r.partnerGroup) : false))
        .map((r) => ({
          value: `${kind}:${r.id}`,
          label: r.phone ? `${r.name} (${r.phone})${tag}` : `${r.code} - ${r.name}${tag}`,
        }));
    const partnerOpts = loanPartners.map((lp) => ({ value: `PARTNER:${lp.id}`, label: `${lp.partnerName} (Loan Partner)` }));
    switch (ledgerType) {
      case "General Ledger":
        return accounts.filter((a) => !a.isGroup).map((a) => ({ value: `GL:${a.id}`, label: `${a.code} - ${a.name}` }));
      case "Bank Account":
        return bankAccounts.map((b) => ({ value: `BANK:${b.id}`, label: `${b.bankName} - ${b.accountNumber}` }));
      case "Customer":
        return partyOpts(customers, "CUSTOMER", "");
      case "Supplier":
        return partyOpts(suppliers, "SUPPLIER", "");
      case "Loan Partner":
        return partnerOpts.map((o) => ({ ...o, label: o.label.replace(" (Loan Partner)", "") }));
      case "Advance to Employee":
        return [...new Set(advances.map((a) => a.employeeName).filter(Boolean))]
          .sort()
          .map((name) => ({ value: `EMPLOYEE:${name}`, label: name }));
      default:
        if (both) {
          return [
            ...partyOpts(customers, "CUSTOMER", " (Customer)"),
            ...partyOpts(suppliers, "SUPPLIER", " (Supplier)"),
            ...(ledgerType.startsWith("Customer, Supplier") ? partnerOpts : []),
          ];
        }
        return [];
    }
  }, [ledgerType, selectedPartyGroups, accounts, bankAccounts, customers, suppliers, loanPartners, advances]);

  const choicePlaceholder = UNRECORDED_LEDGERS.has(ledgerType)
    ? "Not recorded in BridgeOne yet"
    : ledgerType === "General Ledger"
      ? "Select Chart Of Account"
      : `Select ${ledgerType}`;

  const parsedSelections = useMemo(
    () =>
      activeReport.accountIds.map((raw) => {
        const i = raw.indexOf(":");
        return i < 0 ? { kind: "", id: raw } : { kind: raw.slice(0, i), id: raw.slice(i + 1) };
      }),
    [activeReport.accountIds],
  );
  const activeKind = parsedSelections[0]?.kind ?? "";
  const activeId = parsedSelections[0]?.id ?? "";

  const partyKey =
    activeReport.reportType === "Ledger" &&
    parsedSelections.length === 1 &&
    (activeKind === "SUPPLIER" || activeKind === "CUSTOMER")
      ? `${activeKind}|${activeId}|${activeReport.fromDate}|${activeReport.toDate}`
      : "";
  const [partyResult, setPartyResult] = useState<{
    key: string;
    data: { opening: number; entries: LedgerRow[] } | null;
    error: string;
  }>({ key: "", data: null, error: "" });

  useEffect(() => {
    if (!partyKey) return;
    let cancelled = false;
    const [type, partyId, fDate, tDate] = partyKey.split("|");
    const q = new URLSearchParams({ type, partyId, fromDate: fDate, toDate: tDate });
    fetch(`/api/accounts/party-ledger?${q.toString()}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (!json?.success) {
          setPartyResult({
            key: partyKey,
            data: null,
            error: typeof json?.error === "string" ? json.error : json?.error?.message ?? "Could not load the ledger.",
          });
          return;
        }
        setPartyResult({
          key: partyKey,
          data: { opening: json.data.opening, entries: json.data.entries as LedgerRow[] },
          error: "",
        });
      })
      .catch(() => !cancelled && setPartyResult({ key: partyKey, data: null, error: "Could not load the ledger." }));
    return () => {
      cancelled = true;
    };
  }, [partyKey]);

  const partyCurrent = partyKey !== "" && partyResult.key === partyKey;
  const partyLedger = partyCurrent ? partyResult.data : null;
  const partyLoading = partyKey !== "" && !partyCurrent;
  const partyError = partyCurrent ? partyResult.error : "";

  const isPartySummaryView =
    activeReport.reportType === "Ledger" &&
    (activeReport.ledgerType === "Customer" || activeReport.ledgerType === "Supplier");
  const activePartyKind: "CUSTOMER" | "SUPPLIER" = activeReport.ledgerType === "Supplier" ? "SUPPLIER" : "CUSTOMER";

  const partySummaryKey = isPartySummaryView
    ? `${activePartyKind}|${activeReport.offices.length === 1 ? activeReport.offices[0] : "ALL"}|${activeReport.fromDate}|${activeReport.toDate}|${activeReport.partyGroups.length === 1 ? activeReport.partyGroups[0] : ""}|${parsedSelections.length === 1 ? activeId : ""}`
    : "";
  const [partySummaryState, setPartySummaryState] = useState<{
    key: string;
    rows: PartySummaryRow[];
    error: string;
  }>({ key: "", rows: [], error: "" });

  useEffect(() => {
    if (!partySummaryKey) return;
    let cancelled = false;
    const [kind, off, fDate, tDate, grp, pId] = partySummaryKey.split("|");
    const q = new URLSearchParams({ summary: kind, office: off, fromDate: fDate, toDate: tDate });
    if (grp) q.set("group", grp);
    if (pId) q.set("partyId", pId);
    fetch(`/api/accounts/party-ledger?${q.toString()}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (!json?.success) {
          setPartySummaryState({ key: partySummaryKey, rows: [], error: "Could not load party ledger summary." });
          return;
        }
        setPartySummaryState({ key: partySummaryKey, rows: (json.data ?? []) as PartySummaryRow[], error: "" });
      })
      .catch(() => !cancelled && setPartySummaryState({ key: partySummaryKey, rows: [], error: "Could not load party ledger summary." }));
    return () => {
      cancelled = true;
    };
  }, [partySummaryKey]);

  const partySummaryRows = useMemo(() => {
    if (!partySummaryKey || partySummaryState.key !== partySummaryKey) return [];
    const q = activeReport.partySearch.trim().toLowerCase();
    const selectedPartyIds = new Set(parsedSelections.map((s) => s.id));
    const list = partySummaryState.rows.filter((r) => {
      if (activeReport.negativeOnly && r.closing >= 0) return false;
      if (activeReport.partyGroups.length > 0 && !activeReport.partyGroups.includes(r.partnerGroup)) return false;
      if (selectedPartyIds.size > 0 && !selectedPartyIds.has(r.partyId)) return false;
      if (!q) return true;
      return (
        r.code.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.partnerGroup.toLowerCase().includes(q) ||
        (r.phone ?? "").toLowerCase().includes(q)
      );
    });
    if (glSortCol) {
      return [...list].sort((a, b) => {
        const diff =
          glSortCol === "code" || glSortCol === "name"
            ? a[glSortCol].localeCompare(b[glSortCol])
            : a[glSortCol] - b[glSortCol];
        return glSortDir === "asc" ? diff : -diff;
      });
    }
    return list;
  }, [partySummaryKey, partySummaryState, activeReport.partySearch, activeReport.negativeOnly, activeReport.partyGroups, parsedSelections, glSortCol, glSortDir]);

  const partySummaryLoading = partySummaryKey !== "" && partySummaryState.key !== partySummaryKey;
  const partySummaryTotals = useMemo(
    () =>
      partySummaryRows.reduce(
        (acc, r) => ({
          opening: acc.opening + r.opening,
          debit: acc.debit + r.debit,
          credit: acc.credit + r.credit,
          closing: acc.closing + r.closing,
        }),
        { opening: 0, debit: 0, credit: 0, closing: 0 },
      ),
    [partySummaryRows],
  );

  // Party drill-down fetch (when clicking Closing on Customer or Supplier Summary)
  const partyDrillKey =
    drillTarget && drillTarget.kind !== "GL"
      ? `${drillTarget.kind}|${drillTarget.partyId}|${drillApplied.office}|${drillApplied.from}|${drillApplied.to}`
      : "";
  const [partyDrillState, setPartyDrillState] = useState<{
    key: string;
    opening: number;
    entries: LedgerRow[];
    closing: number;
  }>({ key: "", opening: 0, entries: [], closing: 0 });

  useEffect(() => {
    if (!partyDrillKey) return;
    let cancelled = false;
    const [kind, pId, off, fDate, tDate] = partyDrillKey.split("|");
    const q = new URLSearchParams({ type: kind, partyId: pId, office: off, fromDate: fDate, toDate: tDate });
    fetch(`/api/accounts/party-ledger?${q.toString()}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (cancelled || !json?.success) return;
        setPartyDrillState({
          key: partyDrillKey,
          opening: Number(json.data.opening ?? 0),
          entries: (json.data.entries ?? []) as LedgerRow[],
          closing: Number(json.data.closing ?? 0),
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [partyDrillKey]);

  const isGlSummaryView =
    activeReport.reportType === "Ledger" &&
    activeReport.ledgerType === "General Ledger" &&
    activeReport.accountIds.length === 0;

  // General Ledger Summary rows (Screenshot 4: Code | General Ledger | Opening | Debit | Credit | Closing)
  const glSummaryRows = useMemo<GlSummaryRow[]>(() => {
    if (!isGlSummaryView) return [];
    const byId = new Map<string, GlSummaryRow>();
    for (const acc of accounts) {
      if (acc.isGroup) continue;
      byId.set(acc.id, {
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        opening: openingForOffices(acc, activeReport.offices, offices),
        debit: 0,
        credit: 0,
        closing: 0,
      });
    }

    for (const v of vouchers) {
      if (v.status !== "POSTED" && v.status !== "APPROVED") continue;
      if (activeReport.offices.length > 0 && !activeReport.offices.includes(v.officeName)) continue;
      const day = (v.transactionDate || "").slice(0, 10);
      if (activeReport.toDate && day > activeReport.toDate) continue;
      const isBefore = Boolean(activeReport.fromDate && day < activeReport.fromDate);
      for (const l of v.lines) {
        let row = byId.get(l.accountId);
        if (!row) {
          row = {
            accountId: l.accountId,
            code: l.accountCode || "",
            name: l.accountName || "",
            opening: 0,
            debit: 0,
            credit: 0,
            closing: 0,
          };
          byId.set(l.accountId, row);
        }
        const d = Number(l.debit || 0);
        const c = Number(l.credit || 0);
        if (isBefore) {
          row.opening += d - c;
        } else {
          row.debit += d;
          row.credit += c;
        }
      }
    }

    const list = [...byId.values()]
      .map((r) => ({ ...r, closing: r.opening + r.debit - r.credit }))
      .filter(
        (r) =>
          Math.abs(r.opening) > 0.005 ||
          Math.abs(r.debit) > 0.005 ||
          Math.abs(r.credit) > 0.005 ||
          Math.abs(r.closing) > 0.005,
      );

    if (glSortCol) {
      list.sort((a, b) => {
        const diff =
          glSortCol === "code" || glSortCol === "name"
            ? a[glSortCol].localeCompare(b[glSortCol])
            : a[glSortCol] - b[glSortCol];
        return glSortDir === "asc" ? diff : -diff;
      });
    } else {
      list.sort((a, b) => a.code.localeCompare(b.code) || a.name.localeCompare(b.name));
    }
    return list;
  }, [isGlSummaryView, accounts, offices, vouchers, activeReport, glSortCol, glSortDir]);

  const glTotals = useMemo(
    () =>
      glSummaryRows.reduce(
        (acc, r) => ({
          opening: acc.opening + r.opening,
          debit: acc.debit + r.debit,
          credit: acc.credit + r.credit,
          closing: acc.closing + r.closing,
        }),
        { opening: 0, debit: 0, credit: 0, closing: 0 },
      ),
    [glSummaryRows],
  );

  const toggleGlSort = (col: "code" | "name" | "opening" | "debit" | "credit" | "closing") => {
    if (glSortCol === col) setGlSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setGlSortCol(col);
      setGlSortDir("asc");
    }
  };

  // Detailed ledger lines for the General Ledger Report modal (both GL accounts AND Customer/Supplier)
  const drillDetail = useMemo(() => {
    if (!drillTarget) return null;

    if (drillTarget.kind !== "GL") {
      const ready = partyDrillState.key === partyDrillKey;
      const opening = ready ? partyDrillState.opening : 0;
      const movements: GlDrillRow[] = ready
        ? partyDrillState.entries.map((e) => ({
            date: e.date,
            bankDate: "",
            office: e.officeName || "",
            transactionNo: e.voucherNumber,
            voucherId: e.voucherId ?? null,
            contraAccountName: e.contraAccountName || "N/A",
            narration: e.particulars,
            debit: e.debit,
            credit: e.credit,
            closingBalance: e.balance,
          }))
        : [];
      const allRows: GlDrillRow[] =
        Math.abs(opening) > 0.005
          ? [
              {
                date: drillApplied.from,
                bankDate: "",
                office: drillApplied.office === "ALL" ? "" : drillApplied.office,
                transactionNo: "N/A",
                contraAccountName: "N/A",
                narration: "Opening Balance",
                debit: opening >= 0 ? opening : 0,
                credit: opening < 0 ? Math.abs(opening) : 0,
                closingBalance: opening,
                isOpening: true,
              },
              ...movements,
            ]
          : movements;

      const periodDebit = movements.reduce((s, r) => s + r.debit, 0);
      const periodCredit = movements.reduce((s, r) => s + r.credit, 0);
      const q = drillSearch.trim().toLowerCase();
      const visibleRows = q
        ? allRows.filter(
            (r) =>
              r.isOpening ||
              r.transactionNo.toLowerCase().includes(q) ||
              r.contraAccountName.toLowerCase().includes(q) ||
              r.narration.toLowerCase().includes(q) ||
              r.office.toLowerCase().includes(q) ||
              fmtDmyDash(r.date).includes(q),
          )
        : allRows;

      return {
        loading: !ready,
        opening,
        rows: visibleRows,
        periodDebit,
        periodCredit,
        periodNet: periodDebit - periodCredit,
        closing: ready ? partyDrillState.closing : 0,
      };
    }

    const acc = accounts.find((a) => a.id === drillTarget.accountId);
    let opening = accountOpening(acc, drillApplied.office, offices);
    const txRows: Omit<GlDrillRow, "closingBalance">[] = [];
    const matchingVouchers = vouchers
      .filter((v) => v.status === "POSTED" || v.status === "APPROVED")
      .filter((v) => drillApplied.office === "ALL" || v.officeName === drillApplied.office)
      .sort((a, b) => (a.transactionDate || "").localeCompare(b.transactionDate || ""));

    for (const v of matchingVouchers) {
      const day = (v.transactionDate || "").slice(0, 10);
      if (drillApplied.to && day > drillApplied.to) continue;
      const contraNames = [
        ...new Set(
          v.lines
            .filter((x) => x.accountId !== drillTarget.accountId)
            .map((x) => (x.partnerName ? `${x.accountName} : ${x.partnerName}` : x.accountName))
            .filter(Boolean),
        ),
      ].join(", ");
      const isBankTx = /bank/i.test(v.transType || "") || /bank/i.test(acc?.name || "");
      for (const l of v.lines) {
        if (l.accountId !== drillTarget.accountId) continue;
        const d = Number(l.debit || 0);
        const c = Number(l.credit || 0);
        if (drillApplied.from && day < drillApplied.from) {
          opening += d - c;
        } else {
          txRows.push({
            date: day,
            bankDate: isBankTx ? fmtDmyDash(day) : "",
            office: v.officeName || "",
            transactionNo: v.voucherNumber,
            voucherId: v.id,
            contraAccountName: contraNames || "N/A",
            narration: l.narration || v.narration || "N/A",
            debit: d,
            credit: c,
          });
        }
      }
    }

    const openingRow: GlDrillRow = {
      date: drillApplied.from,
      bankDate: "",
      office: drillApplied.office === "ALL" ? "" : drillApplied.office,
      transactionNo: "N/A",
      contraAccountName: "N/A",
      narration: "Opening Balance",
      debit: opening >= 0 ? opening : 0,
      credit: opening < 0 ? Math.abs(opening) : 0,
      closingBalance: opening,
      isOpening: true,
    };

    let bal = opening;
    const movements: GlDrillRow[] = txRows.map((r) => {
      bal += r.debit - r.credit;
      return { ...r, closingBalance: bal };
    });

    const periodDebit = movements.reduce((s, r) => s + r.debit, 0);
    const periodCredit = movements.reduce((s, r) => s + r.credit, 0);
    const allRows = [openingRow, ...movements];
    const q = drillSearch.trim().toLowerCase();
    const visibleRows = q
      ? allRows.filter(
        (r) =>
          r.isOpening ||
          r.transactionNo.toLowerCase().includes(q) ||
          r.contraAccountName.toLowerCase().includes(q) ||
          r.narration.toLowerCase().includes(q) ||
          r.office.toLowerCase().includes(q) ||
          fmtDmyDash(r.date).includes(q),
      )
      : allRows;

    return {
      loading: false,
      opening,
      rows: visibleRows,
      periodDebit,
      periodCredit,
      periodNet: periodDebit - periodCredit,
      closing: bal,
    };
  }, [drillTarget, drillApplied, drillSearch, accounts, offices, vouchers, partyDrillKey, partyDrillState]);

  // Single-account / party ledger entries
  const { ledgerEntries, ledgerNote } = useMemo((): { ledgerEntries: LedgerRow[]; ledgerNote: string | null } => {
    const inPeriod = (d: string) => (!activeReport.fromDate || d >= activeReport.fromDate) && (!activeReport.toDate || d <= activeReport.toDate);
    const withBalance = (rows: Omit<LedgerRow, "balance">[], opening = 0) => {
      let bal = opening;
      return rows.map((r) => ({ ...r, balance: (bal += r.debit - r.credit) }));
    };
    const glRows = (accountId: string | undefined) => {
      const raw = getGeneralLedger(accountId, activeReport.fromDate, activeReport.toDate).filter(
        (r) => activeReport.offices.length === 0 || activeReport.offices.includes(r.officeName),
      );
      return raw.map((g) => ({
        date: g.date,
        voucherNumber: g.voucherNumber,
        particulars: g.narration || "General Journal Entry",
        detail: g.accountName,
        officeName: g.officeName,
        debit: g.debit,
        credit: g.credit,
        balance: g.runningBalance,
      }));
    };

    if (UNRECORDED_LEDGERS.has(activeReport.ledgerType)) {
      return { ledgerEntries: [], ledgerNote: `${activeReport.ledgerType} balances are not recorded in BridgeOne yet.` };
    }
    if (activeReport.ledgerType === "General Ledger") {
      if (parsedSelections.length === 0) return { ledgerEntries: glRows(undefined), ledgerNote: null };
      const combined = parsedSelections
        .filter((s) => s.kind === "GL")
        .flatMap((s) => glRows(s.id))
        .sort((a, b) => a.date.localeCompare(b.date));
      return { ledgerEntries: combined, ledgerNote: null };
    }
    if (parsedSelections.length === 0) {
      return { ledgerEntries: [], ledgerNote: `Select the ${activeReport.ledgerType.toLowerCase()} and press View.` };
    }

    switch (activeKind) {
      case "BANK": {
        const linkedBanks = parsedSelections
          .map((s) => bankAccounts.find((b) => b.id === s.id))
          .filter((b): b is NonNullable<typeof b> => Boolean(b?.glAccountId));
        if (linkedBanks.length === 0) {
          return { ledgerEntries: [], ledgerNote: "This bank account is not linked to a GL account. Link it under Finance & Banking." };
        }
        const combined = linkedBanks.flatMap((b) => glRows(b.glAccountId ?? undefined)).sort((a, b) => a.date.localeCompare(b.date));
        return { ledgerEntries: combined, ledgerNote: null };
      }
      case "SUPPLIER":
      case "CUSTOMER":
        if (partyLoading) return { ledgerEntries: [], ledgerNote: "Loading…" };
        if (partyError) return { ledgerEntries: [], ledgerNote: partyError };
        return { ledgerEntries: partyLedger?.entries ?? [], ledgerNote: null };
      case "PARTNER": {
        const partnerIds = new Set(parsedSelections.map((s) => s.id));
        const rows = loanPartners
          .filter((x) => partnerIds.has(x.id))
          .flatMap((lp) => {
            const day = (lp.createdAt || "").slice(0, 10);
            const repaid = Math.max(0, (lp.principalFacility || 0) - (lp.outstanding || 0));
            return inPeriod(day)
              ? [
                  { date: day, voucherNumber: lp.accountType, particulars: "Facility received", detail: lp.group, officeName: lp.officeName, debit: 0, credit: lp.principalFacility || 0 },
                  ...(repaid ? [{ date: day, voucherNumber: lp.accountType, particulars: "Repaid to date", detail: lp.group, officeName: lp.officeName, debit: repaid, credit: 0 }] : []),
                ]
              : [];
          });
        return { ledgerEntries: withBalance(rows), ledgerNote: null };
      }
      case "EMPLOYEE": {
        const empNames = new Set(parsedSelections.map((s) => s.id));
        const rows = advances
          .filter((a) => empNames.has(a.employeeName) && inPeriod((a.date || "").slice(0, 10)))
          .filter((a) => activeReport.offices.length === 0 || activeReport.offices.includes(a.officeName))
          .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
          .map((a) => ({
            date: (a.date || "").slice(0, 10),
            voucherNumber: a.code || a.advanceNumber,
            particulars: a.purpose || "Advance",
            detail: `Adjusted ${(a.settledAmount || 0).toLocaleString()}`,
            officeName: a.officeName,
            debit: a.approvedAmount || 0,
            credit: a.settledAmount || 0,
          }));
        return { ledgerEntries: withBalance(rows), ledgerNote: null };
      }
      default:
        return { ledgerEntries: [], ledgerNote: null };
    }
  }, [getGeneralLedger, activeReport, parsedSelections, activeKind, bankAccounts, partyLedger, partyLoading, partyError, loanPartners, advances]);

  const cashFlow = useMemo(() => {
    const cashIds = new Set(accounts.filter(isCashOrBank).map((a) => a.id));
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const officeOk = (name: string) => activeReport.offices.length === 0 || activeReport.offices.includes(name);
    let opening = accounts.filter(isCashOrBank).reduce((s2, a) => s2 + openingForOffices(a, activeReport.offices, offices), 0);
    const sections = { Operating: new Map<string, number>(), Investing: new Map<string, number>(), Financing: new Map<string, number>() };
    for (const v of vouchers) {
      if (v.status !== "POSTED" || !officeOk(v.officeName)) continue;
      const day = (v.transactionDate || "").slice(0, 10);
      const cashNet = v.lines.filter((l) => cashIds.has(l.accountId)).reduce((s2, l) => s2 + (l.debit || 0) - (l.credit || 0), 0);
      if (Math.abs(cashNet) < 0.005) continue;
      if (activeReport.fromDate && day < activeReport.fromDate) {
        opening += cashNet;
        continue;
      }
      if (activeReport.toDate && day > activeReport.toDate) continue;
      for (const l of v.lines) {
        if (cashIds.has(l.accountId)) continue;
        const acc = byId.get(l.accountId);
        const map = sections[cashFlowSection(acc)];
        const key = acc ? `${acc.code} - ${acc.name}` : l.accountName;
        map.set(key, (map.get(key) ?? 0) + (l.credit || 0) - (l.debit || 0));
      }
    }
    const list = (m: Map<string, number>) =>
      [...m.entries()]
        .filter(([, a]) => Math.abs(a) >= 0.005)
        .map(([name, amount]) => ({ name, amount }))
        .sort((a, b) => a.name.localeCompare(b.name));
    const out = (["Operating", "Investing", "Financing"] as const).map((k) => {
      const items = list(sections[k]);
      return { title: `Cash flow from ${k.toLowerCase()} activities`, items, total: items.reduce((s2, i) => s2 + i.amount, 0) };
    });
    const net = out.reduce((s2, x) => s2 + x.total, 0);
    return { opening, sections: out, net, closing: opening + net };
  }, [accounts, offices, vouchers, activeReport]);

  const totalDebit = useMemo(() => ledgerEntries.reduce((sum, r) => sum + r.debit, 0), [ledgerEntries]);
  const totalCredit = useMemo(() => ledgerEntries.reduce((sum, r) => sum + r.credit, 0), [ledgerEntries]);
  const tbData = useMemo(() => getTrialBalance(), [getTrialBalance]);
  const plData = useMemo(() => getProfitAndLoss(activeReport.fromDate, activeReport.toDate), [getProfitAndLoss, activeReport.fromDate, activeReport.toDate]);
  const bsData = useMemo(() => getBalanceSheet(), [getBalanceSheet]);

  const handleExportCSV = () => {
    let rows: string[] = [];
    if (isGlSummaryView) {
      rows = ["SL,Code,General Ledger,Opening,Debit,Credit,Closing"]
        .concat(
          glSummaryRows.map(
            (r, i) => `"${i + 1}","${r.code}","${r.name.replace(/"/g, '""')}",${r.opening.toFixed(2)},${r.debit.toFixed(2)},${r.credit.toFixed(2)},${r.closing.toFixed(2)}`,
          ),
        )
        .concat([`"","","Total",${glTotals.opening.toFixed(2)},${glTotals.debit.toFixed(2)},${glTotals.credit.toFixed(2)},${glTotals.closing.toFixed(2)}`]);
    } else if (isPartySummaryView) {
      const partyCol = activePartyKind === "CUSTOMER" ? "Customer" : "Supplier";
      rows = [`SL,Code,${partyCol},Partner Group,Opening,Debit,Credit,Closing`]
        .concat(
          partySummaryRows.map(
            (r, i) =>
              `"${i + 1}","${r.code}","${r.name.replace(/"/g, '""')}","${r.partnerGroup.replace(/"/g, '""')}",${r.opening.toFixed(2)},${r.debit.toFixed(2)},${r.credit.toFixed(2)},${r.closing.toFixed(2)}`,
          ),
        )
        .concat([
          `"","","","Total",${partySummaryTotals.opening.toFixed(2)},${partySummaryTotals.debit.toFixed(2)},${partySummaryTotals.credit.toFixed(2)},${partySummaryTotals.closing.toFixed(2)}`,
        ]);
    } else if (activeReport.reportType === "Ledger") {
      rows = ["Date,Voucher No,Particulars,Detail,Office,Debit,Credit,Balance"].concat(
        ledgerEntries.map(
          (g) => `"${g.date}","${g.voucherNumber}","${g.particulars.replace(/"/g, '""')}","${(g.detail ?? "").replace(/"/g, '""')}","${g.officeName ?? ""}",${g.debit},${g.credit},${g.balance}`,
        ),
      );
    } else if (activeReport.reportType === "Cash Flow") {
      rows = ["Section,Account,Amount", `"Opening cash & bank","",${cashFlow.opening}`]
        .concat(cashFlow.sections.flatMap((sec) => sec.items.map((i) => `"${sec.title}","${i.name}",${i.amount}`)))
        .concat([`"Closing cash & bank","",${cashFlow.closing}`]);
    } else if (activeReport.reportType === "Trial Balance") {
      rows = ["Code,Name,Type,Debit,Credit"].concat(
        tbData.rows.map((r) => `"${r.code}","${r.name}","${r.type}",${r.debit},${r.credit}`),
      );
    } else if (activeReport.reportType === "Income Statement") {
      rows = ["Class,Account,Amount"]
        .concat(plData.revenues.map((r) => `"Revenue","${r.name}",${r.amount}`))
        .concat(plData.expenses.map((e) => `"Expense","${e.name}",${e.amount}`));
    } else {
      rows = ["Category,Title,Amount"]
        .concat(bsData.assets.map((a) => `"Asset","${a.name}",${a.amount}`))
        .concat(bsData.liabilities.map((l) => `"Liability","${l.name}",${l.amount}`))
        .concat(bsData.equity.map((e) => `"Equity","${e.name}",${e.amount}`));
    }

    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${activeReport.reportType.toLowerCase().replace(/\s+/g, "_")}_${localToday()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const drillHeading = drillTarget
    ? drillTarget.kind === "CUSTOMER"
      ? `(Customer) ${drillTarget.name}`
      : drillTarget.kind === "SUPPLIER"
        ? `(Supplier) ${drillTarget.name}`
        : drillTarget.name
    : "";

  const exportDrillCsv = () => {
    if (!drillTarget || !drillDetail) return;
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const isGl = drillTarget.kind === "GL";
    const headers = isGl
      ? ["Date", "BankDate", "Office", "Transaction No", "Contra Account Name", "Remarks/Narration", "Debit", "Credit", "Closing Balance"]
      : ["Date", "Office", "Transaction No", "Contra Account Name", "Remarks/Narration", "Debit", "Credit", "Closing Balance"];
    const padCols = isGl ? ["", "", "", "", ""] : ["", "", "", ""];
    const lines = [
      [`Office : ${drillApplied.office}`, `General Ledger Of: ${drillHeading}`, `From: ${fmtDmySlash(drillApplied.from)}`, `To: ${fmtDmySlash(drillApplied.to)}`].map(esc).join(","),
      "",
      headers.map(esc).join(","),
      ...drillDetail.rows.map((r) =>
        (isGl
          ? [fmtDmyDash(r.date), r.bankDate, r.office, r.transactionNo, r.contraAccountName, r.narration, formatAmount(r.debit), formatAmount(r.credit), formatAmount(r.closingBalance)]
          : [fmtDmyDash(r.date), r.office, r.transactionNo, r.contraAccountName, r.narration, formatAmount(r.debit), formatAmount(r.credit), formatAmount(r.closingBalance)]
        )
          .map(esc)
          .join(","),
      ),
      [...padCols, "Total", formatAmount(drillDetail.periodDebit), formatAmount(drillDetail.periodCredit), ""].map(esc).join(","),
      [...padCols, "Balance (During the Period)", formatAmount(drillDetail.periodNet), "", ""].map(esc).join(","),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), {
      href: url,
      download: `general_ledger_${drillTarget.code}_${drillApplied.to}.csv`,
    });
    a.click();
    URL.revokeObjectURL(url);
  };

  const printDrillPdf = () => {
    if (!drillTarget || !drillDetail) return;
    const win = window.open("", "_blank", "width=1020,height=720");
    if (!win) return;
    const isGl = drillTarget.kind === "GL";
    const rowsHtml = drillDetail.rows
      .map(
        (r) => `<tr>
          <td>${escHtml(fmtDmyDash(r.date))}</td>
          ${isGl ? `<td>${escHtml(r.bankDate)}</td>` : ""}
          <td>${escHtml(r.office)}</td>
          <td>${escHtml(r.transactionNo)}</td>
          <td>${escHtml(r.contraAccountName)}</td>
          <td>${escHtml(r.narration)}</td>
          <td style="text-align:right">${escHtml(formatAmount(r.debit))}</td>
          <td style="text-align:right">${escHtml(formatAmount(r.credit))}</td>
          <td style="text-align:right">${escHtml(formatAmount(r.closingBalance))}</td>
        </tr>`,
      )
      .join("");
    win.document.write(`<!doctype html><html><head><title>General Ledger Report - ${escHtml(drillHeading)}</title>
      <style>
        ${LETTERHEAD_PRINT_CSS}
        @page { size: A4 landscape; }
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 12px; }
        .head { text-align: center; margin-bottom: 14px; }
        .head h1 { font-size: 15px; margin: 0 0 4px; }
        .head p { margin: 2px 0; color: #334155; font-size: 12px; }
        table { width: 100%; border-collapse: collapse; }
        th, td { border: 1px solid #dbe4f0; padding: 6px 8px; }
        th { background: #dbeafe; text-align: left; font-weight: 600; color: #1e293b; }
        tfoot td { background: #f8fafc; font-weight: 600; }
      </style>
    </head><body>
      ${letterheadHtml(`General Ledger Of: ${drillHeading}`, `From: ${fmtDmySlash(drillApplied.from)}  To: ${fmtDmySlash(drillApplied.to)}`, { officeName: drillApplied.office ? `Office: ${drillApplied.office}` : undefined })}
      <table>
        <thead>
          <tr>
            <th>Date</th>${isGl ? "<th>BankDate</th>" : ""}<th>Office</th><th>Transaction No</th><th>Contra Account Name</th><th>Remarks/Narration</th>
            <th style="text-align:right">Debit</th><th style="text-align:right">Credit</th><th style="text-align:right">Closing Balance</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
        <tfoot>
          <tr>
            <td colspan="${isGl ? 5 : 4}"></td>
            <td>Total</td>
            <td style="text-align:right">${escHtml(formatAmount(drillDetail.periodDebit))}</td>
            <td style="text-align:right">${escHtml(formatAmount(drillDetail.periodCredit))}</td>
            <td></td>
          </tr>
          <tr>
            <td colspan="${isGl ? 5 : 4}"></td>
            <td>Balance (During the Period)</td>
            <td style="text-align:right">${escHtml(formatAmount(drillDetail.periodNet))}</td>
            <td></td>
            <td></td>
          </tr>
        </tfoot>
      </table>
    </body></html>`);
    win.document.close();
    printWhenReady(win);
  };

  const glColumns = [
    { key: "code", label: "Code" },
    { key: "name", label: "General Ledger" },
    { key: "opening", label: "Opening" },
    { key: "debit", label: "Debit" },
    { key: "credit", label: "Credit" },
    { key: "closing", label: "Closing" },
  ] as const;

  const showGlCol = (key: string) => !hiddenGlCols.includes(key);

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas space-y-2.5 p-3 text-ink flex flex-col md:h-[calc(100dvh-3.5rem)] md:overflow-hidden print:block print:h-auto print:overflow-visible print:bg-white">
      {/* 1. Top Title Row (Screenshot 4) */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between print:hidden shrink-0">
        <h1 className="text-[15px] font-bold tracking-tight text-ink">Financial Report</h1>
        <div className="flex items-center gap-2">
          {perms.export && (
            <button type="button" onClick={handleExportCSV} className={outlineBtn}>
              <Download className="size-3.5 text-ink-muted" /> Excel
            </button>
          )}
          <button type="button" onClick={() => window.print()} className={outlineBtn}>
            <Printer className="size-3.5 text-ink-muted" /> Print
          </button>
        </div>
      </div>

      {/* 2. Collapsible Filter By Card (Screenshot 4) */}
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
            <span className="rounded bg-[#f1f5f9] dark:bg-control px-2 py-0.5 text-ink font-medium">
              Office: {selectedOffices.length === 0 ? "ALL" : selectedOffices.join(", ")}
            </span>
            <span className="rounded bg-[#f1f5f9] dark:bg-control px-2 py-0.5 text-ink font-medium">
              Ledger Type: {ledgerType}
            </span>
            {isPartyLedgerMode && selectedAccountIds.length > 0 && (
              <span className="rounded bg-[#f1f5f9] dark:bg-control px-2 py-0.5 text-ink font-medium">
                {ledgerType}: {selectedAccountIds.length} selected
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
          <div className="p-3 space-y-2.5">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
              <div>
                <label className={labelCls}>Report Type</label>
                <select value={reportType} onChange={(e) => setReportType(e.target.value)} className={fieldCls}>
                  {REPORT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className={labelCls}>Office</label>
                <FilterMultiSelect
                  options={offices.map((o) => ({ value: o.name, label: o.name }))}
                  value={selectedOffices}
                  onChange={setSelectedOffices}
                  placeholder="ALL"
                />
              </div>

              <div>
                <label className={labelCls}>
                  Ledger Type <span className="text-rose-600">*</span>
                </label>
                <select
                  value={ledgerType}
                  onChange={(e) => {
                    setLedgerType(e.target.value);
                    setSelectedPartyGroups([]);
                    setSelectedAccountIds([]);
                  }}
                  className={fieldCls}
                >
                  {LEDGER_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              {isPartyLedgerMode ? (
                <>
                  <div>
                    <label className={labelCls}>{ledgerType} Group</label>
                    <FilterMultiSelect
                      options={partyGroupOptions.map((g) => ({ value: g, label: g }))}
                      value={selectedPartyGroups}
                      onChange={(next) => {
                        setSelectedPartyGroups(next);
                        setSelectedAccountIds([]);
                      }}
                      disabled={reportType !== "Ledger"}
                      placeholder={`All ${ledgerType} Groups`}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>{ledgerType}</label>
                    <FilterMultiSelect
                      options={choiceOptions}
                      value={selectedAccountIds}
                      onChange={setSelectedAccountIds}
                      disabled={reportType !== "Ledger"}
                      placeholder={`All ${ledgerType}s`}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>From Date</label>
                    <DateInput value={fromDate} onChange={setFromDate} className={fieldCls} />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className={labelCls}>Chart Of Account</label>
                    <FilterMultiSelect
                      options={choiceOptions}
                      value={selectedAccountIds}
                      onChange={setSelectedAccountIds}
                      disabled={UNRECORDED_LEDGERS.has(ledgerType) || reportType !== "Ledger"}
                      placeholder={choicePlaceholder}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>From Date</label>
                    <DateInput value={fromDate} onChange={setFromDate} className={fieldCls} />
                  </div>

                  <div>
                    <label className={labelCls}>To Date</label>
                    <DateInput value={toDate} onChange={setToDate} className={fieldCls} />
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-end gap-4 text-xs">
              {isPartyLedgerMode && (
                <>
                  <div className="w-40">
                    <label className={labelCls}>To Date</label>
                    <DateInput value={toDate} onChange={setToDate} className={fieldCls} />
                  </div>
                  <div className="w-52">
                    <label className={labelCls}>Search</label>
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-faint" />
                      <input
                        type="text"
                        value={partySearch}
                        onChange={(e) => setPartySearch(e.target.value)}
                        placeholder="Search ..."
                        className={`${fieldCls} pl-8`}
                      />
                    </div>
                  </div>
                </>
              )}

              <label className="flex h-8 items-center gap-2 cursor-pointer select-none text-ink">
                <input
                  type="checkbox"
                  checked={officeWise}
                  onChange={(e) => setOfficeWise(e.target.checked)}
                  className="size-3.5 rounded border-line text-blue-600 focus:ring-blue-500"
                />
                <span>Office Wise</span>
              </label>

              <label className="flex h-8 items-center gap-2 cursor-pointer select-none text-ink">
                <input
                  type="checkbox"
                  checked={withoutDecimal}
                  onChange={(e) => setWithoutDecimal(e.target.checked)}
                  className="size-3.5 rounded border-line text-blue-600 focus:ring-blue-500"
                />
                <span>Without Decimal</span>
              </label>

              {isPartyLedgerMode && (
                <label className="flex h-8 items-center gap-2 cursor-pointer select-none text-ink">
                  <input
                    type="checkbox"
                    checked={negativeOnly}
                    onChange={(e) => setNegativeOnly(e.target.checked)}
                    className="size-3.5 rounded border-line text-blue-600 focus:ring-blue-500"
                  />
                  <span>Negative Amount</span>
                </label>
              )}

              <button
                type="button"
                onClick={handleView}
                className="h-8 px-5 rounded-md bg-[#1967d2] hover:bg-blue-700 text-white font-semibold text-xs transition shadow-2xs"
              >
                View
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 3. Report Output Card */}
      <div className="relative overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs flex-1 min-h-0 flex flex-col print:block">
        {colMenuOpen && isGlSummaryView && (
          <div className="absolute right-2 top-10 z-30 w-52 rounded-lg border border-line bg-surface p-2.5 shadow-xl text-xs print:hidden">
            <div className="mb-2 flex items-center justify-between border-b border-line pb-1.5">
              <label className="flex items-center gap-2 cursor-pointer font-semibold text-ink">
                <input
                  type="checkbox"
                  checked={hiddenGlCols.length === 0}
                  onChange={() =>
                    setHiddenGlCols(hiddenGlCols.length === 0 ? glColumns.map((c) => c.key) : [])
                  }
                  className="size-3.5 rounded border-line text-blue-600"
                />
                <span>Columns</span>
              </label>
              <button
                type="button"
                onClick={() => setHiddenGlCols([])}
                className="text-[11px] font-medium text-ink-muted hover:text-blue-600"
              >
                Reset
              </button>
            </div>
            <div className="space-y-0.5">
              {glColumns.map((c) => (
                <label key={c.key} className="flex items-center gap-2 py-1 cursor-pointer hover:bg-control rounded px-1">
                  <input
                    type="checkbox"
                    checked={showGlCol(c.key)}
                    onChange={() =>
                      setHiddenGlCols((prev) =>
                        prev.includes(c.key) ? prev.filter((k) => k !== c.key) : [...prev, c.key],
                      )
                    }
                    className="size-3.5 rounded border-line text-blue-600"
                  />
                  <span className="text-ink">{c.label}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {/* A1. GENERAL LEDGER SUMMARY TABLE (Screenshot 4) */}
        {isGlSummaryView && (
          <div className="flex-1 min-h-0 overflow-auto print:overflow-visible [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#edf3fb] dark:bg-blue-950/40 text-[12.5px] font-semibold text-slate-700 dark:text-blue-100 border-b border-line">
                  <th className="px-3 py-2.5 w-12 text-center border-r border-line/60">SL</th>
                  {showGlCol("code") && (
                    <th
                      onClick={() => toggleGlSort("code")}
                      className="px-3 py-2.5 w-36 text-left border-r border-line/60 cursor-pointer select-none hover:bg-blue-100/60"
                    >
                      <span className="inline-flex items-center gap-1">
                        Code
                        <ChevronsUpDown className={`size-3 ${glSortCol === "code" ? "text-blue-600" : "text-slate-400"}`} />
                      </span>
                    </th>
                  )}
                  {showGlCol("name") && (
                    <th
                      onClick={() => toggleGlSort("name")}
                      className="px-3 py-2.5 text-left border-r border-line/60 cursor-pointer select-none hover:bg-blue-100/60"
                    >
                      <span className="inline-flex items-center gap-1">
                        General Ledger
                        <ChevronsUpDown className={`size-3 ${glSortCol === "name" ? "text-blue-600" : "text-slate-400"}`} />
                      </span>
                    </th>
                  )}
                  {showGlCol("opening") && (
                    <th
                      onClick={() => toggleGlSort("opening")}
                      className="px-3 py-2.5 w-36 text-right border-r border-line/60 cursor-pointer select-none hover:bg-blue-100/60"
                    >
                      <span className="inline-flex items-center justify-end gap-1">
                        <ChevronsUpDown className={`size-3 ${glSortCol === "opening" ? "text-blue-600" : "text-slate-400"}`} />
                        Opening
                      </span>
                    </th>
                  )}
                  {showGlCol("debit") && (
                    <th
                      onClick={() => toggleGlSort("debit")}
                      className="px-3 py-2.5 w-36 text-right border-r border-line/60 cursor-pointer select-none hover:bg-blue-100/60"
                    >
                      <span className="inline-flex items-center justify-end gap-1">
                        <ChevronsUpDown className={`size-3 ${glSortCol === "debit" ? "text-blue-600" : "text-slate-400"}`} />
                        Debit
                      </span>
                    </th>
                  )}
                  {showGlCol("credit") && (
                    <th
                      onClick={() => toggleGlSort("credit")}
                      className="px-3 py-2.5 w-36 text-right border-r border-line/60 cursor-pointer select-none hover:bg-blue-100/60"
                    >
                      <span className="inline-flex items-center justify-end gap-1">
                        <ChevronsUpDown className={`size-3 ${glSortCol === "credit" ? "text-blue-600" : "text-slate-400"}`} />
                        Credit
                      </span>
                    </th>
                  )}
                  {showGlCol("closing") && (
                    <th
                      onClick={() => toggleGlSort("closing")}
                      className="px-3 py-2.5 w-40 text-right border-r border-line/60 cursor-pointer select-none hover:bg-blue-100/60"
                    >
                      <span className="inline-flex items-center justify-end gap-1">
                        <ChevronsUpDown className={`size-3 ${glSortCol === "closing" ? "text-blue-600" : "text-slate-400"}`} />
                        Closing
                      </span>
                    </th>
                  )}
                  <th className="px-2 py-2.5 w-9 text-center print:hidden">
                    <button
                      type="button"
                      onClick={() => setColMenuOpen((o) => !o)}
                      title="Toggle Columns"
                      className="inline-flex size-6 items-center justify-center rounded text-blue-600 hover:bg-blue-100/70"
                    >
                      <Columns3 className="size-3.5" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60 text-ink">
                {glSummaryRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-14 text-center text-ink-faint">
                      <Inbox className="size-6 mx-auto mb-1 text-slate-300" />
                      No general ledger balances found for the selected period.
                    </td>
                  </tr>
                ) : (
                  glSummaryRows.map((row, idx) => (
                    <tr key={row.accountId} className="hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                      <td className="px-3 py-2 text-center text-ink-muted border-r border-line/40">{idx + 1}</td>
                      {showGlCol("code") && (
                        <td className="px-3 py-2 font-mono text-ink-muted border-r border-line/40 whitespace-nowrap">
                          {row.code}
                        </td>
                      )}
                      {showGlCol("name") && (
                        <td className="px-3 py-2 text-ink border-r border-line/40">{row.name}</td>
                      )}
                      {showGlCol("opening") && (
                        <td className="px-3 py-2 text-right font-mono text-ink border-r border-line/40 whitespace-nowrap tabular-nums">
                          {formatAmount(row.opening)}
                        </td>
                      )}
                      {showGlCol("debit") && (
                        <td className="px-3 py-2 text-right font-mono text-ink border-r border-line/40 whitespace-nowrap tabular-nums">
                          {formatAmount(row.debit)}
                        </td>
                      )}
                      {showGlCol("credit") && (
                        <td className="px-3 py-2 text-right font-mono text-ink border-r border-line/40 whitespace-nowrap tabular-nums">
                          {formatAmount(row.credit)}
                        </td>
                      )}
                      {showGlCol("closing") && (
                        <td className="px-3 py-2 text-right font-mono border-r border-line/40 whitespace-nowrap tabular-nums">
                          <button
                            type="button"
                            onClick={() => openDrillModal(row)}
                            title="View General Ledger Report"
                            className="font-medium text-ink underline decoration-slate-500/80 underline-offset-2 hover:text-blue-600 hover:decoration-blue-600 cursor-pointer"
                          >
                            {formatAmount(row.closing)}
                          </button>
                        </td>
                      )}
                      <td className="print:hidden" />
                    </tr>
                  ))
                )}
              </tbody>
              {glSummaryRows.length > 0 && (
                <tfoot className="sticky bottom-0 z-10">
                  <tr className="border-t-2 border-line bg-surface font-bold text-ink">
                    <td className="px-3 py-2.5 border-r border-line/40" />
                    {showGlCol("code") && <td className="px-3 py-2.5 border-r border-line/40" />}
                    {showGlCol("name") && <td className="px-3 py-2.5 border-r border-line/40">Total</td>}
                    {showGlCol("opening") && (
                      <td className="px-3 py-2.5 text-right font-mono border-r border-line/40 tabular-nums">
                        {formatAmount(glTotals.opening)}
                      </td>
                    )}
                    {showGlCol("debit") && (
                      <td className="px-3 py-2.5 text-right font-mono border-r border-line/40 tabular-nums">
                        {formatAmount(glTotals.debit)}
                      </td>
                    )}
                    {showGlCol("credit") && (
                      <td className="px-3 py-2.5 text-right font-mono border-r border-line/40 tabular-nums">
                        {formatAmount(glTotals.credit)}
                      </td>
                    )}
                    {showGlCol("closing") && (
                      <td className="px-3 py-2.5 text-right font-mono border-r border-line/40 tabular-nums">
                        {formatAmount(glTotals.closing)}
                      </td>
                    )}
                    <td className="print:hidden" />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {/* A1b. CUSTOMER / SUPPLIER SUMMARY TABLE (Screenshot 1) */}
        {isPartySummaryView && (
          <div className="flex-1 min-h-0 overflow-auto print:overflow-visible [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#edf3fb] dark:bg-blue-950/40 text-[12.5px] font-semibold text-slate-700 dark:text-blue-100 border-b border-line">
                  <th className="px-3 py-2.5 w-12 text-center border-r border-line/60">SL</th>
                  <th
                    onClick={() => toggleGlSort("code")}
                    className="px-3 py-2.5 w-36 text-left border-r border-line/60 cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center gap-1">
                      Code
                      <ChevronsUpDown className={`size-3 ${glSortCol === "code" ? "text-blue-600" : "text-slate-400"}`} />
                    </span>
                  </th>
                  <th
                    onClick={() => toggleGlSort("name")}
                    className="px-3 py-2.5 text-left border-r border-line/60 cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center gap-1">
                      {activePartyKind === "CUSTOMER" ? "Customer" : "Supplier"}
                      <ChevronsUpDown className={`size-3 ${glSortCol === "name" ? "text-blue-600" : "text-slate-400"}`} />
                    </span>
                  </th>
                  <th className="px-3 py-2.5 w-44 text-left border-r border-line/60">Partner Group</th>
                  <th
                    onClick={() => toggleGlSort("opening")}
                    className="px-3 py-2.5 w-36 text-right border-r border-line/60 cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center justify-end gap-1">
                      <ChevronsUpDown className={`size-3 ${glSortCol === "opening" ? "text-blue-600" : "text-slate-400"}`} />
                      Opening
                    </span>
                  </th>
                  <th
                    onClick={() => toggleGlSort("debit")}
                    className="px-3 py-2.5 w-36 text-right border-r border-line/60 cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center justify-end gap-1">
                      <ChevronsUpDown className={`size-3 ${glSortCol === "debit" ? "text-blue-600" : "text-slate-400"}`} />
                      Debit
                    </span>
                  </th>
                  <th
                    onClick={() => toggleGlSort("credit")}
                    className="px-3 py-2.5 w-36 text-right border-r border-line/60 cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center justify-end gap-1">
                      <ChevronsUpDown className={`size-3 ${glSortCol === "credit" ? "text-blue-600" : "text-slate-400"}`} />
                      Credit
                    </span>
                  </th>
                  <th
                    onClick={() => toggleGlSort("closing")}
                    className="px-3 py-2.5 w-40 text-right border-r border-line/60 cursor-pointer select-none hover:bg-blue-100/60"
                  >
                    <span className="inline-flex items-center justify-end gap-1">
                      <ChevronsUpDown className={`size-3 ${glSortCol === "closing" ? "text-blue-600" : "text-slate-400"}`} />
                      Closing
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60 text-ink">
                {partySummaryLoading ? (
                  <tr>
                    <td colSpan={8} className="py-14 text-center text-ink-muted">
                      Loading {activePartyKind.toLowerCase()} ledger…
                    </td>
                  </tr>
                ) : partySummaryRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-14 text-center text-ink-faint">
                      <Inbox className="size-6 mx-auto mb-1 text-slate-300" />
                      No {activePartyKind.toLowerCase()} ledger balances found for the selected filters.
                    </td>
                  </tr>
                ) : (
                  partySummaryRows.map((row, idx) => (
                    <tr key={row.partyId} className="hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                      <td className="px-3 py-2 text-center text-ink-muted border-r border-line/40">{idx + 1}</td>
                      <td className="px-3 py-2 font-mono text-ink-muted border-r border-line/40 whitespace-nowrap">
                        {row.code}
                      </td>
                      <td className="px-3 py-2 text-ink border-r border-line/40">{row.name}</td>
                      <td className="px-3 py-2 text-ink-muted border-r border-line/40">{row.partnerGroup}</td>
                      <td className="px-3 py-2 text-right font-mono text-ink border-r border-line/40 whitespace-nowrap tabular-nums">
                        {formatAmount(row.opening)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-ink border-r border-line/40 whitespace-nowrap tabular-nums">
                        {formatAmount(row.debit)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-ink border-r border-line/40 whitespace-nowrap tabular-nums">
                        {formatAmount(row.credit)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono border-r border-line/40 whitespace-nowrap tabular-nums">
                        <button
                          type="button"
                          onClick={() => openPartyDrillModal(activePartyKind, row)}
                          title={`View ${activePartyKind === "CUSTOMER" ? "Customer" : "Supplier"} Ledger Report`}
                          className="font-medium text-ink underline decoration-slate-500/80 underline-offset-2 hover:text-blue-600 hover:decoration-blue-600 cursor-pointer"
                        >
                          {formatAmount(row.closing)}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {partySummaryRows.length > 0 && (
                <tfoot className="sticky bottom-0 z-10">
                  <tr className="border-t-2 border-line bg-surface font-bold text-ink">
                    <td colSpan={3} className="px-3 py-2.5 border-r border-line/40" />
                    <td className="px-3 py-2.5 border-r border-line/40">Total</td>
                    <td className="px-3 py-2.5 text-right font-mono border-r border-line/40 tabular-nums">
                      {formatAmount(partySummaryTotals.opening)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono border-r border-line/40 tabular-nums">
                      {formatAmount(partySummaryTotals.debit)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono border-r border-line/40 tabular-nums">
                      {formatAmount(partySummaryTotals.credit)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono border-r border-line/40 tabular-nums">
                      {formatAmount(partySummaryTotals.closing)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {/* A2. SINGLE-ACCOUNT OR PARTY LEDGER TABLE */}
        {activeReport.reportType === "Ledger" && !isGlSummaryView && !isPartySummaryView && (
          <div className="flex-1 min-h-0 overflow-auto print:overflow-visible [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-[12.5px] font-semibold text-slate-700 dark:text-blue-100">
                  <th className="px-2.5 py-2.5 text-center w-12 border-r border-line/60">SL</th>
                  <th className="px-3 py-2.5 border-r border-line/60 w-28">Date</th>
                  <th className="px-3 py-2.5 border-r border-line/60 w-36">Voucher No</th>
                  <th className="px-3 py-2.5 border-r border-line/60">Particulars / Narration</th>
                  {activeReport.officeWise && <th className="px-3 py-2.5 border-r border-line/60 w-36">Office</th>}
                  <th className="px-3 py-2.5 text-right border-r border-line/60 w-32">Debit</th>
                  <th className="px-3 py-2.5 text-right border-r border-line/60 w-32">Credit</th>
                  <th className="px-3 py-2.5 text-right w-36">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {partyLedger && partyLedger.opening !== 0 && (
                  <tr className="bg-canvas/70">
                    <td colSpan={activeReport.officeWise ? 7 : 6} className="px-3 py-2 text-right text-xs font-semibold text-ink-muted">
                      Opening Balance
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-ink whitespace-nowrap">
                      {formatAmount(partyLedger.opening)}
                    </td>
                  </tr>
                )}
                {ledgerEntries.length === 0 ? (
                  <tr>
                    <td colSpan={activeReport.officeWise ? 8 : 7} className="py-14 text-center text-ink-faint">
                      <Inbox className="size-6 mx-auto mb-1 text-slate-300" />
                      <span>{ledgerNote ?? "No transaction records found for the selected period."}</span>
                    </td>
                  </tr>
                ) : (
                  ledgerEntries.map((entry, idx) => (
                    <tr key={idx} className="hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                      <td className="px-2.5 py-2 text-center text-ink-muted border-r border-line/40">{idx + 1}</td>
                      <td className="px-3 py-2 text-ink-muted border-r border-line/40 whitespace-nowrap">{fmtDmyDash(entry.date)}</td>
                      <td className="px-3 py-2 font-mono font-medium text-[#1967d2] dark:text-blue-400 border-r border-line/40 whitespace-nowrap">
                        {entry.voucherNumber}
                      </td>
                      <td className="px-3 py-2 border-r border-line/40">
                        <div className="font-medium text-ink">{entry.particulars}</div>
                        {entry.detail && <div className="text-[11px] text-ink-faint font-mono">{entry.detail}</div>}
                      </td>
                      {activeReport.officeWise && (
                        <td className="px-3 py-2 text-ink-muted border-r border-line/40">{entry.officeName}</td>
                      )}
                      <td className="px-3 py-2 text-right font-mono text-ink border-r border-line/40 whitespace-nowrap tabular-nums">
                        {entry.debit > 0 ? formatAmount(entry.debit) : "0.00"}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-ink border-r border-line/40 whitespace-nowrap tabular-nums">
                        {entry.credit > 0 ? formatAmount(entry.credit) : "0.00"}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold text-ink whitespace-nowrap tabular-nums">
                        {formatAmount(entry.balance)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {ledgerEntries.length > 0 && (
                <tfoot className="sticky bottom-0 z-10">
                  <tr className="bg-surface font-bold border-t-2 border-line text-ink">
                    <td colSpan={activeReport.officeWise ? 5 : 4} className="px-3 py-2.5 text-right border-r border-line/40">
                      Total
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono border-r border-line/40 tabular-nums">
                      {formatAmount(totalDebit)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono border-r border-line/40 tabular-nums">
                      {formatAmount(totalCredit)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatAmount(totalDebit - totalCredit)}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {/* B. TRIAL BALANCE */}
        {activeReport.reportType === "Trial Balance" && (
          <div className="flex-1 min-h-0 overflow-auto print:overflow-visible [&_thead]:sticky [&_thead]:top-0 [&_thead]:z-10">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-[12.5px] font-semibold text-slate-700 dark:text-blue-100">
                  <th className="px-3 py-2.5 w-32 border-r border-line/60">Account Code</th>
                  <th className="px-3 py-2.5 border-r border-line/60">Account Head</th>
                  <th className="px-3 py-2.5 border-r border-line/60 w-36">Classification</th>
                  <th className="px-3 py-2.5 text-right border-r border-line/60 w-36">Debit</th>
                  <th className="px-3 py-2.5 text-right w-36">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {tbData.rows.map((row) => (
                  <tr key={row.code} className="hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2 font-mono text-[#1967d2] dark:text-blue-400 font-semibold border-r border-line/40">
                      {row.code}
                    </td>
                    <td className="px-3 py-2 font-medium text-ink border-r border-line/40">{row.name}</td>
                    <td className="px-3 py-2 text-ink-muted border-r border-line/40">{row.type}</td>
                    <td className="px-3 py-2 text-right font-mono text-ink border-r border-line/40 tabular-nums">
                      {row.debit > 0 ? formatAmount(row.debit) : "0.00"}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-ink tabular-nums">
                      {row.credit > 0 ? formatAmount(row.credit) : "0.00"}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="sticky bottom-0 z-10">
                <tr className="bg-surface font-bold border-t-2 border-line text-ink">
                  <td colSpan={3} className="px-3 py-2.5 text-right border-r border-line/40">
                    Total
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono border-r border-line/40 tabular-nums">
                    {formatAmount(tbData.totalDebit)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                    {formatAmount(tbData.totalCredit)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {/* C. PROFIT & LOSS / BALANCE SHEET */}
        {(activeReport.reportType === "Income Statement" || activeReport.reportType === "Balance Sheet") && (
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4 overflow-auto">
            <div className="border border-line rounded-lg p-3.5 bg-canvas/40">
              <h4 className="font-bold text-xs text-ink border-b border-line pb-2 mb-2">
                {activeReport.reportType === "Income Statement" ? "Operating Revenues" : "Assets"}
              </h4>
              <div className="space-y-1.5 text-xs">
                {(activeReport.reportType === "Income Statement" ? plData.revenues : bsData.assets).map((item, i) => (
                  <div key={i} className="flex justify-between py-1 border-b border-line/60">
                    <span className="text-ink-muted">{item.name}</span>
                    <span className="font-mono font-semibold text-ink tabular-nums">{formatAmount(item.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="border border-line rounded-lg p-3.5 bg-canvas/40">
              <h4 className="font-bold text-xs text-ink border-b border-line pb-2 mb-2">
                {activeReport.reportType === "Income Statement" ? "Operating Expenses" : "Liabilities & Equity"}
              </h4>
              <div className="space-y-1.5 text-xs">
                {(activeReport.reportType === "Income Statement" ? plData.expenses : [...bsData.liabilities, ...bsData.equity]).map((item, i) => (
                  <div key={i} className="flex justify-between py-1 border-b border-line/60">
                    <span className="text-ink-muted">{item.name}</span>
                    <span className="font-mono font-semibold text-ink tabular-nums">{formatAmount(item.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* D. CASH FLOW */}
        {activeReport.reportType === "Cash Flow" && (
          <div className="p-4 overflow-auto text-xs space-y-3">
            <div className="flex justify-between font-semibold text-ink border-b border-line pb-2">
              <span>Opening cash &amp; bank balance</span>
              <span className="font-mono tabular-nums">{formatAmount(cashFlow.opening)}</span>
            </div>
            {cashFlow.sections.map((sec) => (
              <div key={sec.title}>
                <h4 className="font-bold text-ink mb-1">{sec.title}</h4>
                {sec.items.length === 0 ? (
                  <p className="py-1 text-ink-faint">No movements.</p>
                ) : (
                  sec.items.map((i) => (
                    <div key={i.name} className="flex justify-between py-1 border-b border-line/60">
                      <span className="text-ink-muted">{i.name}</span>
                      <span className={`font-mono font-semibold tabular-nums ${i.amount < 0 ? "text-rose-600 dark:text-rose-400" : "text-ink"}`}>
                        {formatAmount(i.amount)}
                      </span>
                    </div>
                  ))
                )}
                <div className="flex justify-between py-1 font-semibold text-ink">
                  <span>Net {sec.title.toLowerCase()}</span>
                  <span className="font-mono tabular-nums">{formatAmount(sec.total)}</span>
                </div>
              </div>
            ))}
            <div className="flex justify-between font-bold text-ink border-t-2 border-line pt-2">
              <span>Closing cash &amp; bank balance</span>
              <span className="font-mono tabular-nums">{formatAmount(cashFlow.closing)}</span>
            </div>
          </div>
        )}
      </div>

      {/* DRILL-DOWN MODAL: General Ledger Report (GL, Customer & Supplier — Screenshot 2) */}
      {drillTarget && drillDetail && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="gl-drill-title"
          onClick={() => setDrillTarget(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-5 backdrop-blur-[1px] print:hidden"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[95vw] xl:max-w-7xl max-h-[90vh] flex flex-col rounded-xl border border-line/80 bg-surface shadow-2xl overflow-hidden"
          >
            {/* Title Header */}
            <div className="flex items-center justify-between border-b border-line/70 px-5 py-3.5 shrink-0">
              <h2 id="gl-drill-title" className="text-base font-bold text-ink">
                General Ledger Report
              </h2>
              <button
                type="button"
                onClick={() => setDrillTarget(null)}
                aria-label="Close General Ledger Report"
                className="inline-flex size-7 items-center justify-center rounded-md text-ink-muted hover:bg-control hover:text-ink"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 min-h-0 overflow-auto px-5 py-3.5 space-y-3 text-xs">
              {/* Centered Office & Account/Party heading + Right Search / EXCEL / Print */}
              <div className="grid grid-cols-1 lg:grid-cols-3 items-center gap-2">
                <div className="hidden lg:block" />
                <div className="text-center">
                  <div className="text-sm font-semibold text-ink">Office : {drillApplied.office}</div>
                  <div className="text-sm font-semibold text-ink">General Ledger Of: {drillHeading}</div>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <div className="relative w-48">
                    <input
                      type="text"
                      value={drillSearch}
                      onChange={(e) => setDrillSearch(e.target.value)}
                      placeholder="Search ..."
                      className="h-8 w-full rounded-md border border-line bg-surface pl-3 pr-8 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                    <Search className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted" />
                  </div>
                  {perms.export && (
                    <button
                      type="button"
                      onClick={exportDrillCsv}
                      className="h-8 px-3 rounded border border-blue-300 bg-surface hover:bg-blue-50 text-xs font-semibold text-[#1967d2] transition"
                    >
                      EXCEL
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={printDrillPdf}
                    title="Print General Ledger Report"
                    className="inline-flex size-8 items-center justify-center rounded-full bg-control hover:bg-blue-100 text-ink transition"
                  >
                    <Printer className="size-4" />
                  </button>
                </div>
              </div>

              {/* Inline Filter Row (Office / From / To / View) */}
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-ink-muted">Office :</span>
                  <select
                    value={drillOffice}
                    onChange={(e) => setDrillOffice(e.target.value)}
                    className="h-7 min-w-[140px] rounded border border-line bg-surface px-2 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500"
                  >
                    <option value="ALL">ALL</option>
                    {offices.map((o) => (
                      <option key={o.id} value={o.name}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-ink-muted">From:</span>
                  <DateInput
                    value={drillFrom}
                    onChange={setDrillFrom}
                    className="h-7 w-36 rounded border border-line bg-surface px-2 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-ink-muted">To:</span>
                  <DateInput
                    value={drillTo}
                    onChange={setDrillTo}
                    className="h-7 w-36 rounded border border-line bg-surface px-2 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setDrillApplied({ office: drillOffice, from: drillFrom, to: drillTo })}
                  className="h-7 px-3.5 rounded border border-blue-500 bg-surface hover:bg-blue-50 text-xs font-semibold text-[#1967d2] transition"
                >
                  View
                </button>
              </div>

              {/* General Ledger Report Table (Screenshot 2: clickable Transaction No opens Account Journal Details) */}
              <div className="overflow-x-auto rounded border border-line/80 max-h-[54vh]">
                <table className="w-full border-collapse text-xs">
                  <thead className="sticky top-0 z-10">
                    <tr className="bg-[#cfe5ff] dark:bg-blue-950/60 border-b border-line text-[12px] font-semibold text-slate-800 dark:text-blue-100">
                      <th className="px-2.5 py-2 text-left border-r border-line/60 whitespace-nowrap w-24">Date</th>
                      {drillTarget.kind === "GL" && (
                        <th className="px-2.5 py-2 text-left border-r border-line/60 whitespace-nowrap w-24">BankDate</th>
                      )}
                      <th className="px-2.5 py-2 text-left border-r border-line/60 whitespace-nowrap w-36">Office</th>
                      <th className="px-2.5 py-2 text-left border-r border-line/60 whitespace-nowrap w-40">Transaction No</th>
                      <th className="px-2.5 py-2 text-left border-r border-line/60 whitespace-nowrap min-w-[180px]">Contra Account Name</th>
                      <th className="px-2.5 py-2 text-left border-r border-line/60 min-w-[240px]">Remarks/Narration</th>
                      <th className="px-2.5 py-2 text-right border-r border-line/60 whitespace-nowrap w-28">Debit</th>
                      <th className="px-2.5 py-2 text-right border-r border-line/60 whitespace-nowrap w-28">Credit</th>
                      <th className="px-2.5 py-2 text-right whitespace-nowrap w-32">Closing Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {drillDetail.loading ? (
                      <tr>
                        <td colSpan={drillTarget.kind === "GL" ? 9 : 8} className="py-10 text-center text-ink-muted">
                          Loading transactions…
                        </td>
                      </tr>
                    ) : drillDetail.rows.length === 0 ? (
                      <tr>
                        <td colSpan={drillTarget.kind === "GL" ? 9 : 8} className="py-10 text-center text-ink-faint">
                          No transactions found in this period.
                        </td>
                      </tr>
                    ) : (
                      drillDetail.rows.map((r, i) => {
                        const hasVoucher =
                          !r.isOpening &&
                          r.transactionNo !== "N/A" &&
                          Boolean(
                            (r.voucherId && vouchers.some((v) => v.id === r.voucherId)) ||
                              vouchers.some((v) => v.voucherNumber === r.transactionNo),
                          );
                        return (
                          <tr key={`${r.transactionNo}-${i}`} className="hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                            <td className="px-2.5 py-2 border-r border-line/40 whitespace-nowrap tabular-nums">
                              {fmtDmyDash(r.date)}
                            </td>
                            {drillTarget.kind === "GL" && (
                              <td className="px-2.5 py-2 border-r border-line/40 whitespace-nowrap text-ink-muted">
                                {r.bankDate}
                              </td>
                            )}
                            <td className="px-2.5 py-2 border-r border-line/40 whitespace-nowrap text-ink-muted">
                              {r.office}
                            </td>
                            <td className="px-2.5 py-2 border-r border-line/40 whitespace-nowrap font-mono">
                              {hasVoucher ? (
                                <button
                                  type="button"
                                  onClick={() => openVoucherDetails(r.transactionNo, r.voucherId)}
                                  className="text-[#1967d2] dark:text-blue-400 underline decoration-[#1967d2]/70 underline-offset-2 hover:text-blue-800 cursor-pointer"
                                >
                                  {r.transactionNo}
                                </button>
                              ) : (
                                <span className="text-ink">{r.transactionNo}</span>
                              )}
                            </td>
                            <td className="px-2.5 py-2 border-r border-line/40 text-ink">
                              {r.contraAccountName}
                            </td>
                            <td className="px-2.5 py-2 border-r border-line/40 text-ink">
                              {r.narration}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono border-r border-line/40 whitespace-nowrap tabular-nums">
                              {formatAmount(r.debit)}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono border-r border-line/40 whitespace-nowrap tabular-nums">
                              {formatAmount(r.credit)}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono whitespace-nowrap tabular-nums">
                              {formatAmount(r.closingBalance)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-line bg-surface font-semibold text-ink">
                      <td colSpan={drillTarget.kind === "GL" ? 5 : 4} className="px-2.5 py-2 border-r border-line/40" />
                      <td className="px-2.5 py-2 border-r border-line/40">Total</td>
                      <td className="px-2.5 py-2 text-right font-mono border-r border-line/40 tabular-nums">
                        {formatAmount(drillDetail.periodDebit)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono border-r border-line/40 tabular-nums">
                        {formatAmount(drillDetail.periodCredit)}
                      </td>
                      <td className="px-2.5 py-2" />
                    </tr>
                    <tr className="border-t border-line bg-surface font-semibold text-ink">
                      <td colSpan={drillTarget.kind === "GL" ? 5 : 4} className="px-2.5 py-2 border-r border-line/40" />
                      <td className="px-2.5 py-2 border-r border-line/40">Balance (During the Period)</td>
                      <td className="px-2.5 py-2 text-right font-mono border-r border-line/40 tabular-nums">
                        {formatAmount(drillDetail.periodNet)}
                      </td>
                      <td className="px-2.5 py-2 border-r border-line/40" />
                      <td className="px-2.5 py-2" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Bottom-right CLOSE button */}
            <div className="flex items-center justify-end border-t border-line/70 px-5 py-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setDrillTarget(null)}
                className="px-3 py-1 text-xs font-bold uppercase tracking-wide text-[#1967d2] hover:bg-blue-50 rounded transition"
              >
                CLOSE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* NESTED MODAL: Account Journal Details (Screenshot 3) */}
      {detailVoucher && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="voucher-detail-title"
          onClick={() => setDetailVoucher(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px] print:hidden"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[85vh] flex flex-col rounded-xl border border-line/80 bg-surface shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between border-b border-line/70 px-5 py-3.5 shrink-0">
              <h3 id="voucher-detail-title" className="text-base font-bold text-ink">
                Account Journal Details
              </h3>
              <button
                type="button"
                onClick={() => setDetailVoucher(null)}
                aria-label="Close Account Journal Details"
                className="inline-flex size-7 items-center justify-center rounded-md text-ink-muted hover:bg-control hover:text-ink"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-auto px-5 py-4 space-y-4 text-xs">
              <div className="leading-6 text-ink">
                <span className="font-bold">Voucher No :</span> {detailVoucher.voucherNumber}
                <span className="mx-3 font-bold">Voucher Date (New) :</span>
                {fmtDmyDash(detailVoucher.transactionDate)}
                <span className="mx-3 font-bold">Voucher Type :</span>
                {transTypeLabel(detailVoucher.transType, detailVoucher.journalType)}
                <span className="mx-3 font-bold">Office Name :</span>
                {detailVoucher.officeName || "—"}
                <span className="mx-3 font-bold">Narration :</span>
                {detailVoucher.narration || "—"}
                <span className="mx-3 font-bold">Created By :</span>
                {detailVoucher.createdBy || detailVoucher.preparedBy || "—"}
              </div>

              <div className="overflow-x-auto rounded border border-line/80">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#cfe5ff] dark:bg-blue-950/60 border-b border-line text-[12px] font-semibold text-slate-800 dark:text-blue-100">
                      <th className="px-3 py-2 text-left border-r border-line/60 w-36">Chart Of Account No</th>
                      <th className="px-3 py-2 text-left border-r border-line/60">Chart Of Account Name</th>
                      <th className="px-3 py-2 text-left border-r border-line/60 w-44">Remarks</th>
                      <th className="px-3 py-2 text-right border-r border-line/60 w-32">Debit</th>
                      <th className="px-3 py-2 text-right w-32">Credit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {detailVoucher.lines.map((l, idx) => (
                      <tr key={l.id ?? idx} className="hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                        <td className="px-3 py-2 font-mono text-ink-muted border-r border-line/40">{l.accountCode}</td>
                        <td className="px-3 py-2 text-ink border-r border-line/40">
                          {l.partnerName ? `${l.accountName} : ${l.partnerName}` : l.accountName}
                        </td>
                        <td className="px-3 py-2 text-ink-muted border-r border-line/40">{l.narration || ""}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-line/40">
                          {l.debit > 0 ? formatAmount(l.debit) : ""}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {l.credit > 0 ? formatAmount(l.credit) : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-line bg-surface font-bold text-ink">
                      <td colSpan={3} className="px-3 py-2 border-r border-line/40">
                        Total:
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums border-r border-line/40">
                        {formatAmount(detailVoucher.totalDebit)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {formatAmount(detailVoucher.totalCredit)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            <div className="flex items-center justify-end border-t border-line/70 px-5 py-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setDetailVoucher(null)}
                className="px-3 py-1 text-xs font-bold uppercase tracking-wide text-rose-600 hover:bg-rose-50 rounded transition"
              >
                CLOSE
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
