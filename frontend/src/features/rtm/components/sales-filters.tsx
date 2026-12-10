"use client";

import { Check, ChevronsUpDown, Eye, FileSpreadsheet, Search } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { CONTROL, SelectField } from "@/components/ui/form-field";
import { Card } from "@/components/ui/section";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/shadcn/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/shadcn/popover";
import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { exportList, rtmApi, type TerritoryFilters } from "../services/rtm.api";
import { options } from "./kit";

// Filters and list frame shared by Retail Order, Delivery and Collection.

export interface TerritoryValue {
  basePointId: string;
  routeId: string;
  marketId: string;
  srId: string;
  /** The deepest pick above the base point (National, Division, Territory …), to narrow the lists below it. */
  aboveId?: string;
}

export const EMPTY_TERRITORY: TerritoryValue = { basePointId: "", routeId: "", marketId: "", srId: "", aboveId: "" };

/** The most specific node picked (market › route › base point › the layers above). */
export const nodeOf = (v: TerritoryValue) => v.marketId || v.routeId || v.basePointId || v.aboveId || "";

export function useTerritory() {
  return useResource("rtm-territory", () => rtmApi.get<TerritoryFilters>("territory"));
}

type LayerKind = "above" | "basePoint" | "route" | "market" | "below";

/**
 * Whether enough of the area is picked for the RTM sales lists: down to the
 * Territory (the last layer above the Base Point), or anything below it.
 */
export function areaReady(territory: TerritoryFilters | undefined, v: TerritoryValue) {
  if (v.basePointId || v.routeId || v.marketId) return true;
  if (!v.aboveId || !territory) return false;
  const bp = new Set(territory.basePoints.map((n) => n.id));
  const bpLevel = territory.layers.find((l) => l.nodes.some((n) => bp.has(n.id)))?.level;
  const level = territory.layers.find((l) => l.nodes.some((n) => n.id === v.aboveId))?.level;
  return bpLevel !== undefined && level !== undefined && level === bpLevel - 1;
}

/**
 * Every layer of the Sales Setup tree, as on Sales Setup: National › Division ›
 * Territory › Base Point › Route › Market, then Sales Force. Each list holds only
 * what is under the picks above it; picking a layer clears the ones below. The
 * value keeps Base Point, Route and Market (what the lists filter on) and the
 * deepest pick above the base point.
 */
export function TerritoryFields({ value, onChange, territory, withSr = true, required = false, toBasePoint = false, fromBasePoint = false, basePointOnly = false, selectClassName = "w-44" }: { value: TerritoryValue; onChange: (v: TerritoryValue) => void; territory: TerritoryFilters | undefined; withSr?: boolean; /** Base Point, Route and Market must be picked (the lists need a market). */ required?: boolean; /** Stop at Base Point (no Route / Market selects). */ toBasePoint?: boolean; /** Start at Base Point (no National, Division or Territory selects). */ fromBasePoint?: boolean; /** Only the Base Point select (no National, Division, Territory, Route or Market). */ basePointOnly?: boolean; /** Width of each select (default w-44). */ selectClassName?: string }) {
  const startAtBase = fromBasePoint || basePointOnly;
  const stopAtBase = toBasePoint || basePointOnly;
  const layers = territory?.layers ?? [];
  const sets = {
    basePoint: new Set((territory?.basePoints ?? []).map((n) => n.id)),
    route: new Set((territory?.routes ?? []).map((n) => n.id)),
    market: new Set((territory?.markets ?? []).map((n) => n.id)),
  };
  const kindOf = (layer: (typeof layers)[number]): LayerKind => {
    for (const k of ["basePoint", "route", "market"] as const) if (layer.nodes.some((n) => sets[k].has(n.id))) return k;
    const bpLevel = layers.find((l) => l.nodes.some((n) => sets.basePoint.has(n.id)))?.level ?? Infinity;
    return layer.level < bpLevel ? "above" : "below";
  };
  const pathOf = new Map(layers.flatMap((l) => l.nodes.map((n) => [n.id, n.path] as const)));
  const deepest = nodeOf(value);
  const path = deepest ? (pathOf.get(deepest) ?? []) : [];
  // The node picked on a layer: on the path of the deepest pick.
  const pickedOn = (layer: (typeof layers)[number]) => layer.nodes.find((n) => path.includes(n.id))?.id ?? "";
  const shown = layers.filter((l) => {
    const kind = kindOf(l);
    if (kind === "below") return false;
    if (startAtBase && kind === "above") return false;
    if (stopAtBase && (kind === "route" || kind === "market")) return false;
    return true;
  });

  const keepSr = (next: TerritoryValue) => {
    const n = nodeOf(next);
    const sr = territory?.salesForce.find((s) => s.id === value.srId);
    return { ...next, srId: sr && (!n || sr.nodeIds.includes(n)) ? value.srId : "" };
  };
  const pick = (index: number, id: string) => {
    // Cleared: fall back to the pick on the layer above.
    const target = id || (index > 0 ? pickedOn(shown[index - 1]) : "");
    const targetKind = target ? kindOf(layers.find((l) => l.nodes.some((n) => n.id === target))!) : "above";
    const next: TerritoryValue = { basePointId: "", routeId: "", marketId: "", srId: value.srId, aboveId: "" };
    if (!target) return onChange(keepSr(next));
    const targetPath = pathOf.get(target) ?? [];
    const onPath = (k: "basePoint" | "route" | "market") => targetPath.find((p) => sets[k].has(p)) ?? "";
    if (targetKind === "above") next.aboveId = target;
    else {
      next.basePointId = onPath("basePoint");
      next.routeId = onPath("route");
      next.marketId = onPath("market");
    }
    onChange(keepSr(next));
  };

  const salesForce = (territory?.salesForce ?? []).filter((s) => !deepest || s.nodeIds.includes(deepest));
  return (
    <>
      {shown.map((layer, i) => {
        const above = i > 0 ? pickedOn(shown[i - 1]) : "";
        // As on Sales Setup: a layer opens once the one above is picked (the top one always).
        const open = i === 0 || !!above;
        const nodes = above ? layer.nodes.filter((n) => n.path.includes(above)) : layer.nodes;
        const kind = kindOf(layer);
        // National, Division and Territory are required (or the Base Point, when the selects
        // start there); Route and Market narrow further.
        const isRequired = required && (kind === "above" || (startAtBase && kind === "basePoint"));
        const placeholder = !open ? `Pick a ${shown[i - 1]?.name.toLowerCase()} first` : nodes.length ? (isRequired ? `Select ${layer.name.toLowerCase()}` : `All`) : `None here`;
        // Base Point: a long list, so you can type to find one (name or code).
        if (kind === "basePoint")
          return (
            <SearchSelect
              key={layer.id}
              label={layer.name}
              className={selectClassName}
              required={isRequired}
              value={pickedOn(layer)}
              disabled={!open}
              placeholder={placeholder}
              noun={layer.name.toLowerCase()}
              onChange={(id) => pick(i, id)}
              items={nodes}
            />
          );
        return (
          <SelectField
            key={layer.id}
            label={layer.name}
            className={selectClassName}
            required={isRequired}
            value={pickedOn(layer)}
            disabled={!open}
            title={open ? undefined : `Pick a ${shown[i - 1]?.name.toLowerCase()} first`}
            onChange={(e) => pick(i, e.target.value)}
            options={options(nodes, (n) => n.name, (n) => n.id, placeholder)}
          />
        );
      })}
      {withSr && (
        <SelectField
          label="Sales Force"
          className="w-56"
          value={value.srId}
          onChange={(e) => onChange({ ...value, srId: e.target.value })}
          options={options(salesForce, (s) => `${s.code} · ${s.name}`, (s) => s.id, deepest && salesForce.length === 0 ? "No sales force here" : "All sales force")}
        />
      )}
    </>
  );
}

/**
 * A select you can type into (name or code), for long lists such as Base Points. The first
 * entry, shown until you type, clears the pick and reads `placeholder` ("All", "Select …").
 */
export function SearchSelect({ label, value, onChange, items, placeholder, noun, required = false, disabled = false, className }: {
  label: string;
  value: string;
  onChange: (id: string) => void;
  items: readonly { id: string; code: string; name: string }[];
  placeholder: string;
  /** What is picked ("base point"), for the search and empty texts. */
  noun: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const id = useId();
  const picked = items.find((n) => n.id === value);
  const q = query.trim().toLowerCase();
  const matches = (q ? items.filter((n) => `${n.name} ${n.code}`.toLowerCase().includes(q)) : items).slice(0, PICKER_LIMIT);
  const choose = (next: string) => {
    onChange(next);
    setOpen(false);
    setQuery("");
  };
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <label htmlFor={id} className="text-xs font-semibold text-ink-muted">
        {label}
        {required && (
          <span className="ml-0.5 text-danger" aria-hidden="true">
            *
          </span>
        )}
      </label>
      <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQuery(""); }}>
        <PopoverTrigger asChild>
          <button id={id} type="button" disabled={disabled} title={disabled ? placeholder : undefined} className={cn(CONTROL, "flex h-8 items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60 pointer-coarse:h-11")}>
            <span className={cn("truncate", !picked && "text-ink-muted")}>{picked ? picked.name : placeholder}</span>
            <ChevronsUpDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-faint" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-64 p-0">
          <Command shouldFilter={false}>
            <CommandInput placeholder={`Search ${noun} name or code…`} value={query} onValueChange={setQuery} />
            <CommandList>
              <CommandEmpty>No {noun} found.</CommandEmpty>
              <CommandGroup>
                {!q && (
                  <CommandItem value="__none" onSelect={() => choose("")}>
                    <Check className={cn("size-3.5", !value ? "opacity-100" : "opacity-0")} />
                    <span className="text-ink-muted">{placeholder}</span>
                  </CommandItem>
                )}
                {matches.map((n) => (
                  <CommandItem key={n.id} value={n.id} onSelect={() => choose(n.id)}>
                    <Check className={cn("size-3.5 shrink-0", value === n.id ? "opacity-100" : "opacity-0")} />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-ink">{n.name}</span>
                      <span className="truncate font-mono text-[11px] text-ink-faint">{n.code}</span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
              {matches.length === PICKER_LIMIT && <p className="px-2 py-1.5 text-[11px] text-ink-faint">Showing the first {PICKER_LIMIT}. Type to narrow.</p>}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}

/**
 * Filters edited on screen, applied on "View". `view()` applies the draft; when it
 * is already applied, `onSame` runs instead (load the same filters again).
 */
export function useViewFilters<T extends object>(initial: T) {
  const [draft, setDraft] = useState(initial);
  const [applied, setApplied] = useState(initial);
  const key = JSON.stringify(applied);
  return {
    draft,
    set: (patch: Partial<T>) => setDraft((d) => ({ ...d, ...patch })),
    applied,
    key,
    view: (onSame: () => void) => (JSON.stringify(draft) === key ? onSame() : setApplied(draft)),
  };
}

export function ViewButton({ loading, onClick }: { loading: boolean; onClick: () => void }) {
  return (
    <Button variant="primary" loading={loading} onClick={onClick} className="mb-px">
      {!loading && <Eye />} View
    </Button>
  );
}

export type ExportCell = string | number | null;

export interface ExportFile<T> {
  title: string;
  headers: string[];
  row: (r: T, index: number) => ExportCell[];
}

/** Downloads rows as Excel through `/api/rtm/<page>/export`; errors show as a toast. */
export function useListExport<T>(page: string, file: ExportFile<T>) {
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const download = async (rows: readonly T[]) => {
    setExporting(true);
    try {
      await exportList(page, file.title, file.headers, rows.map(file.row));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setExporting(false);
    }
  };
  return { exporting, download };
}

/** A list with its title on the left and outlet search + Excel download on the top right. */
export function ListCard<T>({
  title,
  rows,
  query,
  onQuery,
  placeholder = "Search outlet…",
  exportPage,
  exportFile,
  canExport,
  children,
}: {
  title: string;
  /** Rows after search: what is shown and exported. */
  rows: readonly T[];
  query: string;
  onQuery: (q: string) => void;
  placeholder?: string;
  /** RTM page path segment ("retail-order"): the export uses that page's permission. */
  exportPage: string;
  exportFile: ExportFile<T>;
  canExport: boolean;
  children: ReactNode;
}) {
  const { exporting, download: save } = useListExport(exportPage, exportFile);
  const download = () => save(rows);
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <h2 className="mr-auto text-sm font-semibold text-ink">
          {title} <span className="ml-1 text-xs font-medium text-ink-muted tabular-nums">{rows.length}</span>
        </h2>
        <label className="relative w-full sm:w-64">
          <span className="sr-only">{placeholder}</span>
          <Search aria-hidden="true" className="pointer-events-none absolute top-2 left-2 size-4 text-ink-faint" />
          <input type="search" value={query} placeholder={placeholder} onChange={(e) => onQuery(e.target.value)} className={cn(CONTROL, "h-8 pl-7")} />
        </label>
        {canExport && (
          <Button onClick={download} loading={exporting} disabled={rows.length === 0} title={rows.length === 0 ? "Nothing to export" : "Download as Excel"}>
            {!exporting && <FileSpreadsheet />} Excel
          </Button>
        )}
      </div>
      {children}
    </Card>
  );
}

/** Rows whose outlet (name, code or mobile) matches the search. */
export const searchOutlets = <T extends { outletName: string; outletCode: string; outletPhone: string | null }>(rows: readonly T[] | undefined, query: string) => {
  const q = query.trim().toLowerCase();
  if (!rows) return [];
  return q ? rows.filter((r) => `${r.outletName} ${r.outletCode} ${r.outletPhone ?? ""}`.toLowerCase().includes(q)) : rows;
};

/** A small icon button for a row's Action cell. */
export function RowAction({ label, icon, onClick, disabled, loading, tone }: { label: string; icon: ReactNode; onClick: () => void; disabled?: boolean; loading?: boolean; tone?: "danger" }) {
  return (
    <Button variant="ghost" size="icon" aria-label={label} title={label} onClick={onClick} disabled={disabled} loading={loading} className={cn(tone === "danger" && "hover:text-danger")}>
      {!loading && icon}
    </Button>
  );
}

/**
 * One select per territory layer (National › Division › … › Market, as configured),
 * plus Sales Rep. `value` maps layer id → node id; picking a node clears the
 * layers below it, and each list shows only nodes under the picks above.
 */
export function LayerFields({ value, srId, onChange, territory, srLabel = "Sales Rep", withSr = true }: { value: Record<string, string>; srId: string; onChange: (layers: Record<string, string>, srId: string) => void; territory: TerritoryFilters | undefined; srLabel?: string; withSr?: boolean }) {
  const layers = territory?.layers ?? [];
  const deepest = (upTo: number) => {
    for (let i = upTo - 1; i >= 0; i--) if (value[layers[i].id]) return value[layers[i].id];
    return "";
  };
  const node = deepest(layers.length);
  const salesForce = (territory?.salesForce ?? []).filter((s) => !node || s.nodeIds.includes(node));
  const pick = (index: number, id: string) => {
    const next: Record<string, string> = {};
    layers.forEach((l, i) => {
      if (i < index && value[l.id]) next[l.id] = value[l.id];
    });
    if (id) next[layers[index].id] = id;
    const n = id || Object.values(next).at(-1) || "";
    const sr = territory?.salesForce.find((s) => s.id === srId);
    onChange(next, sr && (!n || sr.nodeIds.includes(n)) ? srId : "");
  };
  return (
    <>
      {layers.map((l, i) => {
        const above = deepest(i);
        const nodes = above ? l.nodes.filter((n) => n.path.includes(above)) : l.nodes;
        return <SelectField key={l.id} label={l.name} className="w-44" value={value[l.id] ?? ""} onChange={(e) => pick(i, e.target.value)} options={options(nodes, (n) => n.name, (n) => n.id, `All`)} />;
      })}
      {withSr && <SelectField label={srLabel} className="w-56" value={srId} onChange={(e) => onChange(value, e.target.value)} options={options(salesForce, (s) => `${s.code} · ${s.name}`, (s) => s.id, "All")} />}
    </>
  );
}

/** The most specific node picked in LayerFields. */
export const deepestNode = (territory: TerritoryFilters | undefined, value: Record<string, string>) =>
  [...(territory?.layers ?? [])].reverse().map((l) => value[l.id]).find(Boolean) ?? "";

export interface PickableOutlet {
  id: string;
  code: string;
  name: string;
  phone?: string | null;
}

const PICKER_LIMIT = 100;

/**
 * An outlet select you can type into: searches name, code and mobile. Shows the
 * first matches only (an area can hold thousands of outlets); type to narrow.
 */
export function OutletPicker({ label = "Outlet", value, onChange, outlets, loading = false, className, allLabel = "All outlets", noun = "outlet", searchPlaceholder = "Search name, code or mobile…", minChars = 0 }: { label?: string; value: string; onChange: (id: string) => void; outlets: readonly PickableOutlet[] | undefined; loading?: boolean; className?: string; allLabel?: string; /** What is picked ("item"), for the loading and empty texts. */ noun?: string; searchPlaceholder?: string; /** List nothing until this many letters are typed (a long list such as items). */ minChars?: number }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const id = useId();
  const list = outlets ?? [];
  const picked = list.find((o) => o.id === value);
  const q = query.trim().toLowerCase();
  const tooShort = q.length < minChars;
  const matches = tooShort ? [] : (q ? list.filter((o) => `${o.name} ${o.code} ${o.phone ?? ""}`.toLowerCase().includes(q)) : list).slice(0, PICKER_LIMIT);
  const choose = (next: string) => {
    onChange(next);
    setOpen(false);
    setQuery("");
  };
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <label htmlFor={id} className="text-xs font-semibold text-ink-muted">
        {label}
      </label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button id={id} type="button" disabled={loading} className={cn(CONTROL, "flex h-8 items-center justify-between gap-2 text-left")}>
            <span className={cn("truncate", !picked && "text-ink-muted")}>{loading ? `Loading ${noun}s…` : picked ? `${picked.name} · ${picked.code}` : allLabel}</span>
            {loading ? <Spinner className="size-3.5" /> : <ChevronsUpDown aria-hidden="true" className="size-3.5 shrink-0 text-ink-faint" />}
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0">
          <Command shouldFilter={false}>
            <CommandInput placeholder={searchPlaceholder} value={query} onValueChange={setQuery} />
            <CommandList>
              <CommandEmpty>{tooShort ? `Type at least ${minChars} letters.` : `No ${noun} found.`}</CommandEmpty>
              <CommandGroup>
                {!q && (
                  <CommandItem value="__all" onSelect={() => choose("")}>
                    <Check className={cn("size-3.5", !value ? "opacity-100" : "opacity-0")} />
                    {allLabel}
                  </CommandItem>
                )}
                {matches.map((o) => (
                  <CommandItem key={o.id} value={o.id} onSelect={() => choose(o.id)}>
                    <Check className={cn("size-3.5 shrink-0", value === o.id ? "opacity-100" : "opacity-0")} />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-ink">{o.name}</span>
                      <span className="truncate font-mono text-[11px] text-ink-faint">
                        {o.code}
                        {o.phone ? ` · ${o.phone}` : ""}
                      </span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
              {!q && minChars > 0 && <p className="px-2 py-1.5 text-[11px] text-ink-faint">Type at least {minChars} letters to search.</p>}
              {matches.length === PICKER_LIMIT && <p className="px-2 py-1.5 text-[11px] text-ink-faint">Showing the first {PICKER_LIMIT}. Type to narrow.</p>}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
