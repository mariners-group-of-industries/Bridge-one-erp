"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronUp, Loader2, Plus, Search } from "lucide-react";

/** Hydration-safe hook to read URL query parameters once on mount (e.g. `?create=1&assetId=...`). */
export function useUrlPrefill(onParams: (sp: URLSearchParams) => void) {
  const cbRef = useRef(onParams);
  useEffect(() => {
    cbRef.current = onParams;
  });
  useEffect(() => {
    const timer = window.setTimeout(() => {
      cbRef.current(new URLSearchParams(window.location.search));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
}

/**
 * Shared BridgeOne ERP Enterprise Form & Table UI Kit for Asset Management.
 * Matches the exact visual grammar of Purchase `CreateRequisitionView.tsx`:
 * - Sticky white header bar with back button, title, Save & New (outline) and Save (primary blue)
 * - Collapsible white section cards with blue-tinted top-left tab pill (`bg-grid-head text-blue-700 border-b-2 border-blue-600`)
 * - Compact `h-8` form controls with red `*` required markers
 * - Crisp `bg-grid-head` uppercase table headers with automatic `SL` numbering
 */

export const assetInputCls =
  "w-full h-8 text-xs border border-line-strong dark:border-slate-700 rounded px-2.5 py-1 bg-surface dark:bg-slate-800 text-ink dark:text-slate-100 placeholder:text-ink-faint focus:outline-hidden focus:ring-1 focus:ring-blue-500 disabled:opacity-60 disabled:cursor-not-allowed";

export const assetSelectCls =
  "w-full h-8 text-xs border border-line-strong dark:border-slate-700 rounded px-2.5 py-1 bg-surface dark:bg-slate-800 text-ink dark:text-slate-100 focus:outline-hidden focus:ring-1 focus:ring-blue-500 disabled:opacity-60 disabled:cursor-not-allowed";

export const assetReadonlyCls =
  "w-full h-8 text-xs border border-line dark:border-slate-700 rounded px-2.5 py-1 bg-control dark:bg-slate-800/70 text-ink-muted dark:text-slate-400 cursor-not-allowed";

export const assetLabelCls =
  "block text-xs font-semibold text-ink-muted dark:text-slate-300 mb-1";

export function AssetField({
  label,
  required,
  className = "",
  children,
}: {
  label: string;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <label className={assetLabelCls}>
        {required && <span className="text-red-500 mr-0.5">*</span>}
        {label}
      </label>
      {children}
    </div>
  );
}

export function AssetPageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-canvas dark:bg-slate-950 p-3 md:p-5 text-ink dark:text-slate-100">
      {children}
    </div>
  );
}

export function AssetFormHeader({
  title,
  badge,
  onBack,
  onSave,
  onSaveAndNew,
  saving = false,
  saveLabel = "Save",
  saveAndNewLabel = "Save & New",
  extraActions,
}: {
  title: string;
  badge?: string;
  onBack: () => void;
  onSave: () => void;
  onSaveAndNew?: () => void;
  saving?: boolean;
  saveLabel?: string;
  saveAndNewLabel?: string;
  extraActions?: React.ReactNode;
}) {
  return (
    <div
      data-sticky-head
      className="sticky top-14 z-20 -mx-3 -mt-3 px-3 pt-3 pb-3 md:-mx-5 md:-mt-5 md:px-5 md:pt-5 bg-canvas dark:bg-slate-950"
    >
      <div className="bg-surface dark:bg-slate-900 border border-line/90 dark:border-slate-800 rounded px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="h-8 w-8 rounded border border-line-strong dark:border-slate-700 flex items-center justify-center text-ink-muted dark:text-slate-300 hover:bg-canvas dark:hover:bg-slate-800 transition"
            title="Back"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <h1 className="text-base font-bold text-ink dark:text-white tracking-tight flex items-center gap-2">
            <span>{title}</span>
            {badge && (
              <span className="font-mono text-xs font-semibold text-blue-700 dark:text-blue-300 bg-grid-head dark:bg-blue-950/60 px-2 py-0.5 rounded">
                {badge}
              </span>
            )}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          {extraActions}
          {onSaveAndNew && (
            <button
              type="button"
              onClick={onSaveAndNew}
              disabled={saving}
              className="h-8 px-4 border border-[#2563eb] text-primary hover:bg-blue-50 dark:hover:bg-blue-950 font-semibold text-xs rounded transition flex items-center gap-1.5 disabled:opacity-50"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {saveAndNewLabel}
            </button>
          )}
          <button
            type="button"
            onClick={onSave}
            disabled={saving}
            className="h-8 px-5 bg-[#2563eb] hover:bg-blue-700 text-white font-semibold text-xs rounded transition flex items-center gap-1.5 shadow-2xs disabled:opacity-50"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function AssetListHeader({
  title,
  subtitle,
  count,
  createLabel,
  onCreate,
  extraActions,
}: {
  title: string;
  subtitle?: string;
  count?: number;
  createLabel?: string;
  onCreate?: () => void;
  extraActions?: React.ReactNode;
}) {
  return (
    <div className="bg-surface dark:bg-slate-900 border border-line/90 dark:border-slate-800 rounded px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs mb-3">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-base font-bold text-ink dark:text-white tracking-tight">{title}</h1>
          {typeof count === "number" && (
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-grid-head dark:bg-blue-950/60 text-blue-700 dark:text-blue-300">
              {count}
            </span>
          )}
        </div>
        {subtitle && <p className="text-[11px] text-ink-muted dark:text-slate-400 mt-0.5">{subtitle}</p>}
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        {extraActions}
        {createLabel && onCreate && (
          <button
            type="button"
            onClick={onCreate}
            className="h-8 px-4 bg-[#2563eb] hover:bg-blue-700 text-white font-semibold text-xs rounded transition flex items-center gap-1.5 shadow-2xs"
          >
            <Plus className="w-3.5 h-3.5" />
            {createLabel}
          </button>
        )}
      </div>
    </div>
  );
}

export function AssetSectionCard({
  title,
  collapsible = true,
  defaultCollapsed = false,
  headerRight,
  noPadding = false,
  children,
}: {
  title: string;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  headerRight?: React.ReactNode;
  noPadding?: boolean;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  return (
    <div className="bg-surface dark:bg-slate-900 border border-line/90 dark:border-slate-800 rounded shadow-2xs overflow-hidden mb-3">
      <div className="flex items-center justify-between border-b border-line dark:border-slate-800 bg-surface dark:bg-slate-900 px-3 pt-2">
        <div className="flex items-center gap-2">
          <div className="px-4 py-2 text-xs font-semibold rounded-t bg-grid-head dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-b-2 border-blue-600">
            {title}
          </div>
        </div>
        <div className="flex items-center gap-2 pb-1">
          {headerRight}
          {collapsible && (
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              className="p-1.5 text-ink-faint hover:text-ink-muted dark:hover:text-slate-300 rounded transition"
              title={collapsed ? "Expand" : "Collapse"}
            >
              {collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
            </button>
          )}
        </div>
      </div>

      {!collapsed && <div className={noPadding ? "" : "p-4 md:p-5"}>{children}</div>}
    </div>
  );
}

export function AssetSearchInput({
  value,
  onChange,
  placeholder = "Search...",
  className = "w-64",
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Search className="w-3.5 h-3.5 text-ink-faint absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full h-8 text-xs border border-line-strong dark:border-slate-700 rounded pl-8 pr-2.5 bg-surface dark:bg-slate-800 text-ink dark:text-slate-100 placeholder:text-ink-faint focus:outline-hidden focus:ring-1 focus:ring-blue-500"
      />
    </div>
  );
}

export interface AssetTableColumn<T> {
  key: string;
  header: string;
  align?: "left" | "center" | "right";
  width?: string;
  render: (row: T, index: number) => React.ReactNode;
}

export function AssetDataTable<T extends { id: string }>({
  columns,
  rows,
  loading = false,
  emptyText = "No records found.",
  showSl = true,
  footer,
}: {
  columns: AssetTableColumn<T>[];
  rows: T[];
  loading?: boolean;
  emptyText?: string;
  showSl?: boolean;
  footer?: React.ReactNode;
}) {
  const colSpan = columns.length + (showSl ? 1 : 0);

  return (
    <div className="overflow-x-auto rounded border border-line dark:border-slate-800 bg-surface dark:bg-slate-900">
      <table className="w-full text-left text-xs text-ink-muted dark:text-slate-300 border-collapse">
        <thead className="bg-grid-head dark:bg-slate-800 border-b border-line dark:border-slate-700 text-[11px] font-semibold text-ink dark:text-slate-100 uppercase tracking-wider">
          <tr>
            {showSl && <th className="py-2.5 px-3 w-12 text-center">SL</th>}
            {columns.map((col) => (
              <th
                key={col.key}
                style={col.width ? { width: col.width } : undefined}
                className={`py-2.5 px-3 whitespace-nowrap ${
                  col.align === "right"
                    ? "text-right"
                    : col.align === "center"
                      ? "text-center"
                      : "text-left"
                }`}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/80 dark:divide-slate-800">
          {loading ? (
            <tr>
              <td colSpan={colSpan} className="py-10 text-center text-ink-faint">
                <span className="inline-flex items-center gap-2 text-xs">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                  Loading records...
                </span>
              </td>
            </tr>
          ) : rows.length === 0 ? (
            <tr>
              <td colSpan={colSpan} className="py-10 text-center text-ink-faint text-xs">
                {emptyText}
              </td>
            </tr>
          ) : (
            rows.map((row, index) => (
              <tr
                key={row.id}
                className="hover:bg-blue-50/40 dark:hover:bg-slate-800/60 transition-colors"
              >
                {showSl && (
                  <td className="py-2.5 px-3 text-center text-[11px] font-medium text-ink-faint">
                    {index + 1}
                  </td>
                )}
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={`py-2.5 px-3 align-middle ${
                      col.align === "right"
                        ? "text-right"
                        : col.align === "center"
                          ? "text-center"
                          : "text-left"
                    }`}
                  >
                    {col.render(row, index)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
        {footer && (
          <tfoot className="bg-grid-head/50 dark:bg-slate-800/70 border-t border-line dark:border-slate-700 font-semibold text-ink dark:text-slate-100">
            {footer}
          </tfoot>
        )}
      </table>
    </div>
  );
}

const STATUS_STYLES: Record<string, string> = {
  AVAILABLE: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800",
  ALLOCATED: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800",
  ACTIVE: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800",
  APPROVED: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800",
  COMPLETED: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800",
  POSTED: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800",
  RETURNED: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800",
  PENDING: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800",
  DRAFT: "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
  IN_PROGRESS: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800",
  IN_TRANSIT: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800",
  UNDER_MAINTENANCE: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800",
  MAINTENANCE: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800",
  DAMAGED: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800",
  MISSING: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800",
  REJECTED: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800",
  EXPIRED: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800",
  DISPOSED: "bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700",
  WRITTEN_OFF: "bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700",
  FULFILLED: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800",
  ORDERED: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800",
  PARTIAL_RECEIVED: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800",
  RECEIVED: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800",
  PROCUREMENT_REQUESTED: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800",
  PENDING_APPROVAL: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800",
  PENDING_DISPOSAL: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800",
  TRANSFERRED: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800",
  OPEN: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800",
  CLOSED: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800",
  URGENT: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800",
  HIGH: "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-800",
  NORMAL: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800",
  LOW: "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700",
};

export function AssetStatusPill({ status }: { status?: string | null }) {
  const key = (status || "DRAFT").toUpperCase();
  const cls =
    STATUS_STYLES[key] ||
    "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-semibold tracking-wide whitespace-nowrap ${cls}`}
    >
      {key.replace(/_/g, " ")}
    </span>
  );
}

/** "Stage 1/3: Manager" under the status of a document waiting for multilayer approval. */
export function AssetApprovalStage({ status, stage }: { status: string; stage?: { stageNo: number; stages: number; name: string } | null }) {
  if (status !== "PENDING_APPROVAL" || !stage) return null;
  return (
    <div className="mt-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
      Stage {stage.stageNo}/{stage.stages}: {stage.name}
    </div>
  );
}
