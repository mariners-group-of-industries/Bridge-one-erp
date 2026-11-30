"use client";

import { useMemo, useState } from "react";
import { FileSpreadsheet, Printer } from "lucide-react";
import { useResource } from "@/hooks/use-resource";
import { assetsApi } from "@/features/assets/services/assets.api";
import { fmtBdt, type AssetDto } from "@/features/assets/types";
import {
  AssetDataTable,
  AssetField,
  AssetListHeader,
  AssetPageShell,
  AssetSectionCard,
  AssetStatusPill,
  assetSelectCls,
  type AssetTableColumn,
} from "@/features/assets/components/AssetErpUi";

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
    const map = new Map<string, { id: string; name: string; count: number; cost: number; dep: number; nbv: number }>();
    for (const a of assets) {
      const k = a.categoryName ?? "Uncategorized";
      const cur = map.get(k) ?? { id: k, name: k, count: 0, cost: 0, dep: 0, nbv: 0 };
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
        [
          "Asset Tag",
          "Asset Name",
          "Category",
          "Office",
          "Location",
          "Custodian",
          "Purchase Cost",
          "Net Book Value",
          "Allocation",
          "Condition",
        ]
          .map(esc)
          .join(","),
        ...assets.map((a) =>
          [
            a.assetTag,
            a.assetName,
            a.categoryName,
            a.officeName,
            a.locationName,
            a.custodianName,
            a.purchaseCost,
            a.netBookValue,
            a.allocationStatus,
            a.physicalCondition,
          ]
            .map(esc)
            .join(",")
        ),
      ];
    }
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), {
      href: url,
      download: `asset_${reportType.toLowerCase()}_${new Date().toISOString().slice(0, 10)}.csv`,
    });
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredAssets = useMemo(
    () => assets.filter((a) => (reportType === "EMPLOYEE_ASSETS" ? Boolean(a.custodianName) : true)),
    [assets, reportType]
  );

  const totalCost = filteredAssets.reduce((s, a) => s + a.purchaseCost, 0);
  const totalNbv = filteredAssets.reduce((s, a) => s + a.netBookValue, 0);

  const registerColumns: AssetTableColumn<AssetDto>[] = [
    {
      key: "tag",
      header: "Asset Tag",
      render: (a) => <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{a.assetTag}</span>,
    },
    {
      key: "name",
      header: "Asset Name",
      render: (a) => <span className="font-semibold text-ink dark:text-slate-100">{a.assetName}</span>,
    },
    { key: "cat", header: "Category", render: (a) => <span>{a.categoryName}</span> },
    { key: "cust", header: "Custodian", render: (a) => <span>{a.custodianName || "Unassigned"}</span> },
    { key: "loc", header: "Location", render: (a) => <span>{a.locationName || a.officeName || "—"}</span> },
    {
      key: "cond",
      header: "Condition",
      align: "center",
      render: (a) => <AssetStatusPill status={a.physicalCondition} />,
    },
    {
      key: "cost",
      header: "Purchase Cost",
      align: "right",
      render: (a) => <span className="tabular-nums whitespace-nowrap">{fmtBdt(a.purchaseCost)}</span>,
    },
    {
      key: "nbv",
      header: "Net Book Value",
      align: "right",
      render: (a) => (
        <span className="font-semibold text-ink dark:text-slate-100 tabular-nums whitespace-nowrap">
          {fmtBdt(a.netBookValue)}
        </span>
      ),
    },
  ];

  return (
    <AssetPageShell>
      <AssetListHeader
        title="Asset Reports & Analytics"
        subtitle="Fixed Asset Register, Category Valuation Summary, Custody & Condition Reports"
        count={reportType === "CATEGORY_SUMMARY" ? categorySummary.length : filteredAssets.length}
        extraActions={
          <>
            <button
              type="button"
              onClick={exportCsv}
              disabled={!assets.length}
              className="inline-flex h-8 items-center gap-1.5 rounded border border-line-strong dark:border-slate-700 bg-surface dark:bg-slate-800 px-3 text-xs font-medium text-ink dark:text-slate-200 hover:bg-control disabled:opacity-50 transition"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" /> Excel
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex h-8 items-center gap-1.5 rounded border border-line-strong dark:border-slate-700 bg-surface dark:bg-slate-800 px-3 text-xs font-medium text-ink dark:text-slate-200 hover:bg-control transition"
            >
              <Printer className="w-3.5 h-3.5" /> Print / PDF
            </button>
          </>
        }
      />

      <AssetSectionCard title="Filter By">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <AssetField label="Report Type">
            <select
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReportType)}
              className={assetSelectCls}
            >
              <option value="REGISTER">Fixed Asset Register</option>
              <option value="CATEGORY_SUMMARY">Category-wise Asset Summary</option>
              <option value="EMPLOYEE_ASSETS">Employee Custodian Report</option>
              <option value="CONDITION_REPORT">Asset Condition Report</option>
            </select>
          </AssetField>
          <AssetField label="Office / Branch">
            <select value={officeId} onChange={(e) => setOfficeId(e.target.value)} className={assetSelectCls}>
              <option value="">All Branches</option>
              {(masters.data?.offices ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </AssetField>
          <AssetField label="Asset Category">
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={assetSelectCls}>
              <option value="">All Categories</option>
              {(masters.data?.categories ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </AssetField>
        </div>
      </AssetSectionCard>

      <AssetSectionCard
        title={
          reportType === "CATEGORY_SUMMARY"
            ? "Category-wise Asset Summary"
            : reportType === "EMPLOYEE_ASSETS"
              ? "Employee Custodian Report"
              : reportType === "CONDITION_REPORT"
                ? "Asset Condition Report"
                : "Fixed Asset Register"
        }
        collapsible={false}
      >
        {reportType === "CATEGORY_SUMMARY" ? (
          <AssetDataTable
            loading={assetsRes.loading}
            rows={categorySummary}
            columns={[
              { key: "name", header: "Category", render: (c) => <span className="font-semibold text-ink dark:text-slate-100">{c.name}</span> },
              { key: "count", header: "Asset Count", align: "right", render: (c) => <span className="tabular-nums">{c.count}</span> },
              { key: "cost", header: "Purchase Cost", align: "right", render: (c) => <span className="tabular-nums">{fmtBdt(c.cost)}</span> },
              { key: "dep", header: "Accum. Depreciation", align: "right", render: (c) => <span className="tabular-nums">{fmtBdt(c.dep)}</span> },
              { key: "nbv", header: "Net Book Value", align: "right", render: (c) => <span className="font-bold tabular-nums">{fmtBdt(c.nbv)}</span> },
            ]}
            footer={
              categorySummary.length > 0 ? (
                <tr>
                  <td colSpan={2} className="py-2.5 px-3 text-right text-xs uppercase tracking-wide">
                    Grand Total
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-xs">{assets.length}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-xs">{fmtBdt(totalCost)}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-xs">{fmtBdt(totalCost - totalNbv)}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-xs text-blue-700 dark:text-blue-300">
                    {fmtBdt(totalNbv)}
                  </td>
                </tr>
              ) : undefined
            }
          />
        ) : (
          <AssetDataTable
            loading={assetsRes.loading}
            rows={filteredAssets}
            columns={registerColumns}
            footer={
              filteredAssets.length > 0 ? (
                <tr>
                  <td colSpan={7} className="py-2.5 px-3 text-right text-xs uppercase tracking-wide">
                    Grand Total
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-xs">{fmtBdt(totalCost)}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums text-xs text-blue-700 dark:text-blue-300">
                    {fmtBdt(totalNbv)}
                  </td>
                </tr>
              ) : undefined
            }
          />
        )}
      </AssetSectionCard>
    </AssetPageShell>
  );
}
