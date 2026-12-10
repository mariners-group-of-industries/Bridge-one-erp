"use client";

import { ArrowDown, ArrowLeft, ArrowUp, Check, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type KeyboardEvent } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { BusinessUnitField } from "@/components/ui/business-unit-field";
import { Button, buttonClasses } from "@/components/ui/button";
import { CONTROL, SelectField, TextField } from "@/components/ui/form-field";
import { useGrowingList } from "@/components/ui/infinite-scroll";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { configuration } from "../navigation";
import { rtmPaths } from "../paths";
import { rtmApi } from "../services/rtm.api";

interface SerialItem {
  id: string;
  code: string;
  name: string;
  uom: string;
  itemType: string | null;
  category: string | null;
  subCategory: string | null;
  minorCategory: string | null;
  categoryIds: string[];
  serial: number | null;
}

interface SerialList {
  businessUnitId: string;
  businessUnits: { id: string; name: string }[];
  categories: { id: string; parentId: string | null; level: number; name: string }[];
  items: SerialItem[];
}

const EMPTY_FILTER = { itemType: "", categoryId: "", search: "" };

/**
 * RTM › Configuration › Item Serial Maintain (Managerium): the order items are listed
 * in across RTM (order taking, delivery, stock, item pickers). Move a row with the
 * arrows or type its New Position; Save stores the whole order.
 */
export function ItemSerialView() {
  const [unit, setUnit] = useState<string | undefined>();
  const list = useResource(`rtm-item-serial:${unit ?? ""}`, () => rtmApi.get<SerialList>("configuration/item-serial", { businessUnitId: unit }));
  if (list.error)
    return (
      <Frame>
        <ErrorState message={list.error.message} onRetry={list.reload} />
      </Frame>
    );
  if (!list.data)
    return (
      <Frame>
        <LoadingState />
      </Frame>
    );
  // Another unit starts from its own saved order.
  return <SerialEditor key={list.data.businessUnitId} data={list.data} onUnit={setUnit} onSaved={list.reload} />;
}

function Frame({ actions, children }: { actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <PageContainer full>
      <PageHead
        title={
          <span className="flex items-center gap-2">
            <Link href={rtmPaths.configuration} aria-label="Back to Configuration" title="Back" className={buttonClasses("ghost", "icon")}>
              <ArrowLeft />
            </Link>
            Item Serial Maintain
          </span>
        }
        subtitle="The order items are listed in across RTM: order taking, delivery, stock and item pickers."
        breadcrumbs={[{ label: configuration.label, href: rtmPaths.configuration }]}
        actions={actions}
      />
      <div className="flex flex-col gap-4">{children}</div>
    </PageContainer>
  );
}

function SerialEditor({ data, onUnit, onSaved }: { data: SerialList; onUnit: (id: string) => void; onSaved: () => void }) {
  const can = useFeaturePermissions(rtmPaths.configuration);
  const toast = useToast();
  const byId = useMemo(() => new Map(data.items.map((i) => [i.id, i])), [data.items]);
  const savedOrder = useMemo(() => data.items.map((i) => i.id), [data.items]);
  const [order, setOrder] = useState<string[]>(savedOrder);
  const [filter, setFilter] = useState(EMPTY_FILTER);
  const [applied, setApplied] = useState(EMPTY_FILTER);
  const [saving, setSaving] = useState(false);

  const positionOf = useMemo(() => new Map(order.map((id, i) => [id, i + 1])), [order]);
  const changed = order.some((id, i) => id !== savedOrder[i]);
  const unsaved = order.filter((id, i) => id !== savedOrder[i]).length;
  const itemTypes = useMemo(() => [...new Set(data.items.map((i) => i.itemType).filter((t): t is string => !!t))].sort(), [data.items]);

  const rows = useMemo(() => {
    const q = applied.search.trim().toLowerCase();
    return order
      .map((id) => byId.get(id)!)
      .filter((i) => i && (!applied.itemType || i.itemType === applied.itemType) && (!applied.categoryId || i.categoryIds.includes(applied.categoryId)) && (!q || `${i.code} ${i.name}`.toLowerCase().includes(q)));
  }, [order, byId, applied]);
  const growing = useGrowingList(rows, applied, 100);

  /** Puts an item at a position (1-based) of the whole list. */
  const moveTo = (id: string, position: number) =>
    setOrder((o) => {
      const from = o.indexOf(id);
      const to = Math.min(Math.max(position, 1), o.length) - 1;
      if (from < 0 || from === to) return o;
      const next = [...o];
      next.splice(from, 1);
      next.splice(to, 0, id);
      return next;
    });
  /** Swaps an item with the row shown above / below it. */
  const step = (index: number, by: -1 | 1) => {
    const a = rows[index]?.id;
    const b = rows[index + by]?.id;
    if (!a || !b) return;
    setOrder((o) => {
      const next = [...o];
      const ia = next.indexOf(a);
      const ib = next.indexOf(b);
      [next[ia], next[ib]] = [next[ib], next[ia]];
      return next;
    });
  };
  const commitPosition = (id: string, value: string) => {
    const n = Number(value);
    if (!value.trim() || !Number.isInteger(n) || n < 1) return toast.error(`Enter a position from 1 to ${order.length}.`);
    moveTo(id, n);
  };

  const save = async () => {
    setSaving(true);
    try {
      const { saved } = await rtmApi.put<{ saved: number }>("configuration/item-serial", { businessUnitId: data.businessUnitId, itemIds: order });
      toast.success(`Serial of ${saved.toLocaleString("en-US")} item${saved === 1 ? "" : "s"} saved.`);
      onSaved();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const categoryLabel = (c: SerialList["categories"][number]) => `${"— ".repeat(Math.max(0, c.level - 1))}${c.name}`;
  const categoryTree = useMemo(() => {
    const children = new Map<string | null, SerialList["categories"]>();
    for (const c of data.categories) children.set(c.parentId, [...(children.get(c.parentId) ?? []), c]);
    const out: SerialList["categories"] = [];
    const walk = (parent: string | null, seen: Set<string>) => {
      for (const c of children.get(parent) ?? []) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        out.push(c);
        walk(c.id, seen);
      }
    };
    walk(null, new Set());
    return out;
  }, [data.categories]);

  const th = "px-3 py-2 text-left text-xs font-semibold whitespace-nowrap text-ink-muted";
  const td = "px-3 py-1.5 text-[13px] text-ink align-middle";
  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.currentTarget.blur();
    }
  };

  return (
    <Frame
      actions={
        <>
          <Link href={rtmPaths.configuration} className={buttonClasses("secondary")}>
            <ArrowLeft aria-hidden="true" /> Back
          </Link>
          {can.edit && (
            <Button variant="primary" onClick={save} loading={saving} disabled={!changed && data.items.every((i) => i.serial !== null)}>
              {!saving && <Check />} Save
            </Button>
          )}
        </>
      }
    >
      <Card className="p-4">
        <form
          className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(filter);
          }}
        >
          {data.businessUnits.length > 1 ? <BusinessUnitField units={data.businessUnits} value={data.businessUnitId} onChange={onUnit} /> : null}
          <SelectField label="Item Type" value={filter.itemType} onChange={(e) => setFilter((f) => ({ ...f, itemType: e.target.value }))} options={[{ value: "", label: "All Item Type" }, ...itemTypes.map((t) => ({ value: t, label: t }))]} />
          <SelectField label="Item Category" value={filter.categoryId} onChange={(e) => setFilter((f) => ({ ...f, categoryId: e.target.value }))} options={[{ value: "", label: "All Category" }, ...categoryTree.map((c) => ({ value: c.id, label: categoryLabel(c) }))]} />
          <TextField label="Search" type="search" placeholder="Item name or code" value={filter.search} onChange={(e) => setFilter((f) => ({ ...f, search: e.target.value }))} />
          <Button type="submit" variant="primary">
            <Search /> View
          </Button>
        </form>
      </Card>

      <Card className="overflow-hidden">
        <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <h2 className="text-sm font-semibold text-ink">Items</h2>
          <Badge variant="neutral">{rows.length}</Badge>
          {changed && <Badge variant="warning">{unsaved} position{unsaved === 1 ? "" : "s"} changed, not saved</Badge>}
          <span className="ml-auto text-xs text-ink-muted">Move a row with the arrows or type its New Position (Enter); Save stores the order of every item.</span>
        </header>
        {rows.length === 0 ? (
          <EmptyState title="No item found">No active item matches this filter in the business unit.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] border-collapse">
              <thead className="sticky top-0 z-10 bg-canvas">
                <tr className="border-b border-line">
                  <th className={cn(th, "w-14 text-center")}>SL</th>
                  <th className={th}>Item Code</th>
                  <th className={th}>Item Name</th>
                  <th className={th}>Item Type</th>
                  <th className={th}>Item Category</th>
                  <th className={th}>UoM</th>
                  <th className={cn(th, "w-28 text-right")}>Current Serial</th>
                  <th className={cn(th, "w-32")}>New Position</th>
                  <th className={cn(th, "w-24 text-center")}>Move</th>
                </tr>
              </thead>
              <tbody>
                {growing.shown.map((r, i) => {
                  const pos = positionOf.get(r.id)!;
                  const moved = r.serial !== pos;
                  return (
                    <tr key={r.id} className={cn("border-b border-line last:border-b-0", moved && changed ? "bg-accent-soft/40" : "hover:bg-canvas")}>
                      <td className={cn(td, "text-center tabular-nums text-ink-muted")}>{i + 1}</td>
                      <td className={cn(td, "font-mono text-xs font-semibold whitespace-nowrap")}>{r.code}</td>
                      <td className={td}>{r.name}</td>
                      <td className={cn(td, "max-w-40 truncate")} title={r.itemType ?? undefined}>
                        {r.itemType ?? <span className="text-ink-faint">—</span>}
                      </td>
                      <td className={td}>{r.minorCategory ?? r.subCategory ?? r.category ?? <span className="text-ink-faint">—</span>}</td>
                      <td className={td}>{r.uom}</td>
                      <td className={cn(td, "text-right tabular-nums")}>{r.serial ?? <span className="text-ink-faint">—</span>}</td>
                      <td className={td}>
                        <input
                          key={`${r.id}-${pos}`}
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={order.length}
                          defaultValue={pos}
                          disabled={!can.edit}
                          aria-label={`New position of ${r.name}`}
                          onKeyDown={onEnter}
                          onBlur={(e) => {
                            if (Number(e.target.value) !== pos) commitPosition(r.id, e.target.value);
                            if (!e.target.value.trim()) e.target.value = String(pos);
                          }}
                          className={cn(CONTROL, "h-8 tabular-nums")}
                        />
                      </td>
                      <td className={cn(td, "text-center")}>
                        <div className="flex items-center justify-center gap-1">
                          <Button variant="ghost" size="icon" aria-label={`Move ${r.name} up`} title="Move up" disabled={!can.edit || i === 0} onClick={() => step(i, -1)}>
                            <ArrowUp />
                          </Button>
                          <Button variant="ghost" size="icon" aria-label={`Move ${r.name} down`} title="Move down" disabled={!can.edit || i === rows.length - 1} onClick={() => step(i, 1)}>
                            <ArrowDown />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {growing.hasMore && (
              <div className="flex justify-center border-t border-line p-3">
                <Button onClick={growing.loadMore}>Show more ({growing.total - growing.shown.length} left)</Button>
              </div>
            )}
          </div>
        )}
      </Card>
    </Frame>
  );
}
