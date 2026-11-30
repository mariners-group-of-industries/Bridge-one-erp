"use client";

import { useMemo, useState } from "react";
import { Loader2, Play, RotateCcw } from "lucide-react";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import {
  fmtBdt,
  type AssetDepreciationEntryDto,
  type AssetDepreciationPreviewDto,
  type AssetDepreciationRunDto,
} from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetListHeader,
  AssetPageShell,
  AssetSectionCard,
  AssetStatusPill,
  assetInputCls,
  assetSelectCls,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

export default function AssetDepreciationPage() {
  const defaultPeriod = new Date().toISOString().slice(0, 7);
  const [periodKey, setPeriodKey] = useState(defaultPeriod);
  const [periodType, setPeriodType] = useState("MONTHLY");
  const [bookType, setBookType] = useState("FINANCIAL");
  const [preview, setPreview] = useState<AssetDepreciationPreviewDto | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [posting, setPosting] = useState(false);

  const [calcMethod, setCalcMethod] = useState<"STRAIGHT_LINE" | "REDUCING_BALANCE">("STRAIGHT_LINE");
  const [calcCost, setCalcCost] = useState(100000);
  const [calcSalvage, setCalcSalvage] = useState(10000);
  const [calcLife, setCalcLife] = useState(5);

  const runs = useResource("asset-depreciation-runs", () => assetsApi.listDepreciationRuns());

  const calcSchedule = useMemo(() => {
    const rows: { id: string; year: number; dep: number; bookValue: number }[] = [];
    const life = Math.max(1, Math.min(40, calcLife || 1));
    let bv = Math.max(0, calcCost || 0);
    const salvage = Math.max(0, calcSalvage || 0);
    const rbRate = 1 / life;

    for (let y = 1; y <= life; y++) {
      let dep = 0;
      if (calcMethod === "STRAIGHT_LINE") {
        dep = Math.max(0, bv - salvage) > 0 ? Math.round(((calcCost - salvage) / life) * 100) / 100 : 0;
      } else {
        dep = Math.round(bv * rbRate * 100) / 100;
      }
      dep = Math.min(dep, Math.max(0, bv - salvage));
      bv = Math.round((bv - dep) * 100) / 100;
      rows.push({ id: `yr-${y}`, year: y, dep, bookValue: bv });
    }
    return rows;
  }, [calcMethod, calcCost, calcSalvage, calcLife]);

  const runPreview = async () => {
    setLoadingPreview(true);
    try {
      const res = await assetsApi.previewDepreciation(periodType);
      setPreview(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Preview failed");
    } finally {
      setLoadingPreview(false);
    }
  };

  const postRun = async () => {
    setPosting(true);
    try {
      const res = await assetsApi.postDepreciationRun({ periodKey, periodType, bookType });
      toast.success(`Posted ${res.runNo} (${fmtBdt(res.totalDepreciation)}) · JV: ${res.journalVoucherRef}`);
      setPreview(null);
      runs.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Posting failed");
    } finally {
      setPosting(false);
    }
  };

  const reverseRun = async (id: string) => {
    try {
      await assetsApi.reverseDepreciationRun(id);
      toast.success("Depreciation run reversed & asset book values restored!");
      runs.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reversal failed");
    }
  };

  const runColumns: AssetTableColumn<AssetDepreciationRunDto>[] = [
    {
      key: "no",
      header: "Run No",
      render: (r) => <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{r.runNo}</span>,
    },
    {
      key: "period",
      header: "Period",
      render: (r) => (
        <span className="font-semibold text-ink dark:text-slate-100 whitespace-nowrap">
          {r.periodKey} ({r.periodType})
        </span>
      ),
    },
    {
      key: "book",
      header: "Book",
      render: (r) => <span>{r.bookType}</span>,
    },
    {
      key: "assets",
      header: "Assets",
      align: "right",
      render: (r) => <span className="tabular-nums">{r.assetCount}</span>,
    },
    {
      key: "total",
      header: "Total Dep.",
      align: "right",
      render: (r) => (
        <span className="font-bold text-ink dark:text-slate-100 tabular-nums whitespace-nowrap">
          {fmtBdt(r.totalDepreciation)}
        </span>
      ),
    },
    {
      key: "jv",
      header: "JV Ref",
      render: (r) => <span className="font-mono text-[11px]">{r.journalVoucherRef || "—"}</span>,
    },
    {
      key: "status",
      header: "Status",
      align: "center",
      render: (r) => <AssetStatusPill status={r.status} />,
    },
    {
      key: "action",
      header: "Action",
      align: "center",
      render: (r) =>
        r.status === "POSTED" ? (
          <button
            type="button"
            onClick={() => reverseRun(r.id)}
            className="inline-flex items-center gap-1 rounded border border-rose-300 px-2 py-0.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 transition"
          >
            <RotateCcw className="w-3 h-3" /> Reverse
          </button>
        ) : (
          <span className="text-[11px] text-ink-faint">Reversed</span>
        ),
    },
  ];

  const previewColumns: AssetTableColumn<AssetDepreciationEntryDto & { id: string }>[] = [
    {
      key: "asset",
      header: "Asset",
      render: (l) => (
        <span className="font-mono font-semibold text-ink dark:text-slate-100">
          {l.assetTag} · {l.assetName}
        </span>
      ),
    },
    {
      key: "method",
      header: "Method",
      render: (l) => <span>{l.method.replace(/_/g, " ")}</span>,
    },
    {
      key: "open",
      header: "Opening NBV",
      align: "right",
      render: (l) => <span className="tabular-nums">{fmtBdt(l.openingNbv)}</span>,
    },
    {
      key: "dep",
      header: "Depreciation",
      align: "right",
      render: (l) => <span className="font-semibold text-amber-700 dark:text-amber-400 tabular-nums">{fmtBdt(l.depreciationAmount)}</span>,
    },
    {
      key: "close",
      header: "Closing NBV",
      align: "right",
      render: (l) => <span className="font-semibold text-ink dark:text-slate-100 tabular-nums">{fmtBdt(l.closingNbv)}</span>,
    },
  ];

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Depreciation Engine & Calculator"
        subtitle="Preview, post, lock, and reverse periodic depreciation runs with duplicate-period protection"
        count={(runs.data ?? []).length}
      />

      <AssetSectionCard title="Run Periodic Depreciation">
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
            <AssetField label="Accounting Period" required>
              <input
                type="month"
                value={periodKey}
                onChange={(e) => setPeriodKey(e.target.value)}
                className={assetInputCls}
              />
            </AssetField>
            <AssetField label="Period Type">
              <select value={periodType} onChange={(e) => setPeriodType(e.target.value)} className={assetSelectCls}>
                <option value="MONTHLY">Monthly (1/12)</option>
                <option value="QUARTERLY">Quarterly (1/4)</option>
                <option value="YEARLY">Yearly (Full Year)</option>
              </select>
            </AssetField>
            <AssetField label="Asset Book">
              <select value={bookType} onChange={(e) => setBookType(e.target.value)} className={assetSelectCls}>
                <option value="FINANCIAL">Financial Book</option>
                <option value="TAX">Tax Book</option>
              </select>
            </AssetField>
            <div className="lg:col-span-3 flex items-center gap-2">
              <button
                type="button"
                onClick={runPreview}
                disabled={loadingPreview}
                className="h-8 px-4 border border-[#2563eb] text-primary hover:bg-blue-50 dark:hover:bg-blue-950 font-semibold text-xs rounded transition inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {loadingPreview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Preview Run
              </button>
              <button
                type="button"
                onClick={postRun}
                disabled={posting || !periodKey}
                className="h-8 px-5 bg-[#2563eb] hover:bg-blue-700 text-white font-semibold text-xs rounded transition inline-flex items-center gap-1.5 shadow-2xs disabled:opacity-50"
              >
                {posting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Post Depreciation
              </button>
            </div>
          </div>

          {preview && (
            <div className="pt-3 border-t border-line dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>
                  Preview: <strong>{preview.assetCount}</strong> Depreciable Assets ({periodType})
                </span>
                <span className="text-blue-700 dark:text-blue-300 font-bold">
                  Total Depreciation: {fmtBdt(preview.totalDepreciation)}
                </span>
              </div>
              <AssetDataTable
                columns={previewColumns}
                rows={preview.lines.map((l) => ({ ...l, id: l.assetId }))}
                emptyText="No depreciable assets found."
              />
            </div>
          )}
        </div>
      </AssetSectionCard>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <AssetSectionCard title="Depreciation Run History" collapsible={false}>
            <AssetDataTable
              columns={runColumns}
              rows={runs.data ?? []}
              loading={runs.loading}
              emptyText="No depreciation runs posted yet."
            />
          </AssetSectionCard>
        </div>

        <div>
          <AssetSectionCard title="Depreciation Calculator">
            <div className="space-y-3">
              <div className="flex rounded border border-line dark:border-slate-700 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setCalcMethod("STRAIGHT_LINE")}
                  className={`flex-1 rounded py-1 font-semibold transition ${
                    calcMethod === "STRAIGHT_LINE" ? "bg-[#2563eb] text-white" : "text-ink-muted"
                  }`}
                >
                  Straight-Line
                </button>
                <button
                  type="button"
                  onClick={() => setCalcMethod("REDUCING_BALANCE")}
                  className={`flex-1 rounded py-1 font-semibold transition ${
                    calcMethod === "REDUCING_BALANCE" ? "bg-[#2563eb] text-white" : "text-ink-muted"
                  }`}
                >
                  Reducing Balance
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <AssetField label="Cost (৳)">
                  <input
                    type="number"
                    value={calcCost}
                    onChange={(e) => setCalcCost(Number(e.target.value))}
                    className={assetInputCls}
                  />
                </AssetField>
                <AssetField label="Salvage (৳)">
                  <input
                    type="number"
                    value={calcSalvage}
                    onChange={(e) => setCalcSalvage(Number(e.target.value))}
                    className={assetInputCls}
                  />
                </AssetField>
                <AssetField label="Life (Yrs)">
                  <input
                    type="number"
                    min="1"
                    max="40"
                    value={calcLife}
                    onChange={(e) => setCalcLife(Number(e.target.value))}
                    className={assetInputCls}
                  />
                </AssetField>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded border border-blue-200/70 bg-grid-head/60 dark:bg-blue-950/40 p-2">
                  <div className="text-[10.5px] text-ink-muted">Year 1 Depreciation</div>
                  <div className="font-bold text-blue-700 dark:text-blue-300">{fmtBdt(calcSchedule[0]?.dep ?? 0)}</div>
                </div>
                <div className="rounded border border-line bg-control dark:bg-slate-800 p-2">
                  <div className="text-[10.5px] text-ink-muted">Monthly Average</div>
                  <div className="font-bold text-ink dark:text-slate-100">{fmtBdt((calcSchedule[0]?.dep ?? 0) / 12)}</div>
                </div>
              </div>

              <div className="max-h-56 overflow-auto">
                <AssetDataTable
                  showSl={false}
                  rows={calcSchedule}
                  columns={[
                    { key: "yr", header: "Year", render: (r) => <span className="font-semibold">Year {r.year}</span> },
                    { key: "dep", header: "Depreciation", align: "right", render: (r) => <span className="tabular-nums">{fmtBdt(r.dep)}</span> },
                    { key: "bv", header: "Book Value", align: "right", render: (r) => <span className="font-semibold tabular-nums">{fmtBdt(r.bookValue)}</span> },
                  ]}
                />
              </div>
            </div>
          </AssetSectionCard>
        </div>
      </div>
    </AssetPageShell>
  );
}
