"use client";

import { Trash2 } from "lucide-react";
import type { AssetDto } from "../types";
import { assetSelectCls } from "./AssetErpUi";

/**
 * Pick several assets for one document (allocate, transfer, return …): choose from the
 * dropdown to add a row, remove rows with the bin. Already-picked assets leave the dropdown.
 */
export function AssetMultiPicker({
  assets,
  value,
  onChange,
  placeholder = "Add asset",
  extraColumn,
}: {
  assets: AssetDto[];
  value: string[];
  onChange: (ids: string[]) => void;
  placeholder?: string;
  /** Optional extra cell per picked asset (e.g. its current custodian). */
  extraColumn?: { header: string; render: (asset: AssetDto) => React.ReactNode };
}) {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const picked = value.map((id) => byId.get(id)).filter((a): a is AssetDto => !!a);
  const remaining = assets.filter((a) => !value.includes(a.id));

  return (
    <div className="space-y-2">
      <select
        aria-label={placeholder}
        value=""
        onChange={(e) => {
          if (e.target.value) onChange([...value, e.target.value]);
        }}
        className={assetSelectCls}
      >
        <option value="">
          {placeholder} ({remaining.length} available)
        </option>
        {remaining.map((a) => (
          <option key={a.id} value={a.id}>
            {a.assetTag} — {a.assetName} ({a.categoryName})
          </option>
        ))}
      </select>

      {picked.length > 0 ? (
        <div className="overflow-x-auto rounded border border-line">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-line bg-[#edf3fb] text-left text-[11px] font-semibold dark:bg-blue-950/40">
                <th className="w-10 px-2 py-1.5 text-center">#</th>
                <th className="px-2 py-1.5">Asset Tag</th>
                <th className="px-2 py-1.5">Asset Name</th>
                <th className="px-2 py-1.5">Category</th>
                {extraColumn && <th className="px-2 py-1.5">{extraColumn.header}</th>}
                <th className="w-12 px-2 py-1.5">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {picked.map((a, index) => (
                <tr key={a.id} className="border-b border-line/60 last:border-0">
                  <td className="px-2 py-1 text-center text-ink-faint">{index + 1}</td>
                  <td className="px-2 py-1 font-mono font-semibold text-blue-700 dark:text-blue-400">{a.assetTag}</td>
                  <td className="px-2 py-1 font-medium text-ink">{a.assetName}</td>
                  <td className="px-2 py-1 text-ink-muted">{a.categoryName || "—"}</td>
                  {extraColumn && <td className="px-2 py-1 text-ink-muted">{extraColumn.render(a)}</td>}
                  <td className="px-2 py-1 text-center">
                    <button
                      type="button"
                      onClick={() => onChange(value.filter((id) => id !== a.id))}
                      aria-label={`Remove ${a.assetTag}`}
                      className="inline-flex size-7 items-center justify-center rounded text-ink-faint hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-[11px] text-ink-faint">No asset added yet. Choose one or more from the list above.</p>
      )}
    </div>
  );
}
