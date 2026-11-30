"use client";

import React from "react";
import { InfiniteScrollFooter, ScrollSentinel, useGrowingList } from "@/components/ui/infinite-scroll";
import { cn } from "@/lib/utils";

export interface TableColumn<T> {
  header: React.ReactNode;
  accessorKey?: keyof T | string;
  cell?: (row: T, index: number) => React.ReactNode;
  className?: string;
  headerClassName?: string;
}

export interface DataTableProps<T> {
  columns: TableColumn<T>[];
  data: T[];
  loading?: boolean;
  emptyMessage?: string;
  /** Rows added per scroll step. */
  pageSize?: number;
  compact?: boolean;
  tableClassName?: string;
  containerClassName?: string;
}

export function DataTable<T extends Record<string, any>>({
  columns,
  data,
  loading = false,
  emptyMessage = "No records found matching the active filters.",
  pageSize = 50,
  compact = false,
  tableClassName,
  containerClassName,
}: DataTableProps<T>) {
  // Infinite scroll: more rows join as the user nears the bottom of the table.
  const growing = useGrowingList(data, data.length, pageSize);
  const paginatedData = growing.shown;

  return (
    <div className="bg-surface rounded border border-line/90 shadow-2xs overflow-hidden flex flex-col h-full">
      <div className={cn("erp-table-container flex-1 min-h-0 overflow-auto", containerClassName)}>
        <table className={cn("erp-table", compact && "erp-table-compact", tableClassName)}>
          <thead>
            <tr>
              {columns.map((col, idx) => (
                <th key={idx} className={cn(col.headerClassName || col.className)}>
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={columns.length} className="text-center py-12 text-ink-faint">
                  <div className="inline-flex items-center gap-2">
                    <span className="w-4 h-4 border-2 border-sky-500 border-t-transparent rounded-full animate-spin"></span>
                    <span>Loading ERP records...</span>
                  </div>
                </td>
              </tr>
            ) : paginatedData.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="text-center py-12 text-ink-faint">
                  <div className="max-w-xs mx-auto">
                    <p className="text-xs font-medium text-ink-faint">{emptyMessage}</p>
                  </div>
                </td>
              </tr>
            ) : (
              paginatedData.map((row, rIdx) => (
                <tr key={row.id || rIdx} className="transition-colors hover:bg-canvas/70">
                  {columns.map((col, cIdx) => (
                    <td key={cIdx} className={col.className}>
                      {col.cell
                        ? col.cell(row, rIdx)
                        : col.accessorKey
                        ? String(row[col.accessorKey] ?? "")
                        : null}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
        {!loading && <ScrollSentinel shown={paginatedData.length} hasMore={growing.hasMore} onLoadMore={growing.loadMore} />}
      </div>

      {!loading && data.length > 0 && (
        <InfiniteScrollFooter
          className="shrink-0 px-3"
          shown={paginatedData.length}
          total={growing.total}
          hasMore={growing.hasMore}
          onLoadMore={growing.loadMore}
          observe={false}
        />
      )}
    </div>
  );
}
