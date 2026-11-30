"use client";

import { useState } from "react";
import { Printer, QrCode, Search } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";

export default function AssetLabelsPage() {
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const assets = useResource(`asset-labels-${search}`, () =>
    assetsApi.listAssets({ search: search || undefined })
  );
  const list = assets.data ?? [];
  const toPrint = selectedIds.length ? list.filter((a) => selectedIds.includes(a.id)) : list;

  const toggle = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-4 text-ink print:bg-white print:p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div>
          <h1 className="text-[15px] font-bold text-ink">Barcode / QR Property Labels</h1>
          <p className="text-[11px] text-ink-muted">Select assets to bulk-print thermal or A4 property identification stickers</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter assets..."
              className="h-8 w-52 rounded-md border border-line bg-surface pl-8 pr-2.5 text-xs text-ink"
            />
          </label>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!toPrint.length}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Printer className="size-3.5" /> Print Labels ({toPrint.length})
          </button>
        </div>
      </div>

      {assets.loading ? (
        <div className="rounded-lg border border-line bg-surface py-12 text-center">
          <Spinner label="Loading asset labels..." />
        </div>
      ) : !list.length ? (
        <div className="rounded-lg border border-line bg-surface py-12 text-center text-xs text-ink-faint">
          No assets registered yet. Register assets in Asset Registry to generate QR labels.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 print:grid-cols-3 print:gap-2">
          {toPrint.map((a) => {
            const checked = selectedIds.includes(a.id);
            const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=120x120&data=${encodeURIComponent(
              `${typeof window !== "undefined" ? window.location.origin : ""}${assetPaths.assetDetail(a.id)}`
            )}`;
            return (
              <div
                key={a.id}
                onClick={() => toggle(a.id)}
                className={`cursor-pointer rounded-xl border-2 bg-white p-3.5 text-slate-900 shadow-2xs transition-all print:border-slate-900 print:shadow-none ${
                  checked ? "border-blue-600 ring-2 ring-blue-500/20" : "border-slate-300 hover:border-blue-400"
                }`}
              >
                <div className="flex items-center justify-between border-b border-slate-200 pb-1.5 mb-2">
                  <div>
                    <div className="text-[9px] font-extrabold uppercase tracking-widest text-slate-500">Mariners Group</div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-blue-700">Property Identification</div>
                  </div>
                  <QrCode className="size-4 text-slate-400" />
                </div>
                <div className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={qrUrl} alt={a.assetTag} className="size-20 shrink-0 rounded border border-slate-200 p-0.5" />
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-extrabold text-slate-900 truncate">{a.assetTag}</div>
                    <div className="text-xs font-semibold text-slate-800 truncate mt-0.5">{a.assetName}</div>
                    <div className="text-[10.5px] text-slate-500 truncate mt-1">{a.categoryName}</div>
                    <div className="text-[10px] text-slate-500 truncate">{a.locationName || a.officeName || "Head Office"}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
