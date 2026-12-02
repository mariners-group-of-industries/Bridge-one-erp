"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Calculator, Eye, Play, RotateCcw, TrendingDown } from "lucide-react";
import { AssetPrintButton, AssetPrintModal, fmtDate, type AssetPrintSpec } from "@/features/assets/components/AssetDocs";
import { AssetConfirm, AssetDetailModal, AssetIconAction, AssetRowActions, type DetailSpec } from "@/features/assets/components/AssetRowKit";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt, type AssetDepreciationPreviewDto, type AssetDepreciationRunDto } from "@/features/assets/types";

const field = "h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus:ring-1 focus:ring-blue-500";

export default function AssetDepreciationPage() {
  const defaultPeriod = new Date().toISOString().slice(0, 7);
  const [periodKey, setPeriodKey] = useState(defaultPeriod);
  const [periodType, setPeriodType] = useState("MONTHLY");
  const [bookType, setBookType] = useState("FINANCIAL");
  const [preview, setPreview] = useState<AssetDepreciationPreviewDto | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [posting, setPosting] = useState(false);
  const [viewSpec, setViewSpec] = useState<DetailSpec | null>(null);
  const [printSpec, setPrintSpec] = useState<AssetPrintSpec | null>(null);
  const [reversing, setReversing] = useState<AssetDepreciationRunDto | null>(null);

  // Interactive Depreciation Calculator (Spec Section 6.1)
  const [calcMethod, setCalcMethod] = useState<"STRAIGHT_LINE" | "REDUCING_BALANCE">("STRAIGHT_LINE");
  const [calcCost, setCalcCost] = useState(100000);
  const [calcSalvage, setCalcSalvage] = useState(10000);
  const [calcLife, setCalcLife] = useState(5);

  const runs = useResource("asset-depreciation-runs", () => assetsApi.listDepreciationRuns());

  const calcSchedule = useMemo(() => {
    const rows: { year: number; dep: number; bookValue: number }[] = [];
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
      rows.push({ year: y, dep, bookValue: bv });
    }
    return rows;
  }, [calcMethod, calcCost, calcSalvage, calcLife]);

  const runPreview = async () => {
    setLoadingPreview(true);
    try {
      const res = await assetsApi.previewDepreciation(periodType, periodKey, bookType);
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
      setReversing(null);
      runs.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reversal failed");
    }
  };

  const viewRun = (r: AssetDepreciationRunDto) =>
    setViewSpec({
      title: `Depreciation Run ${r.runNo}`,
      subtitle: `${r.periodKey} · ${r.periodType} · ${r.bookType} Book`,
      info: [
        ["Run No", r.runNo],
        ["Status", r.status],
        ["Period", `${r.periodKey} (${r.periodType})`],
        ["Asset Book", r.bookType],
        ["Run Date", fmtDate(r.runDate)],
        ["Depreciated Assets", String(r.assetCount)],
        ["Total Depreciation", fmtBdt(r.totalDepreciation)],
        ["JV Reference", r.journalVoucherRef ?? "—"],
        ["Posted By", r.postedBy ?? "—"],
        ["Reversed By", r.reversedBy ?? "—"],
      ],
      extra: r.entries?.length ? (
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wide text-ink-muted">
            Asset Entries ({r.entries.length})
          </div>
          <div className="max-h-60 overflow-auto rounded border border-line">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-control text-left text-[11px] font-semibold">
                  <th className="px-2.5 py-1.5">Asset</th>
                  <th className="px-2.5 py-1.5">Method</th>
                  <th className="px-2.5 py-1.5 text-right">Opening NBV</th>
                  <th className="px-2.5 py-1.5 text-right">Depreciation</th>
                  <th className="px-2.5 py-1.5 text-right">Closing NBV</th>
                </tr>
              </thead>
              <tbody>
                {r.entries.map((e, idx) => (
                  <tr key={e.id ?? `${e.assetId}-${idx}`} className="border-t border-line/60">
                    <td className="px-2.5 py-1.5">
                      <Link href={assetPaths.assetDetail(e.assetId)} className="font-mono font-semibold text-blue-700 dark:text-blue-400 hover:underline">
                        {e.assetTag}
                      </Link>
                      <div className="text-[10.5px] text-ink-muted">{e.assetName}</div>
                    </td>
                    <td className="px-2.5 py-1.5 text-[11px]">{e.method.replace(/_/g, " ")}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{fmtBdt(e.openingNbv)}</td>
                    <td className="px-2.5 py-1.5 text-right font-semibold text-amber-700 dark:text-amber-400 tabular-nums">{fmtBdt(e.depreciationAmount)}</td>
                    <td className="px-2.5 py-1.5 text-right font-semibold tabular-nums">{fmtBdt(e.closingNbv)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null,
    });

  const printRun = (r: AssetDepreciationRunDto) =>
    setPrintSpec({
      title: "Periodic Depreciation Schedule",
      metaLeft: [
        ["Run No", r.runNo],
        ["Period", `${r.periodKey} (${r.periodType})`],
        ["Asset Book", r.bookType],
        ["Run Date", fmtDate(r.runDate)],
      ],
      metaRight: [
        ["Status", r.status],
        ["Assets Count", String(r.assetCount)],
        ["JV Reference", r.journalVoucherRef ?? "—"],
        ["Posted By", r.postedBy ?? "—"],
      ],
      columns: [
        { header: "SL", align: "center", widthClass: "w-10" },
        { header: "Asset Tag" },
        { header: "Asset Name" },
        { header: "Method" },
        { header: "Opening NBV", align: "right" },
        { header: "Depreciation", align: "right" },
        { header: "Closing NBV", align: "right" },
      ],
      rows: (r.entries ?? []).map((e, i) => [
        i + 1,
        e.assetTag,
        e.assetName,
        e.method.replace(/_/g, " "),
        fmtBdt(e.openingNbv),
        fmtBdt(e.depreciationAmount),
        fmtBdt(e.closingNbv),
      ]),
      totalRows: [["", "", "", "", "Total Depreciation", fmtBdt(r.totalDepreciation), ""]],
      signatures: [{ roleLabel: "Prepared By", name: r.postedBy ?? undefined }, { roleLabel: "Accounts Review" }, { roleLabel: "Approved By" }],
    });

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-4 text-ink">
      <div>
        <h1 className="text-[15px] font-bold text-ink">Depreciation Engine &amp; Calculator</h1>
        <p className="text-[11px] text-ink-muted">Preview, post, lock, and reverse periodic depreciation runs with duplicate-period protection</p>
      </div>

      {/* Batch Run Control Card */}
      <div className="rounded-lg border border-line/80 bg-surface p-4 shadow-2xs space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold text-ink">
          <TrendingDown className="size-4 text-blue-600" /> Run Periodic Depreciation
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 items-end">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-ink-muted">Accounting Period *</label>
            <input type="month" value={periodKey} onChange={(e) => setPeriodKey(e.target.value)} className={field} />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-ink-muted">Period Type</label>
            <select value={periodType} onChange={(e) => setPeriodType(e.target.value)} className={field}>
              <option value="MONTHLY">Monthly (1/12)</option>
              <option value="QUARTERLY">Quarterly (1/4)</option>
              <option value="YEARLY">Yearly (Full Year)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-ink-muted">Asset Book</label>
            <select value={bookType} onChange={(e) => setBookType(e.target.value)} className={field}>
              <option value="FINANCIAL">Financial Book</option>
              <option value="TAX">Tax Book</option>
            </select>
          </div>
          <button
            type="button"
            onClick={runPreview}
            disabled={loadingPreview}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-blue-600 bg-surface px-4 text-xs font-semibold text-blue-600 hover:bg-blue-50"
          >
            {loadingPreview && <Spinner className="size-3.5" />} Preview Run
          </button>
          <button
            type="button"
            onClick={postRun}
            disabled={posting || !periodKey}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {posting ? <Spinner className="size-3.5" /> : <Play className="size-3.5" />} Post Depreciation
          </button>
        </div>

        {preview && (
          <div className="mt-3 rounded-lg border border-blue-200 dark:border-blue-500/30 bg-blue-50/40 dark:bg-blue-500/5 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold">
              <span>Preview: {preview.assetCount} Depreciable Assets ({periodType})</span>
              <span className="text-blue-700 dark:text-blue-400">Total: {fmtBdt(preview.totalDepreciation)}</span>
            </div>
            <div className="max-h-56 overflow-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-line text-left text-[11px]">
                    <th className="py-1.5">Asset</th>
                    <th className="py-1.5">Method</th>
                    <th className="py-1.5 text-right">Opening NBV</th>
                    <th className="py-1.5 text-right">Depreciation</th>
                    <th className="py-1.5 text-right">Closing NBV</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.lines.map((l) => (
                    <tr key={l.assetId} className="border-b border-line/50">
                      <td className="py-1 font-mono">{l.assetTag} · {l.assetName}</td>
                      <td className="py-1">{l.method.replace(/_/g, " ")}</td>
                      <td className="py-1 text-right tabular-nums">{fmtBdt(l.openingNbv)}</td>
                      <td className="py-1 text-right font-semibold text-amber-700 tabular-nums">{fmtBdt(l.depreciationAmount)}</td>
                      <td className="py-1 text-right font-semibold tabular-nums">{fmtBdt(l.closingNbv)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Runs History + Interactive Calculator */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Posted Runs */}
        <div className="lg:col-span-2 overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
          <div className="border-b border-line px-4 py-2.5 text-xs font-bold text-ink">
            Depreciation Run History
          </div>
          <div className="overflow-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left text-[11.5px] font-semibold">
                  <th className="px-3 py-2">Run No</th>
                  <th className="px-3 py-2">Period</th>
                  <th className="px-3 py-2">Book</th>
                  <th className="px-3 py-2 text-right">Assets</th>
                  <th className="px-3 py-2 text-right">Total Dep.</th>
                  <th className="px-3 py-2">JV Ref</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-center">Action</th>
                </tr>
              </thead>
              <tbody>
                {runs.loading ? (
                  <tr><td colSpan={8} className="py-10 text-center"><Spinner label="Loading runs..." /></td></tr>
                ) : !(runs.data ?? []).length ? (
                  <tr><td colSpan={8} className="py-10 text-center text-ink-faint">No depreciation runs posted yet.</td></tr>
                ) : (
                  (runs.data ?? []).map((r) => (
                    <tr key={r.id} className="border-b border-line/60">
                      <td className="px-3 py-2 font-mono font-semibold text-blue-700 dark:text-blue-400">{r.runNo}</td>
                      <td className="px-3 py-2 font-semibold">{r.periodKey} ({r.periodType})</td>
                      <td className="px-3 py-2">{r.bookType}</td>
                      <td className="px-3 py-2 text-right">{r.assetCount}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{fmtBdt(r.totalDepreciation)}</td>
                      <td className="px-3 py-2 font-mono text-[11px]">{r.journalVoucherRef || "—"}</td>
                      <td className="px-3 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${r.status === "POSTED" ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>
                          {r.status}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-center whitespace-nowrap">
                        <AssetRowActions>
                          <AssetIconAction icon={<Eye />} label={`View ${r.runNo} entries`} tone="primary" onClick={() => viewRun(r)} />
                          <AssetPrintButton label={`Print ${r.runNo} schedule`} onClick={() => printRun(r)} />
                          <AssetIconAction
                            icon={<RotateCcw />}
                            label={r.status === "POSTED" ? `Reverse ${r.runNo}` : "Already reversed"}
                            tone="danger"
                            disabled={r.status !== "POSTED"}
                            onClick={() => setReversing(r)}
                          />
                        </AssetRowActions>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Interactive Depreciation Calculator */}
        <div className="rounded-lg border border-line/80 bg-surface p-4 shadow-2xs space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-ink">
            <Calculator className="size-4 text-blue-600" /> Depreciation Calculator
          </div>
          <div className="flex rounded-md border border-line p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setCalcMethod("STRAIGHT_LINE")}
              className={`flex-1 rounded py-1 font-semibold ${calcMethod === "STRAIGHT_LINE" ? "bg-blue-600 text-white" : "text-ink-muted"}`}
            >
              Straight-Line
            </button>
            <button
              type="button"
              onClick={() => setCalcMethod("REDUCING_BALANCE")}
              className={`flex-1 rounded py-1 font-semibold ${calcMethod === "REDUCING_BALANCE" ? "bg-blue-600 text-white" : "text-ink-muted"}`}
            >
              Reducing Balance
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block text-[10.5px] font-semibold text-ink-muted">Cost (৳)</label>
              <input type="number" value={calcCost} onChange={(e) => setCalcCost(Number(e.target.value))} className={field} />
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-semibold text-ink-muted">Salvage (৳)</label>
              <input type="number" value={calcSalvage} onChange={(e) => setCalcSalvage(Number(e.target.value))} className={field} />
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-semibold text-ink-muted">Life (Yrs)</label>
              <input type="number" min="1" max="40" value={calcLife} onChange={(e) => setCalcLife(Number(e.target.value))} className={field} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded bg-blue-50 dark:bg-blue-500/10 p-2">
              <div className="text-[10.5px] text-ink-muted">Year 1 Depreciation</div>
              <div className="font-bold text-blue-700 dark:text-blue-300">{fmtBdt(calcSchedule[0]?.dep ?? 0)}</div>
            </div>
            <div className="rounded bg-control p-2">
              <div className="text-[10.5px] text-ink-muted">Monthly Average</div>
              <div className="font-bold text-ink">{fmtBdt((calcSchedule[0]?.dep ?? 0) / 12)}</div>
            </div>
          </div>

          <div className="max-h-52 overflow-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-line text-left text-[11px] text-ink-muted">
                  <th className="py-1">Year</th>
                  <th className="py-1 text-right">Depreciation</th>
                  <th className="py-1 text-right">Book Value</th>
                </tr>
              </thead>
              <tbody>
                {calcSchedule.map((r) => (
                  <tr key={r.year} className="border-b border-line/50">
                    <td className="py-1 font-semibold">Year {r.year}</td>
                    <td className="py-1 text-right tabular-nums">{fmtBdt(r.dep)}</td>
                    <td className="py-1 text-right font-semibold tabular-nums">{fmtBdt(r.bookValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <AssetDetailModal spec={viewSpec} onClose={() => setViewSpec(null)} />
      <AssetPrintModal spec={printSpec} onClose={() => setPrintSpec(null)} />
      <AssetConfirm
        open={!!reversing}
        question={`Reverse depreciation run ${reversing?.runNo ?? ""}?`}
        detail={`This will restore opening net book values for ${reversing?.assetCount ?? 0} asset(s) and post a reversing journal entry for ${fmtBdt(reversing?.totalDepreciation ?? 0)}.`}
        onNo={() => setReversing(null)}
        onYes={() => {
          if (reversing) void reverseRun(reversing.id);
        }}
      />
    </div>
  );
}
