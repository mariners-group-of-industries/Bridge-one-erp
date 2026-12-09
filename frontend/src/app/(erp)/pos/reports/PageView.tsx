"use client";

import { useState } from "react";
import { FileSpreadsheet, Loader2, Printer, Search } from "lucide-react";
import { NativeDateInput } from "@/components/ui/date-input";
import { dhakaToday } from "@/features/pos/lib/dhaka-date";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { posApi } from "@/features/pos/services/pos.api";
import type { PosReportTab } from "@/features/pos/server/pos-report-engine";
import { downloadReportCsv, printReport, ReportTable, type ReportData } from "@/features/pos/components/report-table";

const TABS: { id: PosReportTab; label: string; title: string }[] = [
  { id: "INVENTORY_REPORT", label: "INVENTORY REPORT", title: "Inventory Report" },
  { id: "POS_SALES_REPORT", label: "POS SALES REPORT", title: "POS Sales Report" },
  { id: "VAT_REPORT", label: "VAT REPORT", title: "VAT Report" },
  { id: "DISCOUNT_REPORT", label: "DISCOUNT REPORT", title: "Discount Report" },
  { id: "DATA_LOG_REPORT", label: "DATA LOG REPORT", title: "Data Log Report" },
  { id: "MIS_REPORT", label: "MIS REPORT", title: "MIS Report" },
];

const VIEW_BY = [
  { id: "DETAIL", label: "Each entry" },
  { id: "USER", label: "User" },
  { id: "ITEM", label: "Item" },
  { id: "COUNTER", label: "Counter" },
  { id: "CUSTOMER", label: "Customer" },
];

const today = () => dhakaToday();
const dmy = (iso: string) => iso.split("-").reverse().join("/");
const labelCls = "mb-1 block text-xs font-medium text-ink-muted";
const controlCls =
  "h-9 w-full rounded border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20";
const btnCls =
  "inline-flex h-9 items-center gap-1.5 rounded px-4 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:opacity-60 cursor-pointer";

export default function PosReportsPage() {
  const toast = useToast();
  const options = useResource("pos-report-options", posApi.reportOptions);
  const [tab, setTab] = useState<PosReportTab>("POS_SALES_REPORT");
  const [typeByTab, setTypeByTab] = useState<Partial<Record<PosReportTab, string>>>({});
  const [unitId, setUnitId] = useState("");
  const [counterId, setCounterId] = useState("");
  const [viewBy, setViewBy] = useState("DETAIL");
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today());
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [shown, setShown] = useState<{ data: ReportData; title: string; subtitle: string } | null>(null);

  const types = options.data?.reportTypes[tab] ?? [];
  const type = typeByTab[tab] ?? types[0]?.id ?? "";
  const typeLabel = types.find((t) => t.id === type)?.label ?? "";
  const counters = (options.data?.counters ?? []).filter((c) => !unitId || c.businessUnitId === unitId);
  const tabInfo = TABS.find((t) => t.id === tab)!;

  const run = async () => {
    if (!from || !to || from > to) {
      toast.error("Choose a valid date range.");
      return;
    }
    setLoading(true);
    try {
      const data = await posApi.report({
        tab,
        type,
        from,
        to,
        businessUnitId: unitId || undefined,
        counterId: counterId || undefined,
        viewBy: tab === "DATA_LOG_REPORT" ? viewBy : undefined,
      });
      const counter = counters.find((c) => c.id === counterId);
      const unit = options.data?.businessUnits.find((u) => u.id === unitId);
      setShown({
        data,
        title: `${tabInfo.title}: ${typeLabel}`,
        subtitle: [`${dmy(from)} to ${dmy(to)}`, unit?.name, counter ? `Counter ${counter.code} · ${counter.name}` : ""].filter(Boolean).join(" · "),
      });
      setSearch("");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  const q = search.trim().toLowerCase();
  const visible: ReportData | null = shown
    ? q
      ? { ...shown.data, rows: shown.data.rows.filter((r) => Object.values(r).some((v) => String(v).toLowerCase().includes(q))), totals: {} }
      : shown.data
    : null;

  return (
    <div className="min-h-[calc(100vh-3.5rem)] space-y-4 bg-canvas p-4 sm:p-6">
      <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">{tabInfo.title}</h1>

      <div className="border-b border-line">
        <nav className="-mb-px flex items-center gap-6 overflow-x-auto text-xs font-bold tracking-wide" aria-label="Report groups">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setShown(null);
              }}
              className={`whitespace-nowrap border-b-2 py-3 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 cursor-pointer ${
                tab === t.id ? "border-blue-600 text-blue-600" : "border-transparent text-ink-muted hover:text-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </div>

      <form
        className="grid grid-cols-1 items-end gap-3 rounded border border-line bg-surface p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-6"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label className="lg:col-span-2">
          <span className={labelCls}>Report Type</span>
          <select value={type} onChange={(e) => setTypeByTab({ ...typeByTab, [tab]: e.target.value })} className={controlCls} disabled={!types.length}>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Business Unit</span>
          <select
            value={unitId}
            onChange={(e) => {
              setUnitId(e.target.value);
              setCounterId("");
            }}
            className={controlCls}
          >
            <option value="">All</option>
            {(options.data?.businessUnits ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Counter</span>
          <select value={counterId} onChange={(e) => setCounterId(e.target.value)} className={controlCls}>
            <option value="">All</option>
            {counters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
          </select>
        </label>
        <div>
          <span className={labelCls}>From</span>
          <NativeDateInput value={from} onChange={(e) => setFrom(e.target.value)} className={controlCls} aria-label="From date" />
        </div>
        <div>
          <span className={labelCls}>To</span>
          <NativeDateInput value={to} onChange={(e) => setTo(e.target.value)} className={controlCls} aria-label="To date" />
        </div>
        {tab === "DATA_LOG_REPORT" && (
          <label>
            <span className={labelCls}>View By</span>
            <select value={viewBy} onChange={(e) => setViewBy(e.target.value)} className={controlCls}>
              {VIEW_BY.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="flex gap-2 lg:col-start-6">
          <button type="submit" disabled={loading || !type} className={`${btnCls} flex-1 justify-center bg-blue-600 text-white hover:bg-blue-700`}>
            {loading && <Loader2 className="size-3.5 animate-spin" />}
            View
          </button>
        </div>
      </form>

      {options.error && <p className="text-xs text-rose-600">{options.error.message}</p>}

      {shown && visible && (
        <section className="space-y-3" aria-label={shown.title}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">{shown.title}</h2>
              <p className="text-xs text-ink-muted">{shown.subtitle}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative">
                <span className="sr-only">Search the report</span>
                <Search aria-hidden className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-ink-faint" />
                <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" className={`${controlCls} w-52 pl-8`} />
              </label>
              <button type="button" onClick={() => downloadReportCsv(visible, shown.title)} className={`${btnCls} border border-line bg-surface text-ink hover:bg-control`}>
                <FileSpreadsheet className="size-3.5 text-emerald-600" /> Excel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!printReport(visible, shown.title, shown.subtitle)) toast.error("Allow pop-ups to print the report.");
                }}
                className={`${btnCls} border border-line bg-surface text-ink hover:bg-control`}
              >
                <Printer className="size-3.5" /> Print / PDF
              </button>
            </div>
          </div>
          {visible.note && <p className="rounded border border-line bg-control/40 px-3 py-2 text-xs text-ink-muted">{visible.note}</p>}
          <ReportTable data={visible} />
        </section>
      )}
    </div>
  );
}
