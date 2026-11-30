"use client";

import { useMemo, useState } from "react";
import { FileSpreadsheet, Printer } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt } from "@/features/assets/types";

type ReportType = "REGISTER" | "CATEGORY_SUMMARY" | "EMPLOYEE_ASSETS" | "CONDITION_REPORT";

export default function AssetReportsPage() {
  const [reportType, setReportType] = useState<ReportType>("REGISTER");
  const [officeId, setOfficeId] = useState("");
  const [categoryId, setCategoryId] = useState("");

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const assetsRes = useResource(`asset-reports-${officeId}-${categoryId}`, () =>
    assetsApi.listAssets({ officeId: officeId || undefined, categoryId: categoryId || undefined })
  );
  const assets = useMemo(() => assetsRes.data ?? [], [assetsRes.data]);

  const categorySummary = useMemo(() => {
    const map = new Map<string, { name: string; count: number; cost: number; dep: number; nbv: number }>();
    for (const a of assets) {
      const k = a.categoryName ?? "Uncategorized";
      const cur = map.get(k) ?? { name: k, count: 0, cost: 0, dep: 0, nbv: 0 };
      cur.count += 1;
      cur.cost += a.purchaseCost;
      cur.dep += a.accumulatedDepreciation;
      cur.nbv += a.netBookValue;
      map.set(k, cur);
    }
    return [...map.values()].sort((a, b) => b.nbv - a.nbv);
  }, [assets]);

  const exportCsv = () => {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    let lines: string[] = [];
    if (reportType === "CATEGORY_SUMMARY") {
      lines = [
        ["Category", "Asset Count", "Purchase Cost", "Accumulated Depreciation", "Net Book Value"].map(esc).join(","),
        ...categorySummary.map((c) => [c.name, c.count, c.cost, c.dep, c.nbv].map(esc).join(",")),
      ];
    } else {
      lines = [
        ["Asset Tag", "Asset Name", "Category", "Office", "Location", "Custodian", "Purchase Cost", "Net Book Value", "Allocation", "Condition"].map(esc).join(","),
        ...assets.map((a) =>
          [a.assetTag, a.assetName, a.categoryName, a.officeName, a.locationName, a.custodianName, a.purchaseCost, a.netBookValue, a.allocationStatus, a.physicalCondition]
            .map(esc)
            .join(",")
        ),
      ];
    }
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `asset_${reportType.toLowerCase()}_${new Date().toISOString().slice(0, 10)}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  };

  const totalCost = assets.reduce((s, a) => s + a.purchaseCost, 0);
  const totalNbv = assets.reduce((s, a) => s + a.netBookValue, 0);

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-3 text-ink print:bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Asset Reports &amp; Analytics</h1>
          <p className="text-[11px] text-ink-muted">Fixed Asset Register, Category Valuation Summary, Custody &amp; Condition Reports</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={reportType} onChange={(e) => setReportType(e.target.value as ReportType)} className="h-8 rounded-md border border-line bg-surface px-2.5 text-xs text-ink">
            <option value="REGISTER">Fixed Asset Register</option>
            <option value="CATEGORY_SUMMARY">Category-wise Asset Summary</option>
            <option value="EMPLOYEE_ASSETS">Employee Custodian Report</option>
            <option value="CONDITION_REPORT">Asset Condition Report</option>
          </select>
          <select value={officeId} onChange={(e) => setOfficeId(e.target.value)} className="h-8 rounded-md border border-line bg-surface px-2.5 text-xs text-ink">
            <option value="">All Branches</option>
            {(masters.data?.offices ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="h-8 rounded-md border border-line bg-surface px-2.5 text-xs text-ink">
            <option value="">All Categories</option>
            {(masters.data?.categories ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button type="button" onClick={exportCsv} disabled={!assets.length} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-control disabled:opacity-50">
            <FileSpreadsheet className="size-3.5 text-emerald-600" /> Excel
          </button>
          <button type="button" onClick={() => window.print()} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-control">
            <Printer className="size-3.5" /> Print/PDF
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-line/80 bg-surface shadow-2xs">
        <div className="overflow-auto">
          {assetsRes.loading ? (
            <div className="py-12 text-center"><Spinner label="Generating asset report..." /></div>
          ) : reportType === "CATEGORY_SUMMARY" ? (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left">
                  <th className="px-3 py-2">Category</th>
                  <th className="px-3 py-2 text-right">Asset Count</th>
                  <th className="px-3 py-2 text-right">Purchase Cost</th>
                  <th className="px-3 py-2 text-right">Accum. Depreciation</th>
                  <th className="px-3 py-2 text-right">Net Book Value</th>
                </tr>
              </thead>
              <tbody>
                {categorySummary.map((c) => (
                  <tr key={c.name} className="border-b border-line/60">
                    <td className="px-3 py-2 font-semibold">{c.name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{c.count}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(c.cost)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(c.dep)}</td>
                    <td className="px-3 py-2 text-right font-bold tabular-nums">{fmtBdt(c.nbv)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-line font-bold">
                  <td className="px-3 py-2">Grand Total</td>
                  <td className="px-3 py-2 text-right tabular-nums">{assets.length}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(totalCost)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(totalCost - totalNbv)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(totalNbv)}</td>
                </tr>
              </tfoot>
            </table>
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left">
                  <th className="px-3 py-2">SL</th>
                  <th className="px-3 py-2">Asset Tag</th>
                  <th className="px-3 py-2">Asset Name</th>
                  <th className="px-3 py-2">Category</th>
                  <th className="px-3 py-2">Custodian</th>
                  <th className="px-3 py-2">Location</th>
                  <th className="px-3 py-2">Condition</th>
                  <th className="px-3 py-2 text-right">Purchase Cost</th>
                  <th className="px-3 py-2 text-right">Net Book Value</th>
                </tr>
              </thead>
              <tbody>
                {assets
                  .filter((a) => (reportType === "EMPLOYEE_ASSETS" ? Boolean(a.custodianName) : true))
                  .map((a, idx) => (
                    <tr key={a.id} className="border-b border-line/60">
                      <td className="px-3 py-1.5 text-ink-muted">{idx + 1}</td>
                      <td className="px-3 py-1.5 font-mono font-semibold">{a.assetTag}</td>
                      <td className="px-3 py-1.5 font-medium">{a.assetName}</td>
                      <td className="px-3 py-1.5">{a.categoryName}</td>
                      <td className="px-3 py-1.5">{a.custodianName || "Unassigned"}</td>
                      <td className="px-3 py-1.5">{a.locationName || a.officeName || "—"}</td>
                      <td className="px-3 py-1.5 font-semibold">{a.physicalCondition}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{fmtBdt(a.purchaseCost)}</td>
                      <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{fmtBdt(a.netBookValue)}</td>
                    </tr>
                  ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-line font-bold">
                  <td colSpan={7} className="px-3 py-2 text-right">Grand Total</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(totalCost)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(totalNbv)}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
