"use client";

import { ChevronLeft, ChevronRight, Eye, PackagePlus, Pencil, Plus, Search, Upload, Warehouse, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { BatchMark } from "@/components/ui/batch-mark";
import { Button, buttonClasses } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { BulkUploadDialog } from "../../components/BulkUploadDialog";
import { CONTROL_CLASS, EmptyBlock, Field, Select, StatusBadge } from "../../employee/components/kit";
import { entityMasterDataPaths } from "../../paths";
import { ITEM_TYPES, MAX_ITEM_IMPORT_ROWS, type ItemFilters, type ItemListRow } from "../schemas/item.schema";
import { itemApi } from "../services/item.api";
import { CategoryTab } from "./CategoryTab";

const NONE = <span className="text-ink-faint">—</span>;
const TABS = [
  { id: "items", label: "Item Profile" },
  { id: "categories", label: "Category" },
] as const;

const money = (value: string | null) =>
  value === null ? NONE : Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (value: string) => Number(value).toLocaleString("en-US", { maximumFractionDigits: 3 });
const date = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" });
const text = (value: string | null) => value ?? NONE;

/** Item Profile columns after SL and Action, in the required order. */
const COLUMNS: { header: string; className?: string; cell: (row: ItemListRow) => ReactNode }[] = [
  { header: "Status", cell: (row) => <StatusBadge active={row.isActive} /> },
  { header: "Date", className: "whitespace-nowrap tabular-nums", cell: (row) => date(row.createdAt) },
  {
    header: "Code",
    className: "whitespace-nowrap",
    cell: (row) => (
      <Link href={entityMasterDataPaths.itemEdit(row.id)} className="font-medium text-accent-strong hover:underline dark:text-accent">
        {row.code}
      </Link>
    ),
  },
  { header: "Barcode", className: "whitespace-nowrap tabular-nums", cell: (row) => text(row.barcode) },
  { header: "Printed Item Code", className: "whitespace-nowrap", cell: (row) => text(row.printedCode) },
  {
    header: "Item Name",
    className: "whitespace-nowrap font-medium text-ink",
    cell: (row) => (
      <span className="inline-flex items-center">
        {row.tracking === "BATCH" && <BatchMark />}
        <span>{row.name}</span>
      </span>
    ),
  },
  { header: "Item Type", className: "whitespace-nowrap", cell: (row) => text(row.itemType) },
  { header: "Item Division", className: "whitespace-nowrap", cell: (row) => text(row.divisionName) },
  { header: "Category", className: "whitespace-nowrap", cell: (row) => text(row.categoryName) },
  { header: "Sub Category", className: "whitespace-nowrap", cell: (row) => text(row.subCategoryName) },
  { header: "Minor Category", className: "whitespace-nowrap", cell: (row) => text(row.minorCategoryName) },
  { header: "Brand", className: "whitespace-nowrap", cell: (row) => text(row.brand) },
  { header: "UoM", className: "whitespace-nowrap", cell: (row) => row.uom },
  { header: "Net Weight Unit", className: "whitespace-nowrap", cell: (row) => text(row.netWeightUnit) },
  { header: "Current Stock", className: "text-right tabular-nums", cell: (row) => qty(row.currentStock) },
  { header: "Selling Price", className: "text-right tabular-nums", cell: (row) => money(row.sellingPrice) },
  { header: "Retail Price", className: "text-right tabular-nums", cell: (row) => money(row.retailPrice) },
  { header: "Dealer Price", className: "text-right tabular-nums", cell: (row) => money(row.dealerPrice) },
  { header: "Trading Price", className: "text-right tabular-nums", cell: (row) => money(row.tradingPrice) },
  { header: "Purchase Price", className: "text-right tabular-nums", cell: (row) => money(row.purchasePrice) },
  { header: "Last Cost", className: "text-right tabular-nums", cell: (row) => money(row.lastCost) },
  { header: "Avg Cost", className: "text-right tabular-nums", cell: (row) => money(row.avgCost) },
  { header: "VAT %", className: "text-right tabular-nums", cell: (row) => qty(row.vatPercent) },
];

export function ItemListView() {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("items");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim(), 300);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [filters, setFilters] = useState<ItemFilters>({});

  // Lock outer document scroll so only the item table rows scroll (never empty space below).
  useEffect(() => {
    const prevHtml = document.documentElement.style.overflow;
    const prevBody = document.body.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    window.scrollTo(0, 0);
    return () => {
      document.documentElement.style.overflow = prevHtml;
      document.body.style.overflow = prevBody;
    };
  }, []);

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] max-h-[calc(100dvh-3.5rem)] w-full flex-col overflow-hidden bg-surface">
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line px-4 py-2">
          <h1 className="truncate text-xl font-bold tracking-tight text-ink">Item Profile</h1>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative w-full sm:w-64">
              <span className="sr-only">Search items</span>
              <Search aria-hidden="true" className="pointer-events-none absolute top-2 left-2.5 size-4 text-ink-faint" />
              <input
                type="search"
                value={search}
                maxLength={100}
                placeholder="Search code, name, barcode…"
                title="Searches item code, name, printed code/name, barcode and brand"
                onChange={(event) => setSearch(event.target.value)}
                className={cn(CONTROL_CLASS, "pl-8")}
              />
            </label>
            <Link href={entityMasterDataPaths.itemOpeningStock} className={buttonClasses("secondary", "md")}>
              <Warehouse /> Opening Stock
            </Link>
            <Button onClick={() => setUploadOpen(true)}>
              <Upload /> Bulk Upload
            </Button>
            <Link href={entityMasterDataPaths.itemCreate} className={buttonClasses("accent", "md")}>
              <Plus /> Add Item
            </Link>
          </div>
        </div>

        <Tabs
          tabs={TABS}
          value={tab}
          onChange={setTab}
          label="Item Profile sections"
          className="shrink-0"
          panelClassName="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          {tab === "items" ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="shrink-0">
                <ItemFilterBar applied={filters} onApply={setFilters} />
              </div>
              <ItemsTab
                key={`${debouncedSearch}|${filterKey(filters)}`}
                search={debouncedSearch}
                filters={filters}
                refresh={refresh}
                onRefresh={() => setRefresh((v) => v + 1)}
              />
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-auto">
              <CategoryTab search={debouncedSearch} />
            </div>
          )}
        </Tabs>
      </section>

      <BulkUploadDialog
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onImported={() => setRefresh((value) => value + 1)}
        noun="items"
        templateUrl={itemApi.templateUrl}
        maxRows={MAX_ITEM_IMPORT_ROWS}
        matchHint="Division, category, sub category and minor category must match existing names."
        upload={itemApi.importFile}
      />
    </div>
  );
}

const EMPTY_FILTERS: ItemFilters = {};
const filterKey = (filters: ItemFilters) => JSON.stringify(Object.entries(filters).filter(([, value]) => value).sort());

/** Item Profile filters: edited here, applied to the list with "View". */
function ItemFilterBar({ applied, onApply }: { applied: ItemFilters; onApply: (filters: ItemFilters) => void }) {
  const [draft, setDraft] = useState<ItemFilters>(applied);
  const form = useResource("item-form-options", itemApi.formOptions);
  const parties = useResource("item-filter-options", itemApi.filterOptions);
  const categories = form.data?.categories ?? [];
  const children = (level: number, parentId?: string) =>
    categories.filter((category) => category.level === level && (level === 1 || category.parentId === parentId));
  const subCategories = draft.categoryId ? children(2, draft.categoryId) : [];
  const minorCategories = draft.subCategoryId ? children(3, draft.subCategoryId) : [];
  const change = (changes: ItemFilters) => setDraft((current) => ({ ...current, ...changes }));
  const value = (event: { target: { value: string } }) => event.target.value || undefined;
  const pending = filterKey(draft) !== filterKey(applied);
  const any = Object.values(draft).some(Boolean) || Object.values(applied).some(Boolean);
  const party = (row: { id: string; code: string; name: string }) => ({ value: row.id, label: `${row.name} (${row.code})` });

  return (
    <form
      aria-label="Filters"
      className="grid grid-cols-1 items-end gap-3 border-b border-line px-4 py-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-9"
      onSubmit={(event) => {
        event.preventDefault();
        onApply(draft);
      }}
    >
      <Field label="Select Supplier">
        {(id) => (
          <Select id={id} value={draft.supplierId ?? ""} placeholder="All suppliers" disabled={!parties.data} options={(parties.data?.suppliers ?? []).map(party)} onChange={(e) => change({ supplierId: value(e) })} />
        )}
      </Field>
      <Field label="Select Customer">
        {(id) => (
          <Select id={id} value={draft.customerId ?? ""} placeholder="All customers" disabled={!parties.data} options={(parties.data?.customers ?? []).map(party)} onChange={(e) => change({ customerId: value(e) })} />
        )}
      </Field>
      <Field label="Item Type">
        {(id) => (
          <Select id={id} value={draft.itemType ?? ""} placeholder="All types" options={ITEM_TYPES.map((type) => ({ value: type, label: type }))} onChange={(e) => change({ itemType: value(e) })} />
        )}
      </Field>
      <Field label="Item Division">
        {(id) => (
          <Select
            id={id}
            value={draft.divisionId ?? ""}
            placeholder="All divisions"
            disabled={!form.data}
            options={(form.data?.divisions ?? []).map((division) => ({ value: division.id, label: division.name }))}
            onChange={(e) => change({ divisionId: value(e) })}
          />
        )}
      </Field>
      <Field label="Category">
        {(id) => (
          <Select
            id={id}
            value={draft.categoryId ?? ""}
            placeholder="All categories"
            disabled={!form.data}
            options={children(1).map((category) => ({ value: category.id, label: category.name }))}
            onChange={(e) => change({ categoryId: value(e), subCategoryId: undefined, minorCategoryId: undefined })}
          />
        )}
      </Field>
      <Field label="Sub Category">
        {(id) => (
          <Select
            id={id}
            value={draft.subCategoryId ?? ""}
            placeholder={draft.categoryId ? "All sub categories" : "Select a category"}
            disabled={!draft.categoryId}
            options={subCategories.map((category) => ({ value: category.id, label: category.name }))}
            onChange={(e) => change({ subCategoryId: value(e), minorCategoryId: undefined })}
          />
        )}
      </Field>
      <Field label="Minor Category">
        {(id) => (
          <Select
            id={id}
            value={draft.minorCategoryId ?? ""}
            placeholder={draft.subCategoryId ? "All minor categories" : "Select a sub category"}
            disabled={!draft.subCategoryId}
            options={minorCategories.map((category) => ({ value: category.id, label: category.name }))}
            onChange={(e) => change({ minorCategoryId: value(e) })}
          />
        )}
      </Field>
      <Field label="Active/Inactive">
        {(id) => (
          <Select
            id={id}
            value={draft.status ?? ""}
            placeholder="All"
            options={[
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
            ]}
            onChange={(e) => change({ status: value(e) as ItemFilters["status"] })}
          />
        )}
      </Field>
      <div className="flex items-center gap-2">
        <Button type="submit" variant="accent" title="Apply the filters">
          <Eye /> View
        </Button>
        {any && (
          <button
            type="button"
            onClick={() => {
              setDraft(EMPTY_FILTERS);
              onApply(EMPTY_FILTERS);
            }}
            className="inline-flex h-8 items-center gap-1 rounded px-2 text-xs font-semibold text-accent-strong hover:bg-accent-soft focus-visible:outline-2 dark:text-accent"
          >
            <X aria-hidden="true" className="size-3.5" /> Clear
          </button>
        )}
      </div>
      {pending && <p className="col-span-full text-xs text-ink-faint">Filters changed: press View to apply them.</p>}
    </form>
  );
}

const PAGE_SIZES = [50, 100, 150, 200, 500] as const;

function ItemsTab({ search, filters, refresh, onRefresh }: { search: string; filters: ItemFilters; refresh: number; onRefresh: () => void }) {
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const list = useResource(
    `items?${search}|${filterKey(filters)}&p=${page}&ps=${pageSize}&r=${refresh}`,
    () => itemApi.list({ ...filters, search, page, pageSize }),
  );
  const shown = list.data;
  const [busyId, setBusyId] = useState<string | null>(null);
  const filtered = !!search || Object.values(filters).some(Boolean);

  const toggle = async (row: ItemListRow) => {
    setBusyId(row.id);
    try {
      await itemApi.setActive(row.id, !row.isActive);
      toast.success(`${row.name} is now ${row.isActive ? "inactive" : "active"}.`);
      onRefresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  if (list.error && !shown) return <ErrorState message={list.error.message} onRetry={list.reload} />;
  if (!shown) return <LoadingState label="Loading items…" />;
  if (shown.total === 0) {
    return (
      <div className="p-5">
        {filtered ? (
          <EmptyBlock icon={<Search />} title="No matching items">
            Try a different search or other filters.
          </EmptyBlock>
        ) : (
          <EmptyBlock icon={<PackagePlus />} title="No items yet">
            <p>Add an item, or upload many at once from Excel.</p>
            <Link href={entityMasterDataPaths.itemCreate} className={buttonClasses("accent", "sm", "mt-3")}>
              <Plus /> Add Item
            </Link>
          </EmptyBlock>
        )}
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(shown.total / shown.pageSize));
  const startIndex = (shown.page - 1) * shown.pageSize;
  const fromRow = startIndex + 1;
  const toRow = Math.min(startIndex + shown.rows.length, shown.total);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="data-grid w-full min-w-max">
          <caption className="sr-only">Items</caption>
          <thead className="sticky top-0 z-10">
            <tr>
              <th scope="col" className="w-12 px-2.5 py-2 text-left">SL</th>
              <th scope="col" className="px-2.5 py-2 text-center">Action</th>
              {COLUMNS.map((column) => (
                <th key={column.header} scope="col" className="px-2.5 py-2 text-left">
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.rows.map((row, index) => (
              <tr key={row.id}>
                <td className="px-2.5 py-2 text-right text-ink-faint tabular-nums">{startIndex + index + 1}</td>
                <td className="px-1.5 py-1">
                  <div className="flex items-center justify-center gap-1">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={row.isActive}
                      aria-label={`${row.name} is ${row.isActive ? "active" : "inactive"}; click to ${row.isActive ? "deactivate" : "activate"}`}
                      title={row.isActive ? "Active: click to deactivate" : "Inactive: click to activate"}
                      disabled={busyId === row.id}
                      onClick={() => toggle(row)}
                      className={cn(
                        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 disabled:opacity-50",
                        row.isActive ? "border-success bg-success" : "border-line-strong bg-control",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn("inline-block size-3.5 rounded-full bg-white shadow-xs transition-transform", row.isActive ? "translate-x-[18px]" : "translate-x-0.5")}
                      />
                    </button>
                    <Link
                      href={entityMasterDataPaths.itemEdit(row.id)}
                      title="Edit item"
                      aria-label={`Edit ${row.name}`}
                      className={cn(buttonClasses("ghost", "icon"), "hover:bg-accent-soft hover:text-accent-strong")}
                    >
                      <Pencil aria-hidden="true" />
                    </Link>
                  </div>
                </td>
                {COLUMNS.map((column) => (
                  <td key={column.header} className={cn("px-2.5 py-2", column.className)}>
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-4 py-2 text-xs text-ink-muted">
        <div className="flex items-center gap-2">
          <label htmlFor="item-profile-page-size" className="text-ink-muted">
            Show
          </label>
          <select
            id="item-profile-page-size"
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
            className="h-7 rounded border border-line-strong bg-surface px-2 text-xs font-medium text-ink focus-visible:outline-2"
          >
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
          <span className="tabular-nums">
            Showing <strong className="text-ink">{fromRow}–{toRow}</strong> of <strong className="text-ink">{shown.total}</strong> items
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            disabled={shown.page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft className="size-3.5" aria-hidden="true" /> Prev
          </Button>
          <span className="px-2 font-medium tabular-nums text-ink">
            Page {shown.page} / {totalPages}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={shown.page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            Next <ChevronRight className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
}
