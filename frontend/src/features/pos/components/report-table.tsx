"use client";

import { LETTERHEAD_PRINT_CSS, letterheadHtml, printWhenReady } from "@/components/ui/print-letterhead";

/** Report output from the POS report APIs: columns, rows and a totals row. */
export type ColumnKind = "text" | "number" | "money" | "percent";
export interface ReportColumn {
  key: string;
  label: string;
  kind: ColumnKind;
  noTotal?: boolean;
}
export interface ReportData {
  columns: ReportColumn[];
  rows: Record<string, string | number>[];
  totals: Record<string, number>;
  note?: string;
}

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

export function formatCell(kind: ColumnKind, value: string | number | undefined): string {
  if (value === undefined || value === null || value === "") return kind === "text" ? "" : "0";
  if (typeof value === "string") return value;
  if (kind === "money") return money(value);
  if (kind === "percent") return `${value.toFixed(2)}%`;
  if (kind === "number") return qty(value);
  return String(value);
}

const numeric = (kind: ColumnKind) => kind !== "text";
const hasTotals = (data: ReportData) => Object.keys(data.totals).length > 0 && data.rows.length > 0;

/** The report as a table with a totals row. */
export function ReportTable({ data, empty = "No data for the chosen filters." }: { data: ReportData; empty?: string }) {
  return (
    <div className="overflow-x-auto rounded border border-line bg-surface shadow-2xs">
      <table className="w-full text-left text-xs">
        <thead className="sticky top-0 bg-control text-ink">
          <tr>
            <th className="w-12 p-2.5 font-semibold">SL</th>
            {data.columns.map((c) => (
              <th key={c.key} className={`whitespace-nowrap p-2.5 font-semibold ${numeric(c.kind) ? "text-right" : ""}`}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {data.rows.length === 0 ? (
            <tr>
              <td colSpan={data.columns.length + 1} className="p-8 text-center text-ink-faint">
                {empty}
              </td>
            </tr>
          ) : (
            data.rows.map((row, i) => (
              <tr key={i} className="hover:bg-control/50">
                <td className="p-2.5 text-ink-faint">{i + 1}</td>
                {data.columns.map((c) => (
                  <td key={c.key} className={`whitespace-nowrap p-2.5 ${numeric(c.kind) ? "text-right tabular-nums" : "text-ink"}`}>
                    {formatCell(c.kind, row[c.key])}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
        {hasTotals(data) && (
          <tfoot className="border-t-2 border-line bg-control/60 font-semibold text-ink">
            <tr>
              <td className="p-2.5" />
              {data.columns.map((c, i) => (
                <td key={c.key} className={`whitespace-nowrap p-2.5 ${numeric(c.kind) ? "text-right tabular-nums" : ""}`}>
                  {c.key in data.totals ? formatCell(c.kind, data.totals[c.key]) : i === 0 ? "Total" : ""}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** Downloads the report as a CSV file (opens in Excel). */
export function downloadReportCsv(data: ReportData, fileName: string) {
  const cell = (v: string | number | undefined) => {
    const s = v === undefined || v === null ? "" : String(v);
    // Guard against spreadsheet formulas in text cells.
    const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = [
    ["SL", ...data.columns.map((c) => c.label)].map(cell).join(","),
    ...data.rows.map((r, i) => [i + 1, ...data.columns.map((c) => r[c.key])].map(cell).join(",")),
  ];
  if (hasTotals(data)) lines.push(["Total", ...data.columns.map((c) => (c.key in data.totals ? data.totals[c.key] : ""))].map(cell).join(","));
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${fileName.replace(/[^\w.-]+/g, "_")}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

const esc = (value: string) => value.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Prints the report on the company letterhead (Print / Save as PDF). Returns false if pop-ups are blocked. */
export function printReport(data: ReportData, title: string, subtitle: string): boolean {
  const win = window.open("", "_blank", "width=1100,height=800");
  if (!win) return false;
  const head = ["SL", ...data.columns.map((c) => c.label)].map((h, i) => `<th class="${i > 0 && numeric(data.columns[i - 1].kind) ? "r" : ""}">${esc(h)}</th>`).join("");
  const body = data.rows
    .map(
      (r, i) =>
        `<tr><td>${i + 1}</td>${data.columns.map((c) => `<td class="${numeric(c.kind) ? "r" : ""}">${esc(formatCell(c.kind, r[c.key]))}</td>`).join("")}</tr>`,
    )
    .join("");
  const foot = hasTotals(data)
    ? `<tfoot><tr><td></td>${data.columns.map((c, i) => `<td class="${numeric(c.kind) ? "r" : ""}">${c.key in data.totals ? esc(formatCell(c.kind, data.totals[c.key])) : i === 0 ? "Total" : ""}</td>`).join("")}</tr></tfoot>`
    : "";
  win.document.write(`<!doctype html><html><head><title>${esc(title)}</title><style>
    ${LETTERHEAD_PRINT_CSS}
    @page { size: A4 ${data.columns.length > 7 ? "landscape" : "portrait"}; margin: 10mm; }
    body { font-family: Inter, Arial, sans-serif; font-size: 10px; color: #000; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #999; padding: 3px 5px; text-align: left; }
    th { background: #eef2f7; }
    .r { text-align: right; font-variant-numeric: tabular-nums; }
    tfoot td { font-weight: 700; background: #f5f5f5; }
    .note { margin: 0 0 8px; font-size: 10px; color: #333; }
  </style></head><body>
    ${letterheadHtml(title, subtitle)}
    ${data.note ? `<p class="note">${esc(data.note)}</p>` : ""}
    <table><thead><tr>${head}</tr></thead><tbody>${body || `<tr><td colspan="${data.columns.length + 1}">No data.</td></tr>`}</tbody>${foot}</table>
  </body></html>`);
  win.document.close();
  printWhenReady(win);
  return true;
}
