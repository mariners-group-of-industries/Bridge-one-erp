"use client";

import { useState } from "react";
import { Sparkles, CheckCheck, CalendarOff, RotateCcw } from "lucide-react";
import { useCalendars } from "../use-calendars";
import type { CalendarDefinition } from "../types";
import { CalendarQuickDetails } from "./CalendarQuickDetails";

interface BulkAssignToolbarProps {
  /** The id of the chosen calendar ("" = none). */
  selectedShift: string;
  onSelectShift: (calendarId: string) => void;
  onApplyToAll: (calendar: CalendarDefinition, mode: "all" | "working_days" | "selected_only") => void;
  /** The offices of the employees in view; only calendars they may use are offered. */
  officeNames: string[];
  /** Sets each employee's office off days (HR Governance › Off Day) to OFF. */
  onSetWeeklyOffs: () => void;
  onResetAll: () => void;
  selectedCount: number;
  totalFilteredCount: number;
  isAssignAll: boolean;
}

export function BulkAssignToolbar({
  selectedShift,
  onSelectShift,
  onApplyToAll,
  onSetWeeklyOffs,
  onResetAll,
  selectedCount,
  totalFilteredCount,
  isAssignAll,
  officeNames,
}: BulkAssignToolbarProps) {
  const [applyMode, setApplyMode] = useState<"working_days" | "all">("working_days");

  const { calendars } = useCalendars();
  // Every office's calendars, grouped by office (offices can share a code, e.g. "G"); the offices in view first.
  // Applying one still assigns it only to that office's employees (DynamicCalendarView › handleBulkApply).
  const regularCalendars = calendars.filter((c) => c.shortCode !== "OFF" && c.shortCode !== "HOL");
  const groups = [...new Set(regularCalendars.map((c) => c.office))]
    .sort((a, b) => Number(!officeNames.includes(a) && a !== "All") - Number(!officeNames.includes(b) && b !== "All") || a.localeCompare(b))
    .map((office) => ({ office, calendars: regularCalendars.filter((c) => c.office === office) }));
  const specialCalendars = calendars.filter((c) => c.shortCode === "OFF" || c.shortCode === "HOL");
  const selected = calendars.find((c) => c.id === selectedShift);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-surface p-3 shadow-2xs">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <Sparkles className="size-3.5 text-primary" />
            Quick Assign Shift:
          </span>
          <select
            value={selectedShift}
            onChange={(e) => onSelectShift(e.target.value)}
            className="h-8 text-xs font-medium rounded border border-line-strong bg-canvas px-2.5 text-ink focus:border-primary focus:outline-none"
          >
            <option value="">-- Choose Calendar --</option>
            {groups.map((g) => (
              <optgroup key={g.office} label={g.office === "All" ? "All offices" : `${g.office}${officeNames.includes(g.office) ? " (in view)" : ""}`}>
                {g.calendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    [{c.shortCode}] {c.calendarName} ({c.startTime} - {c.endTime}) · Grace {c.graceTime} · {c.minWorkHour} hrs
                  </option>
                ))}
              </optgroup>
            ))}
            {specialCalendars.length > 0 && (
              <optgroup label="Off / Holiday">
                {specialCalendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    [{c.shortCode}] {c.calendarName}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <label className="text-xs text-ink-muted">Scope:</label>
          <select
            value={applyMode}
            onChange={(e) => setApplyMode(e.target.value as "working_days" | "all")}
            className="h-8 text-xs rounded border border-line bg-surface px-2 text-ink focus:border-primary focus:outline-none"
          >
            <option value="working_days">Working Days (skip off days)</option>
            <option value="all">All Days in Month</option>
          </select>
        </div>

        <button
          type="button"
          disabled={!selected}
          onClick={() =>
            selected && onApplyToAll(selected, selectedCount > 0 && !isAssignAll ? "selected_only" : applyMode)
          }
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded text-xs font-semibold text-white bg-accent-strong hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs transition-colors"
        >
          <CheckCheck className="size-3.5" />
          {isAssignAll || selectedCount === 0
            ? `Apply to All (${totalFilteredCount} Employees)`
            : `Apply to Selected (${selectedCount} Employees)`}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onSetWeeklyOffs}
          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded text-xs font-medium border border-line bg-control text-ink hover:bg-hover transition-colors"
          title="Mark each office's weekly off days (HR Governance › Off Day; Friday without a rule) as OFF"
        >
          <CalendarOff className="size-3.5 text-danger" />
          Set Weekly Offs
        </button>

        <button
          type="button"
          onClick={onResetAll}
          className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded text-xs font-medium border border-line bg-surface text-ink-muted hover:text-ink hover:bg-hover transition-colors"
          title="Reset shifts to default office calendars"
        >
          <RotateCcw className="size-3.5" />
          Reset Defaults
        </button>
      </div>

      {/* The chosen calendar's timings, so HR sees what is being assigned. */}
      {selected && (
        <div className="basis-full border-t border-line pt-2.5" aria-live="polite">
          <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-ink">
            <span className={`inline-flex min-w-[28px] items-center justify-center rounded border px-1.5 py-0.5 text-[12px] font-bold ${selected.badgeBg} ${selected.badgeText} ${selected.badgeBorder}`}>{selected.shortCode}</span>
            {selected.calendarName}
            {selected.office !== "All" && !officeNames.includes(selected.office) && (
              <span className="text-[12px] font-medium text-amber-700 dark:text-amber-400">
                {selected.office} calendar: no employee in view belongs to {selected.office}, so applying it assigns nobody.
              </span>
            )}
          </div>
          <CalendarQuickDetails calendar={selected} />
        </div>
      )}
    </div>
  );
}
