"use client";

import { ArrowLeft, Download, Plus, Trash2, Upload, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button, buttonClasses } from "@/components/ui/button";
import { CONTROL, CheckboxField, SelectField, TextField } from "@/components/ui/form-field";
import { useGrowingList } from "@/components/ui/infinite-scroll";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { apiRequest, errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { downloadFile } from "@/lib/download";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { ComboPick } from "@/features/sales/components/ComboPick";
import { stockAdjustment } from "../navigation";
import { rtmPaths } from "../paths";
import { money, qty as fmtQty, rtmApi } from "../services/rtm.api";

/**
 * Opening Stock Bulk Upload (Managerium): a distributor's opening stock, added item by
 * item (or every item of a category at once, for one or all distributors) or uploaded
 * from the downloaded Excel sheet. Saving raises one "Opening stock" adjustment per
 * distributor; once approved on Distributor Stock Adjustment it is posted to stock.
 */

interface Distributor {
  id: string;
  code: string;
  name: string;
}

interface Catalog {
  categories: { id: string; name: string; level: number; parentId: string | null }[];
  items: { id: string; code: string; name: string; uom: string; categoryPath: string[]; dealerPrice: number | null }[];
}

interface UploadedRow {
  distributorId: string;
  distributorCode: string;
  distributorName: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  qty: number;
  rate: number | null;
}

interface Row {
  key: string;
  distributorId: string;
  distributorCode: string;
  distributorName: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  uom: string;
  qty: string;
  rate: string;
}

const ALL = "ALL";
const MAX_ROWS = 20_000;
const keyOf = (distributorId: string, itemId: string) => `${distributorId}:${itemId}`;
const numberOf = (v: string) => (v.trim() === "" ? null : Number(v));

/** Adds rows, replacing the quantity and rate of a distributor / item already listed. */
function merge(rows: Row[], added: Row[]) {
  const at = new Map(rows.map((r, i) => [r.key, i]));
  const next = [...rows];
  for (const r of added) {
    const i = at.get(r.key);
    if (i === undefined) {
      at.set(r.key, next.length);
      next.push(r);
    } else next[i] = r;
  }
  return next;
}

export function OpeningStockView() {
  const can = useFeaturePermissions(rtmPaths.stockAdjustment);
  const toast = useToast();
  const router = useRouter();
  const opts = useResource("rtm-adjust-options", () => rtmApi.get<{ distributors: Distributor[] }>("distributor-stock-adjustment/options"));
  const catalog = useResource("rtm-opening-stock-items", () => rtmApi.get<Catalog>("distributor-stock-adjustment/opening-stock/items"));
  const [distributorId, setDistributorId] = useState(ALL);
  const [category, setCategory] = useState("");
  const [sub, setSub] = useState("");
  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState("");
  const [rate, setRate] = useState("");
  const [allItems, setAllItems] = useState(false);
  const [errors, setErrors] = useState<{ distributor?: string; item?: string; qty?: string; rate?: string }>({});
  const [rows, setRows] = useState<Row[]>([]);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const growing = useGrowingList(rows, rows.length === 0, 100);

  const distributors = useMemo(() => opts.data?.distributors ?? [], [opts.data]);
  const cats = catalog.data?.categories ?? [];
  const categoryId = sub || category;
  const items = useMemo(() => (catalog.data?.items ?? []).filter((i) => !categoryId || i.categoryPath.includes(categoryId)), [catalog.data, categoryId]);
  const item = items.find((i) => i.id === itemId);
  const rowErrors = rows.filter((r) => !(Number(r.qty) > 0) || (r.rate.trim() !== "" && !(Number(r.rate) >= 0)));
  const totals = rows.reduce((t, r) => ({ qty: t.qty + (Number(r.qty) || 0), amount: t.amount + (Number(r.qty) || 0) * (Number(r.rate) || 0) }), { qty: 0, amount: 0 });

  const add = () => {
    const q = numberOf(qty);
    const r = numberOf(rate);
    const next = {
      distributor: distributorId ? undefined : "Distributor is required.",
      item: allItems || itemId ? undefined : "Select an item.",
      qty: q !== null && q > 0 ? undefined : "Quantity must be greater than 0.",
      rate: r === null || r >= 0 ? undefined : "Rate must be 0 or more.",
    };
    setErrors(next);
    if (next.distributor || next.item || next.qty || next.rate) return;
    const targets = distributorId === ALL ? distributors : distributors.filter((d) => d.id === distributorId);
    const picked = allItems ? items : items.filter((i) => i.id === itemId);
    if (!targets.length) return toast.error("No distributor to add the stock to.");
    if (!picked.length) return toast.error("No sales item in this category.");
    const added = targets.flatMap((d) =>
      picked.map((i) => ({
        key: keyOf(d.id, i.id),
        distributorId: d.id,
        distributorCode: d.code,
        distributorName: d.name,
        itemId: i.id,
        itemCode: i.code,
        itemName: i.name,
        uom: i.uom,
        qty: String(q),
        rate: r !== null ? String(r) : i.dealerPrice !== null ? String(i.dealerPrice) : "",
      })),
    );
    const merged = merge(rows, added);
    if (merged.length > MAX_ROWS) return toast.error(`At most ${MAX_ROWS.toLocaleString("en-US")} rows can be saved at once; narrow the distributor or items.`);
    setRows(merged);
    setItemId("");
    setQty("");
    setRate("");
    toast.success(added.length === 1 ? `${added[0].itemName} added for ${added[0].distributorName}.` : `${added.length} rows added (${targets.length} distributor${targets.length === 1 ? "" : "s"} × ${picked.length} item${picked.length === 1 ? "" : "s"}).`);
  };

  const download = async () => {
    setDownloading(true);
    try {
      await downloadFile("/api/rtm/distributor-stock-adjustment/opening-stock/template", "opening-stock.xlsx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ distributorIds: distributorId && distributorId !== ALL ? [distributorId] : [], categoryId: categoryId || undefined, itemId: allItems ? undefined : itemId || undefined }),
      });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDownloading(false);
    }
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const body = new FormData();
      body.set("file", file);
      const uploaded = await apiRequest<UploadedRow[]>("/api/rtm/distributor-stock-adjustment/opening-stock/upload", { method: "POST", body });
      const merged = merge(
        rows,
        uploaded.map((u) => ({ ...u, key: keyOf(u.distributorId, u.itemId), qty: String(u.qty), rate: u.rate === null ? (catalog.data?.items.find((i) => i.id === u.itemId)?.dealerPrice ?? "").toString() : String(u.rate) })),
      );
      if (merged.length > MAX_ROWS) throw new Error(`At most ${MAX_ROWS.toLocaleString("en-US")} rows can be saved at once.`);
      setRows(merged);
      toast.success(`${uploaded.length} row${uploaded.length === 1 ? "" : "s"} read from ${file.name}. Check them and Save.`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const save = async () => {
    if (!rows.length) return toast.error("Add an item or upload the sheet first.");
    if (rowErrors.length) return toast.error(`${rowErrors.length} row(s) need a quantity greater than 0 and a rate of 0 or more.`);
    setSaving(true);
    try {
      const result = await rtmApi.post<{ created: number; distributors: number; lines: number }>("distributor-stock-adjustment/opening-stock", {
        lines: rows.map((r) => ({ distributorId: r.distributorId, itemId: r.itemId, qty: Number(r.qty), rate: r.rate.trim() === "" ? undefined : Number(r.rate) })),
      });
      toast.success(`Opening stock saved: ${result.created} adjustment${result.created === 1 ? "" : "s"} for ${result.distributors} distributor${result.distributors === 1 ? "" : "s"}. Stock is posted once approved.`);
      router.push(rtmPaths.stockAdjustment);
    } catch (error) {
      toast.error(errorMessage(error));
      setSaving(false);
    }
  };

  const setRow = (key: string, patch: Partial<Row>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const setupError = opts.error ?? catalog.error;

  return (
    <PageContainer full>
      <PageHead
        title="Opening Stock Bulk Upload"
        subtitle="Each distributor's opening stock: add items here or upload the Excel sheet. It is posted to stock once approved."
        breadcrumbs={[{ label: stockAdjustment.label, href: rtmPaths.stockAdjustment }]}
        actions={
          <>
            <Link href={rtmPaths.stockAdjustment} className={buttonClasses()}>
              <ArrowLeft /> Back
            </Link>
            {can.create && (
              <Button variant="primary" onClick={save} loading={saving} disabled={!rows.length}>
                Save
              </Button>
            )}
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {!can.create ? (
          <EmptyState title="No access">You need the Create permission on Distributor Stock Adjustment to enter opening stock.</EmptyState>
        ) : setupError ? (
          <ErrorState message={setupError.message} onRetry={() => [opts, catalog].forEach((r) => r.error && r.reload())} />
        ) : !opts.data || !catalog.data ? (
          <LoadingState />
        ) : (
          <>
            <Card className="flex flex-col gap-3 p-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <ComboPick
                  label="Distributor"
                  required
                  error={errors.distributor}
                  options={[{ id: ALL, label: `All (${distributors.length})` }, ...distributors.map((d) => ({ id: d.id, label: `${d.code} · ${d.name}` }))]}
                  selectedId={distributorId}
                  onPick={(id) => setDistributorId(id ?? "")}
                  placeholder="Select distributor"
                />
                <SelectField
                  label="Item Category"
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value);
                    setSub("");
                    setItemId("");
                  }}
                  options={[{ value: "", label: "All categories" }, ...cats.filter((c) => c.level === 1).map((c) => ({ value: c.id, label: c.name }))]}
                />
                <SelectField
                  label="Item Sub Category"
                  value={sub}
                  disabled={!category}
                  onChange={(e) => {
                    setSub(e.target.value);
                    setItemId("");
                  }}
                  options={[{ value: "", label: "All sub categories" }, ...cats.filter((c) => c.level === 2 && c.parentId === category).map((c) => ({ value: c.id, label: c.name }))]}
                />
              </div>
              <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(2,minmax(0,1fr))_auto_auto]">
                <ComboPick
                  label="Select Item"
                  required={!allItems}
                  disabled={allItems}
                  error={errors.item}
                  options={items.map((i) => ({ id: i.id, label: `${i.code} · ${i.name}` }))}
                  selectedId={allItems ? "" : itemId}
                  onPick={(id) => {
                    setItemId(id ?? "");
                    const picked = items.find((i) => i.id === id);
                    if (picked && rate === "" && picked.dealerPrice !== null) setRate(String(picked.dealerPrice));
                  }}
                  placeholder={allItems ? `All ${items.length} items` : "Search item"}
                />
                <TextField label="Quantity" required type="number" inputMode="decimal" min={0} step="any" placeholder="Quantity" value={qty} error={errors.qty} onChange={(e) => setQty(e.target.value)} />
                <TextField
                  label="Rate (BDT)"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  placeholder={allItems ? "Dealer price" : item?.dealerPrice != null ? String(item.dealerPrice) : "Rate"}
                  value={rate}
                  error={errors.rate}
                  onChange={(e) => setRate(e.target.value)}
                />
                <CheckboxField
                  label="All"
                  hint="Every item of the category"
                  checked={allItems}
                  onChange={(e) => {
                    setAllItems(e.target.checked);
                    setItemId("");
                    setRate("");
                  }}
                  className="pb-1.5"
                />
                <Button onClick={add} className="w-fit justify-self-start">
                  <Plus /> Add
                </Button>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
                <p className="mr-auto text-xs text-ink-muted">Download a sheet of the chosen distributor and items, fill Quantity (and Rate), then upload it.</p>
                <Button onClick={download} loading={downloading}>
                  {!downloading && <Download />} Download
                </Button>
                <Button onClick={() => fileInput.current?.click()} loading={uploading}>
                  {!uploading && <Upload />} Upload
                </Button>
                <input ref={fileInput} type="file" accept=".xlsx" className="hidden" aria-label="Opening stock Excel file" onChange={(e) => upload(e.target.files?.[0])} />
              </div>
            </Card>
            <Card>
              {!rows.length ? (
                <EmptyState title="No item added yet">Add items above, or download the sheet, fill the quantities and upload it.</EmptyState>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2">
                    <span className="text-xs text-ink-muted">
                      <span className="font-semibold text-ink tabular-nums">{rows.length.toLocaleString("en-US")}</span> row{rows.length === 1 ? "" : "s"} ·{" "}
                      {new Set(rows.map((r) => r.distributorId)).size} distributor{new Set(rows.map((r) => r.distributorId)).size === 1 ? "" : "s"}
                    </span>
                    <Button variant="ghost" size="sm" onClick={() => setRows([])} disabled={saving}>
                      <Trash2 /> Clear all
                    </Button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                      <thead className="bg-canvas text-xs text-ink-muted">
                        <tr className="border-b border-line">
                          <th className="w-14 px-3 py-2 text-center font-medium">SL</th>
                          <th className="px-3 py-2 text-left font-medium">Distributor</th>
                          <th className="px-3 py-2 text-left font-medium">Item Code</th>
                          <th className="px-3 py-2 text-left font-medium">Item</th>
                          <th className="w-16 px-3 py-2 text-left font-medium">UoM</th>
                          <th className="w-36 px-3 py-2 text-right font-medium">Quantity</th>
                          <th className="w-36 px-3 py-2 text-right font-medium">Rate (BDT)</th>
                          <th className="w-32 px-3 py-2 text-right font-medium">Amount</th>
                          <th className="w-12 px-3 py-2">
                            <span className="sr-only">Remove</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {growing.shown.map((r, i) => {
                          const badQty = !(Number(r.qty) > 0);
                          const badRate = r.rate.trim() !== "" && !(Number(r.rate) >= 0);
                          return (
                            <tr key={r.key} className="border-b border-line last:border-0">
                              <td className="px-3 py-1.5 text-center tabular-nums text-ink-muted">{i + 1}</td>
                              <td className="px-3 py-1.5">
                                <span className="font-medium text-ink">{r.distributorName}</span>
                                <span className="block text-[12px] text-ink-faint">{r.distributorCode}</span>
                              </td>
                              <td className="px-3 py-1.5 font-mono text-[12px] text-ink-muted">{r.itemCode}</td>
                              <td className="px-3 py-1.5 text-ink">{r.itemName}</td>
                              <td className="px-3 py-1.5 text-ink-muted">{r.uom}</td>
                              <td className="px-3 py-1.5">
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  min={0}
                                  step="any"
                                  aria-label={`Quantity of ${r.itemName} for ${r.distributorName}`}
                                  value={r.qty}
                                  onChange={(e) => setRow(r.key, { qty: e.target.value })}
                                  className={cn(CONTROL, "h-8 text-right tabular-nums", badQty && "border-danger")}
                                />
                              </td>
                              <td className="px-3 py-1.5">
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  min={0}
                                  step="any"
                                  placeholder="Dealer price"
                                  aria-label={`Rate of ${r.itemName} for ${r.distributorName}`}
                                  value={r.rate}
                                  onChange={(e) => setRow(r.key, { rate: e.target.value })}
                                  className={cn(CONTROL, "h-8 text-right tabular-nums", badRate && "border-danger")}
                                />
                              </td>
                              <td className="px-3 py-1.5 text-right tabular-nums text-ink">{money((Number(r.qty) || 0) * (Number(r.rate) || 0))}</td>
                              <td className="px-3 py-1.5 text-center">
                                <Button variant="ghost" size="icon" aria-label={`Remove ${r.itemName} for ${r.distributorName}`} title="Remove" onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}>
                                  <X />
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot className="bg-canvas text-xs">
                        <tr className="border-t border-line">
                          <td colSpan={5} className="px-3 py-2 text-right font-medium text-ink-muted">
                            Total
                          </td>
                          <td className="px-3 py-2 text-right font-semibold text-ink tabular-nums">{fmtQty(totals.qty)}</td>
                          <td />
                          <td className="px-3 py-2 text-right font-semibold text-ink tabular-nums">{money(totals.amount)}</td>
                          <td />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                  {growing.hasMore && (
                    <div className="flex justify-center border-t border-line p-3">
                      <Button onClick={growing.loadMore}>Show more ({(growing.total - growing.shown.length).toLocaleString("en-US")} left)</Button>
                    </div>
                  )}
                </>
              )}
            </Card>
          </>
        )}
      </div>
    </PageContainer>
  );
}
