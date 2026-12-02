"use client";

import { Search } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { apiRequest } from "@/lib/api/client";
import { analyticsKey, analyticsUrl, type AnalyticsFilters } from "./AnalyticsFilterBar";

interface DeptCounts {
  total: number;
  present: number;
  onLeave: number;
  onMovement: number;
  absent: number;
  attendanceRate: number | null;
  totalSalary: number;
  avgSalary: number;
}

interface DeptRow extends DeptCounts {
  department: string;
  offices: string;
}

interface DeptData {
  rows: DeptRow[];
  /** Across every matching department, not just this page. */
  totals: DeptCounts;
  total: number;
  page: number;
  pageSize: number;
  fromDate: string;
  toDate: string;
}

const money = (v: number) =>
  v > 0
    ? v.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 0 })
    : "—";

const rateTone = (rate: number) => (rate >= 90 ? "text-success" : rate >= 75 ? "text-warning" : "text-danger");

/** Rendered with key={refreshToken}, so Apply / Refresh starts again from page 1. */
export function DepartmentAnalyticsTab({ filters }: { filters: AnalyticsFilters }) {
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const url = analyticsUrl("departments", filters, { page: String(page), pageSize: "20", ...(search ? { search } : {}) });
  const res = useResource(analyticsKey(url, filters), () => apiRequest<DeptData>(url));

  const totalPages = res.data ? Math.ceil(res.data.total / res.data.pageSize) : 0;

  return (
    <div className="flex flex-col gap-4 p-4">
      {/* Search */}
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(searchText.trim());
          setPage(1);
        }}
      >
        <input
          type="search"
          aria-label="Search department"
          className="h-8 w-56 rounded border border-line bg-surface px-3 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-accent/30"
          placeholder="Search department…"
          value={searchText}
          onChange={(e) => {
            setSearchText(e.target.value);
            if (e.target.value === "") { setSearch(""); setPage(1); }
          }}
        />
        <Button type="submit" size="sm"><Search className="size-3.5" /> Search</Button>
      </form>

      {res.error ? (
        <ErrorState message={res.error.message} onRetry={res.reload} />
      ) : !res.data ? (
        <LoadingState label="Loading departments…" />
      ) : res.data.rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-ink-faint">
          {search ? `No departments matching "${search}".` : "No department data available."}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-md border border-line">
            <table className="data-grid w-full min-w-max">
              <thead>
                <tr>
                  {[
                    "SL", "Department", "Office(s)", "Total", "Present", "On Leave", "On Movement",
                    "Absent", "Rate", "Total Salary (৳)", "Avg Salary (৳)",
                  ].map((h) => (
                    <th key={h} scope="col" className="sticky top-0 z-10 px-2.5 py-2 text-left">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {res.data.rows.map((row, idx) => (
                  <tr key={row.department} className="hover:bg-grid-hover">
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-ink-faint">
                      {(res.data!.page - 1) * res.data!.pageSize + idx + 1}
                    </td>
                    <td className="px-2.5 py-1.5 font-medium">{row.department}</td>
                    <td className="max-w-40 truncate px-2.5 py-1.5 text-sm text-ink-muted" title={row.offices}>
                      {row.offices || "—"}
                    </td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums font-medium">{row.total}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-success">{row.present}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-warning">{row.onLeave}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-warning">{row.onMovement}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums text-danger">{row.absent}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">
                      {row.attendanceRate !== null ? <span className={rateTone(row.attendanceRate)}>{row.attendanceRate}%</span> : "N/A"}
                    </td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{money(row.totalSalary)}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">{money(row.avgSalary)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td />
                  <td className="px-2.5 py-1.5" colSpan={2}>
                    Total ({res.data.total} departments)
                  </td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{res.data.totals.total}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums text-success">{res.data.totals.present}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums text-warning">{res.data.totals.onLeave}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums text-warning">{res.data.totals.onMovement}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums text-danger">{res.data.totals.absent}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">
                    {res.data.totals.attendanceRate !== null ? <span className={rateTone(res.data.totals.attendanceRate)}>{res.data.totals.attendanceRate}%</span> : "N/A"}
                  </td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{money(res.data.totals.totalSalary)}</td>
                  <td className="px-2.5 py-1.5 text-right tabular-nums">{money(res.data.totals.avgSalary)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-sm">
              <span className="text-ink-muted">
                Page {res.data.page} of {totalPages} · {res.data.total} departments
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button size="sm" variant="ghost" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                  Next
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
