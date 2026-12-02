"use client";

import { RefreshCw, RotateCcw, Search, X } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { apiRequest } from "@/lib/api/client";

export type DateRangeOption = "today" | "yesterday" | "last7" | "thisWeek" | "thisMonth" | "lastMonth" | "custom";

export interface AnalyticsFilters {
  businessUnitIds: string[];
  officeIds: string[];
  departments: string[];
  dateRange: DateRangeOption;
  fromDate: string;
  toDate: string;
  /** Bumped by Apply / Refresh so every tab loads again even when nothing else changed. */
  refreshToken: number;
}

interface FilterOptions {
  businessUnits: { id: string; name: string }[];
  offices: { id: string; name: string; businessUnitId: string }[];
  departments: { id: string; name: string }[];
}

const dhakaDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" });
const shiftDay = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function computeDateRange(option: DateRangeOption): { from: string; to: string } {
  const today = dhakaDay.format(Date.now());
  if (option === "yesterday") return { from: shiftDay(today, -1), to: shiftDay(today, -1) };
  if (option === "last7") return { from: shiftDay(today, -6), to: today };
  if (option === "thisWeek") {
    // Week starts on Monday; the weekday is the Dhaka calendar day's.
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    return { from: shiftDay(today, -(weekday === 0 ? 6 : weekday - 1)), to: today };
  }
  if (option === "thisMonth") return { from: `${today.slice(0, 7)}-01`, to: today };
  if (option === "lastMonth") {
    const lastDay = shiftDay(`${today.slice(0, 7)}-01`, -1);
    return { from: `${lastDay.slice(0, 7)}-01`, to: lastDay };
  }
  return { from: today, to: today };
}

function defaultFilters(): AnalyticsFilters {
  const { from, to } = computeDateRange("today");
  return { businessUnitIds: [], officeIds: [], departments: [], dateRange: "today", fromDate: from, toDate: to, refreshToken: 0 };
}

/** URL for an analytics endpoint with the shared filters (and any extra params). */
export function analyticsUrl(endpoint: string, f: AnalyticsFilters, extra: Record<string, string> = {}) {
  const p = new URLSearchParams();
  p.set("fromDate", f.fromDate);
  p.set("toDate", f.toDate);
  for (const id of f.businessUnitIds) p.append("businessUnitId", id);
  for (const id of f.officeIds) p.append("officeId", id);
  for (const name of f.departments) p.append("department", name);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return `/api/hrm/workspace-analytics/${endpoint}?${p}`;
}

/** Resource key for a URL: changes on Apply / Refresh so the data loads again. */
export const analyticsKey = (url: string, f: AnalyticsFilters) => `${url}#${f.refreshToken}`;

export interface AnalyticsFilterState {
  draft: AnalyticsFilters;
  applied: AnalyticsFilters;
  options?: FilterOptions;
  lastRefresh: Date;
  dirty: boolean;
  set: (patch: Partial<AnalyticsFilters>) => void;
  apply: () => void;
  reset: () => void;
  refresh: () => void;
}

const sameFilters = (a: AnalyticsFilters, b: AnalyticsFilters) =>
  a.fromDate === b.fromDate &&
  a.toDate === b.toDate &&
  a.businessUnitIds.join() === b.businessUnitIds.join() &&
  a.officeIds.join() === b.officeIds.join() &&
  a.departments.join() === b.departments.join();

export function useAnalyticsFilters(): AnalyticsFilterState {
  const [draft, setDraft] = useState<AnalyticsFilters>(defaultFilters);
  const [applied, setApplied] = useState<AnalyticsFilters>(defaultFilters);
  const [lastRefresh, setLastRefresh] = useState(() => new Date());
  const optionsRes = useResource("analytics-filter-options", () => apiRequest<FilterOptions>("/api/hrm/workspace-analytics/options"));
  const options = optionsRes.data ?? undefined;

  const set = (patch: Partial<AnalyticsFilters>) => {
    setDraft((prev) => {
      const next = { ...prev, ...patch };
      if (patch.dateRange && patch.dateRange !== "custom") {
        const { from, to } = computeDateRange(patch.dateRange);
        next.fromDate = from;
        next.toDate = to;
      }
      // Picking business units drops chosen offices that belong to other units.
      if (patch.businessUnitIds && options && next.businessUnitIds.length > 0) {
        const allowed = new Set(options.offices.filter((o) => next.businessUnitIds.includes(o.businessUnitId)).map((o) => o.id));
        next.officeIds = next.officeIds.filter((id) => allowed.has(id));
      }
      return next;
    });
  };

  const load = (next: AnalyticsFilters) => {
    // A custom range typed backwards is swapped rather than rejected.
    const ordered = next.fromDate <= next.toDate ? next : { ...next, fromDate: next.toDate, toDate: next.fromDate };
    setDraft(ordered);
    setApplied((prev) => ({ ...ordered, refreshToken: prev.refreshToken + 1 }));
    setLastRefresh(new Date());
  };

  return {
    draft,
    applied,
    options,
    lastRefresh,
    dirty: !sameFilters(draft, applied),
    set,
    apply: () => load(draft),
    reset: () => load(defaultFilters()),
    refresh: () => load(applied),
  };
}

const RANGE_LABELS: Record<DateRangeOption, string> = {
  today: "Today",
  yesterday: "Yesterday",
  last7: "Last 7 Days",
  thisWeek: "This Week",
  thisMonth: "This Month",
  lastMonth: "Last Month",
  custom: "Custom",
};

const control = "h-8 rounded border border-line bg-surface px-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent/30";

export function AnalyticsFilterBar({ filters }: { filters: AnalyticsFilterState }) {
  const { draft, options, lastRefresh, dirty, set, apply, reset, refresh } = filters;
  const id = useId();

  const offices = (options?.offices ?? []).filter((o) => draft.businessUnitIds.length === 0 || draft.businessUnitIds.includes(o.businessUnitId));

  const chips: { key: string; kind: string; label: string; onRemove: () => void }[] = [];
  for (const buId of draft.businessUnitIds) {
    const bu = options?.businessUnits.find((b) => b.id === buId);
    if (bu) chips.push({ key: `bu:${buId}`, kind: "Business unit", label: bu.name, onRemove: () => set({ businessUnitIds: draft.businessUnitIds.filter((x) => x !== buId) }) });
  }
  for (const officeId of draft.officeIds) {
    const o = options?.offices.find((x) => x.id === officeId);
    if (o) chips.push({ key: `office:${officeId}`, kind: "Office", label: o.name, onRemove: () => set({ officeIds: draft.officeIds.filter((x) => x !== officeId) }) });
  }
  for (const name of draft.departments) {
    chips.push({ key: `dept:${name}`, kind: "Department", label: name, onRemove: () => set({ departments: draft.departments.filter((x) => x !== name) }) });
  }

  return (
    <div className="rounded border border-line bg-surface px-4 py-3 shadow-xs">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-range`} className="text-xs font-medium text-ink-muted">Date Range</label>
          <select id={`${id}-range`} className={control} value={draft.dateRange} onChange={(e) => set({ dateRange: e.target.value as DateRangeOption })}>
            {(Object.keys(RANGE_LABELS) as DateRangeOption[]).map((k) => (
              <option key={k} value={k}>{RANGE_LABELS[k]}</option>
            ))}
          </select>
        </div>
        {draft.dateRange === "custom" && (
          <>
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-from`} className="text-xs font-medium text-ink-muted">From</label>
              <input id={`${id}-from`} type="date" className={control} value={draft.fromDate} max={draft.toDate} onChange={(e) => e.target.value && set({ fromDate: e.target.value })} />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-to`} className="text-xs font-medium text-ink-muted">To</label>
              <input id={`${id}-to`} type="date" className={control} value={draft.toDate} min={draft.fromDate} onChange={(e) => e.target.value && set({ toDate: e.target.value })} />
            </div>
          </>
        )}
        <AddSelect
          id={`${id}-bu`}
          label="Business Unit"
          placeholder="All business units…"
          options={(options?.businessUnits ?? []).filter((b) => !draft.businessUnitIds.includes(b.id))}
          onAdd={(v) => set({ businessUnitIds: [...draft.businessUnitIds, v] })}
        />
        <AddSelect
          id={`${id}-office`}
          label="Office"
          placeholder="All offices…"
          options={offices.filter((o) => !draft.officeIds.includes(o.id))}
          onAdd={(v) => set({ officeIds: [...draft.officeIds, v] })}
        />
        <AddSelect
          id={`${id}-dept`}
          label="Department"
          placeholder="All departments…"
          options={(options?.departments ?? []).filter((d) => !draft.departments.includes(d.id))}
          onAdd={(v) => set({ departments: [...draft.departments, v] })}
        />
        <div className="ml-auto flex items-end gap-2">
          <Button type="submit" variant="primary">
            <Search /> Apply{dirty ? " *" : ""}
          </Button>
          <Button variant="ghost" onClick={reset}>
            <RotateCcw /> Reset
          </Button>
          <Button variant="ghost" size="icon" className="size-8" onClick={refresh} aria-label="Refresh data" title="Refresh data">
            <RefreshCw />
          </Button>
        </div>
      </form>
      {chips.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Selected filters">
          {chips.map((chip) => (
            <li key={chip.key} className="inline-flex items-center gap-0.5 rounded-full border border-accent/30 bg-accent-soft py-0.5 pl-2.5 text-xs text-accent-strong">
              {chip.label}
              <button
                type="button"
                onClick={chip.onRemove}
                aria-label={`Remove ${chip.kind.toLowerCase()} filter ${chip.label}`}
                className="inline-flex size-6 items-center justify-center rounded-full hover:bg-accent-line focus-visible:outline-2 focus-visible:outline-offset-1"
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1.5 text-right text-xs text-ink-faint">
        {dirty ? "Filters changed — press Apply. " : ""}Last refreshed: {lastRefresh.toLocaleTimeString()}
      </p>
    </div>
  );
}

function AddSelect({ id, label, placeholder, options, onAdd }: { id: string; label: string; placeholder: string; options: { id: string; name: string }[]; onAdd: (value: string) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-ink-muted">{label}</label>
      <select
        id={id}
        className={`${control} w-44`}
        value=""
        disabled={options.length === 0}
        onChange={(e) => {
          if (e.target.value) onAdd(e.target.value);
        }}
      >
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </select>
    </div>
  );
}
