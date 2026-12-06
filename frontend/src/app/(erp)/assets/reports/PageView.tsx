"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeftRight, ExternalLink, Eye, FileSpreadsheet, Printer, Wrench } from "lucide-react";
import { AssetDetailModal, AssetIconAction, AssetRowActions, type DetailSpec } from "@/features/assets/components/AssetRowKit";
import { Spinner } from "@/components/ui/spinner";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt, type AssetDto } from "@/features/assets/types";
import { FilterMultiSelect } from "@/components/ui/filter-multi-select";

type ReportType = "REGISTER" | "CATEGORY_SUMMARY" | "EMPLOYEE_ASSETS" | "CONDITION_REPORT";

export default function AssetReportsPage() {
  const [reportType, setReportType] = useState<ReportType>("REGISTER");
  const [officeIds, setOfficeIds] = useState<string[]>([]);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [viewSpec, setViewSpec] = useState<DetailSpec | null>(null);

  const masters = useResource("asset-masters", () => assetsApi.masters());
  const assetsRes = useResource(`asset-reports-${officeIds.join(",")}-${categoryIds.join(",")}`, () =>
    assetsApi.listAssets({
      officeId: officeIds.length === 1 ? officeIds[0] : undefined,
      categoryId: categoryIds.length === 1 ? categoryIds[0] : undefined,
    })
  );
  const assets = useMemo(
    () =>
      (assetsRes.data ?? []).filter(
        (a) =>
          (!officeIds.length || officeIds.includes(a.officeId ?? "")) &&
          (!categoryIds.length || categoryIds.includes(a.categoryId))
      ),
    [assetsRes.data, officeIds, categoryIds]
  );
  const visibleAssets = useMemo(
    () => (reportType === "EMPLOYEE_ASSETS" ? assets.filter((a) => Boolean(a.custodianName)) : assets),
    [assets, reportType]
  );

  const categorySummary = useMemo(() => {
    const map = new Map<string, { categoryId: string; name: string; count: number; cost: number; dep: number; nbv: number }>();
    for (const a of assets) {
      const k = a.categoryName ?? "Uncategorized";
      const cur = map.get(k) ?? { categoryId: a.categoryId, name: k, count: 0, cost: 0, dep: 0, nbv: 0 };
      cur.count += 1;
      cur.cost += a.purchaseCost;
      cur.dep += a.accumulatedDepreciation;
      cur.nbv += a.netBookValue;
      map.set(k, cur);
    }
    return [...map.values()].sort((a, b) => b.nbv - a.nbv);
  }, [assets]);

  const viewAsset = (a: AssetDto) =>
    setViewSpec({
      title: `${a.assetTag} — ${a.assetName}`,
      subtitle: `${a.categoryName} · ${a.lifecycleStatus.replace(/_/g, " ")}`,
      openHref: assetPaths.assetDetail(a.id),
      info: [
        ["Asset Tag", a.assetTag],
        ["Asset Name", a.assetName],
        ["Category", a.categoryName],
        ["Office / Branch", a.officeName ?? "—"],
        ["Location", a.locationName ?? "—"],
        ["Custodian", a.custodianName ?? "Unassigned"],
        ["Allocation Status", a.allocationStatus.replace(/_/g, " ")],
        ["Physical Condition", a.physicalCondition],
        ["Purchase Cost", fmtBdt(a.purchaseCost)],
        ["Accum. Depreciation", fmtBdt(a.accumulatedDepreciation)],
        ["Net Book Value", fmtBdt(a.netBookValue)],
      ],
    });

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

  const totalCost = visibleAssets.reduce((s, a) => s + a.purchaseCost, 0);
  const totalNbv = visibleAssets.reduce((s, a) => s + a.netBookValue, 0);
  const allCost = assets.reduce((s, a) => s + a.purchaseCost, 0);
  const allNbv = assets.reduce((s, a) => s + a.netBookValue, 0);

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
          <div className="min-w-44">
            <FilterMultiSelect
              options={(masters.data?.offices ?? []).map((o) => ({ value: o.id, label: o.name }))}
              value={officeIds}
              onChange={setOfficeIds}
              placeholder="All Branches"
            />
          </div>
          <div className="min-w-44">
            <FilterMultiSelect
              options={(masters.data?.categories ?? []).map((c) => ({ value: c.id, label: c.name }))}
              value={categoryIds}
              onChange={setCategoryIds}
              placeholder="All Categories"
            />
          </div>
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
                  <th className="px-3 py-2 text-center whitespace-nowrap print:hidden">Action</th>
                </tr>
              </thead>
              <tbody>
                {categorySummary.map((c) => (
                  <tr key={c.name} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-2 font-semibold">{c.name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{c.count}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(c.cost)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(c.dep)}</td>
                    <td className="px-3 py-2 text-right font-bold tabular-nums">{fmtBdt(c.nbv)}</td>
                    <td className="px-2 py-2 text-center whitespace-nowrap print:hidden">
                      <AssetRowActions>
                        <AssetIconAction
                          icon={<Eye />}
                          label={`View assets in ${c.name}`}
                          tone="primary"
                          onClick={() => {
                            setCategoryIds([c.categoryId]);
                            setReportType("REGISTER");
                          }}
                        />
                      </AssetRowActions>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-line font-bold">
                  <td className="px-3 py-2">Grand Total</td>
                  <td className="px-3 py-2 text-right tabular-nums">{assets.length}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(allCost)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(allCost - allNbv)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(allNbv)}</td>
                  <td className="print:hidden" />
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
                  <th className="px-3 py-2 text-center whitespace-nowrap print:hidden">Action</th>
                </tr>
              </thead>
              <tbody>
                {visibleAssets.map((a, idx) => (
                  <tr key={a.id} className="border-b border-line/60 hover:bg-[#f8fbff] dark:hover:bg-blue-950/20">
                    <td className="px-3 py-1.5 text-ink-muted">{idx + 1}</td>
                    <td className="px-3 py-1.5 font-mono font-semibold">
                      <Link href={assetPaths.assetDetail(a.id)} className="text-blue-700 dark:text-blue-400 hover:underline">
                        {a.assetTag}
                      </Link>
                    </td>
                    <td className="px-3 py-1.5 font-medium">{a.assetName}</td>
                    <td className="px-3 py-1.5">{a.categoryName}</td>
                    <td className="px-3 py-1.5">{a.custodianName || "Unassigned"}</td>
                    <td className="px-3 py-1.5">{a.locationName || a.officeName || "—"}</td>
                    <td className="px-3 py-1.5 font-semibold">{a.physicalCondition}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{fmtBdt(a.purchaseCost)}</td>
                    <td className="px-3 py-1.5 text-right font-semibold tabular-nums">{fmtBdt(a.netBookValue)}</td>
                    <td className="px-2 py-1.5 text-center whitespace-nowrap print:hidden">
                      <AssetRowActions>
                        <AssetIconAction icon={<Eye />} label={`View ${a.assetTag} summary`} tone="primary" onClick={() => viewAsset(a)} />
                        <AssetIconAction icon={<ExternalLink />} label={`Open ${a.assetTag} profile`} tone="neutral" href={assetPaths.assetDetail(a.id)} />
                        <AssetIconAction icon={<Wrench />} label={`Log maintenance for ${a.assetTag}`} tone="warn" href={`${assetPaths.maintenance}?create=1&assetId=${encodeURIComponent(a.id)}`} />
                        <AssetIconAction icon={<ArrowLeftRight />} label={`Transfer ${a.assetTag}`} tone="neutral" href={`${assetPaths.transfers}?create=1&assetId=${encodeURIComponent(a.id)}`} />
                      </AssetRowActions>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-line font-bold">
                  <td colSpan={7} className="px-3 py-2 text-right">Grand Total</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(totalCost)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(totalNbv)}</td>
                  <td className="print:hidden" />
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      </div>

      <AssetDetailModal spec={viewSpec} onClose={() => setViewSpec(null)} />
    </div>
  );
}
