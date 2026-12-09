"use client";

import { useState } from "react";
import { FileSpreadsheet, Loader2, Printer } from "lucide-react";
import { NativeDateInput } from "@/components/ui/date-input";
import { dhakaToday } from "@/features/pos/lib/dhaka-date";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { posApi, posHistoryApi } from "@/features/pos/services/pos.api";
import { downloadReportCsv, printReport, ReportTable, type ReportData } from "@/features/pos/components/report-table";

const BASES = [
  { id: "PURCHASE_ORDER", label: "Purchase Order" },
  { id: "PURCHASE_RECEIVED", label: "Purchase Received" },
  { id: "PURCHASE_RETURN", label: "Purchase Return" },
];

const today = () => dhakaToday();
const dmy = (iso: string) => iso.split("-").reverse().join("/");
const labelCls = "mb-1 block text-xs font-medium text-ink-muted";
const controlCls =
  "h-9 w-full rounded border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20";
const btnCls =
  "inline-flex h-9 items-center gap-1.5 rounded px-4 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:opacity-60 cursor-pointer";

export default function PosPurchaseReportPage() {
  const toast = useToast();
  const options = useResource("pos-report-options", posApi.reportOptions);
  const [basedOn, setBasedOn] = useState("PURCHASE_ORDER");
  const [view, setView] = useState("DOCUMENT");
  const [unitId, setUnitId] = useState("");
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today());
  const [loading, setLoading] = useState(false);
  const [shown, setShown] = useState<{ data: ReportData; title: string; subtitle: string } | null>(null);

  const run = async () => {
    if (!from || !to || from > to) {
      toast.error("Choose a valid date range.");
      return;
    }
    setLoading(true);
    try {
      const data = await posHistoryApi.purchaseReport({ basedOn, view, from, to, businessUnitId: unitId || undefined });
      const unit = options.data?.businessUnits.find((u) => u.id === unitId);
      setShown({
        data,
        title: `POS Purchase Report: ${BASES.find((b) => b.id === basedOn)?.label}${view === "ITEM" ? " (item wise)" : ""}`,
        subtitle: [`${dmy(from)} to ${dmy(to)}`, unit?.name].filter(Boolean).join(" · "),
      });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-3.5rem)] space-y-4 bg-canvas p-4 sm:p-6">
      <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">POS Purchase Report</h1>

      <form
        className="grid grid-cols-1 items-end gap-3 rounded border border-line bg-surface p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-6"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label>
          <span className={labelCls}>
            Based On <span className="text-rose-600">*</span>
          </span>
          <select value={basedOn} onChange={(e) => setBasedOn(e.target.value)} className={controlCls}>
            {BASES.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>View</span>
          <select value={view} onChange={(e) => setView(e.target.value)} className={controlCls}>
            <option value="DOCUMENT">Document wise</option>
            <option value="ITEM">Item wise</option>
          </select>
        </label>
        <label>
          <span className={labelCls}>Business Unit</span>
          <select value={unitId} onChange={(e) => setUnitId(e.target.value)} className={controlCls}>
            <option value="">All</option>
            {(options.data?.businessUnits ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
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
        <button type="submit" disabled={loading} className={`${btnCls} justify-center bg-blue-600 text-white hover:bg-blue-700`}>
          {loading && <Loader2 className="size-3.5 animate-spin" />}
          View
        </button>
      </form>

      {shown && (
        <section className="space-y-3" aria-label={shown.title}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">{shown.title}</h2>
              <p className="text-xs text-ink-muted">{shown.subtitle}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => downloadReportCsv(shown.data, shown.title)} className={`${btnCls} border border-line bg-surface text-ink hover:bg-control`}>
                <FileSpreadsheet className="size-3.5 text-emerald-600" /> Excel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!printReport(shown.data, shown.title, shown.subtitle)) toast.error("Allow pop-ups to print the report.");
                }}
                className={`${btnCls} border border-line bg-surface text-ink hover:bg-control`}
              >
                <Printer className="size-3.5" /> Print / PDF
              </button>
            </div>
          </div>
          <ReportTable data={shown.data} />
        </section>
      )}
    </div>
  );
}
