"use client";

import { ChevronDown, ChevronUp, Download, Printer, SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Card } from "@/components/ui/section";
import type { TerritoryFilters } from "../services/rtm.api";
import { TerritoryFields, nodeOf, type TerritoryValue } from "./sales-filters";

/**
 * The filter card the RTM Sales Reports share: Report Type, a "Filter By" line with what is
 * picked (it also folds the filters away), the filters, then View, Excel and Print/PDF.
 */

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number) => String(n).padStart(2, "0");
export const monthEnd = (y: number, m: number) => `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
export const monthStart = (y: number, m: number) => `${y}-${pad(m)}-01`;
export const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
export const showPct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v.toFixed(2)}%`);
export const pctOf = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null);
const now = new Date();
export const THIS_YEAR = String(now.getFullYear());
export const THIS_MONTH = String(now.getMonth() + 1);
export const YEARS = Array.from({ length: 7 }, (_, i) => String(now.getFullYear() - 5 + i));

export type TerritoryState = { data?: TerritoryFilters; error?: Error; reload: () => void };

/** The "Area" chip: the most specific picked node with its layer name. */
export function areaChip(territory: TerritoryState, area: TerritoryValue): [string, string | undefined] {
  const picked = nodeOf(area);
  const node = picked ? territory.data?.layers.flatMap((l) => l.nodes.map((n) => ({ ...n, layer: l.name }))).find((n) => n.id === picked) : undefined;
  return [node?.layer ?? "Area", node?.name];
}

/** National › … › Market, or a note while Sales Setup loads. */
export function AreaFields({ territory, officeId, value, onChange }: { territory: TerritoryState; officeId: string; value: TerritoryValue; onChange: (area: TerritoryValue) => void }) {
  if (territory.data) return <TerritoryFields withSr={false} selectClassName="w-full" value={value} onChange={onChange} territory={territory.data} />;
  return (
    <p className="flex items-center gap-2 self-end pb-2 text-xs text-ink-muted">
      {territory.error ? (
        <>
          Sales Setup did not load.
          <Button variant="ghost" size="sm" onClick={territory.reload}>
            Retry
          </Button>
        </>
      ) : (
        <>
          <Spinner className="size-3.5" /> {officeId ? "Loading Sales Setup…" : "Loading offices…"}
        </>
      )}
    </p>
  );
}

export function ReportFilters({ reportType, chips, children, onView, viewing, excel, printable }: {
  reportType: ReactNode;
  chips: [string, string | undefined | false][];
  children: ReactNode;
  onView: () => void;
  viewing: boolean;
  /** Absent without the Export permission. */
  excel?: { exporting: boolean; disabled: boolean; onClick: () => void };
  printable: boolean;
}) {
  const [open, setOpen] = useState(true);
  const shown = chips.filter((c): c is [string, string] => !!c[1]);
  return (
    <Card>
      <div className="flex flex-col gap-3 p-4">
        {reportType}

        <div className="flex items-center gap-2 border-y border-line py-1.5">
          <SlidersHorizontal aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
          <span className="text-xs font-medium text-ink-muted">Filter By</span>
          <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
            {shown.map(([label, value]) => (
              <Badge key={label} variant="neutral">
                {label}: {value}
              </Badge>
            ))}
          </div>
          <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-expanded={open} aria-label={open ? "Hide filters" : "Show filters"} title={open ? "Hide filters" : "Show filters"} onClick={() => setOpen((o) => !o)}>
            {open ? <ChevronUp /> : <ChevronDown />}
          </Button>
        </div>

        {open && <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">{children}</div>}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button variant="primary" loading={viewing} onClick={onView}>
            View
          </Button>
          {excel && (
            <Button loading={excel.exporting} disabled={excel.disabled} onClick={excel.onClick} title={excel.disabled ? "View a report first" : "Download as Excel"}>
              {!excel.exporting && <Download />} Excel
            </Button>
          )}
          <Button disabled={!printable} onClick={() => window.print()} title="Print, or save as PDF from the print dialog">
            <Printer /> Print/PDF
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** A checkbox filter ("Quantity Wise", "Distributor Wise"), lined up with the other fields. */
export function CheckFilter({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 self-end text-[13px] text-ink sm:min-h-8">
      <input type="checkbox" className="size-4 accent-blue-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
