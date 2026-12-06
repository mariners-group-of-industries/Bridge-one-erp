"use client";

import { ArrowLeft, Check, Eye, Layers, ListChecks, PackageSearch, Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { CheckboxField, SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { ComboPick } from "@/features/sales/components/ComboPick";
import { distributionChannel } from "../navigation";
import { rtmPaths } from "../paths";
import { rtmApi } from "../services/rtm.api";
import { RtmPage } from "../components/kit";

/**
 * Distribution Channel (Managerium): each channel is a name and the items (SKUs) sold
 * through it. List › Distribution Channel Setup (create / edit page) › details dialog.
 */

interface Channel {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  outlets: number;
  items: number;
  actionBy: string | null;
  updatedAt: string;
}

export interface ChannelItem {
  id: string;
  code: string;
  name: string;
  uom: string;
  itemType: string | null;
  category: string | null;
  subCategory: string | null;
  minorCategory: string | null;
  /** The item's category and every category above it. */
  categoryIds: string[];
}

interface ChannelDetail {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  actionBy: string | null;
  items: ChannelItem[];
}

export interface ItemOptions {
  categories: { id: string; parentId: string | null; level: number; name: string }[];
  items: ChannelItem[];
}

const th = "px-3 py-2 text-left text-xs font-semibold text-ink-muted whitespace-nowrap";
const td = "px-3 py-1.5 text-[13px] text-ink";
const dash = <span className="text-ink-faint">—</span>;

// ── List ─────────────────────────────────────────────────────────────────────

export function DistributionChannelView() {
  const can = useFeaturePermissions(rtmPaths.distributionChannel);
  const list = useResource("rtm-channels", () => rtmApi.get<Channel[]>("distribution-channel"));
  const [editing, setEditing] = useState<Channel | "new" | null>(null);
  const [viewing, setViewing] = useState<Channel | null>(null);

  if (editing) return <ChannelSetup key={editing === "new" ? "new" : editing.id} channelId={editing === "new" ? null : editing.id} onClose={() => setEditing(null)} onSaved={list.reload} />;

  const columns: Column<Channel>[] = [
    { id: "sl", header: "SL", cell: (_c, i) => i + 1, className: "w-14 text-center tabular-nums" },
    {
      id: "name",
      header: "Channel",
      cell: (c) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-ink">{c.name}</span>
          <span className="font-mono text-[12px] text-ink-faint">{c.code}</span>
          {!c.isActive && <Badge variant="neutral">Inactive</Badge>}
        </span>
      ),
      sortValue: (c) => c.name,
    },
    { id: "actionBy", header: "Action By", cell: (c) => c.actionBy ?? dash, sortValue: (c) => c.actionBy ?? "" },
    { id: "items", header: "Total Number Of Item", cell: (c) => c.items, className: "text-center tabular-nums", sortValue: (c) => c.items },
    { id: "outlets", header: "Outlets", cell: (c) => c.outlets, className: "text-center tabular-nums", hideBelow: "md", sortValue: (c) => c.outlets },
    {
      id: "actions",
      header: "Action",
      className: "w-28 text-center",
      cell: (c) => (
        <div className="flex items-center justify-center gap-0.5">
          <Button variant="ghost" size="icon" aria-label={`View ${c.name}`} title="View items" onClick={() => setViewing(c)}>
            <Eye />
          </Button>
          {can.edit && (
            <Button variant="ghost" size="icon" aria-label={`Edit ${c.name}`} title="Edit" onClick={() => setEditing(c)}>
              <Pencil />
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <RtmPage
      page={distributionChannel}
      actions={
        can.create && (
          <Button variant="primary" onClick={() => setEditing("new")}>
            <Plus /> Create
          </Button>
        )
      }
    >
      {list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <Card>
          <DataTable
            rows={list.data}
            columns={columns}
            getRowId={(c) => c.id}
            getRowLabel={(c) => c.name}
            modifiedAt={(c) => c.updatedAt}
            search={{ placeholder: "Search channel…", match: (c, q) => `${c.code} ${c.name} ${c.actionBy ?? ""}`.toLowerCase().includes(q) }}
            emptyState={<EmptyState title="No distribution channel yet">Create one and add the items sold through it.</EmptyState>}
          />
        </Card>
      )}
      {viewing && <ChannelDetailDialog channel={viewing} onClose={() => setViewing(null)} />}
    </RtmPage>
  );
}

// ── Details ──────────────────────────────────────────────────────────────────

function ChannelDetailDialog({ channel, onClose }: { channel: Channel; onClose: () => void }) {
  const detail = useResource(`rtm-channel-${channel.id}`, () => rtmApi.get<ChannelDetail>(`distribution-channel/${channel.id}`));
  return (
    <Dialog
      open
      size="2xl"
      title={`${channel.name} · Channel Details`}
      description={`${channel.code} · ${channel.items} item${channel.items === 1 ? "" : "s"}${channel.actionBy ? ` · Last saved by ${channel.actionBy}` : ""}`}
      onClose={onClose}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {detail.error ? (
        <ErrorState message={detail.error.message} onRetry={detail.reload} />
      ) : !detail.data ? (
        <LoadingState />
      ) : (
        <ItemTable items={detail.data.items} showType />
      )}
    </Dialog>
  );
}

/** The channel's items: SL, code, name, (UOM | item type), Category, Sub Category, Minor Category, (remove). */
export function ItemTable({ items, showType = false, onRemove }: { items: ChannelItem[]; showType?: boolean; onRemove?: (id: string) => void }) {
  return (
    <div className="max-h-[60vh] overflow-auto rounded border border-line">
      <table className="w-full">
        <thead className="sticky top-0 z-10 bg-blue-50">
          <tr>
            <th className={cn(th, "w-12 text-center")}>SL</th>
            <th className={th}>Item Code</th>
            <th className={th}>Item Name</th>
            <th className={th}>{showType ? "Item Type" : "UOM"}</th>
            <th className={th}>Category</th>
            <th className={th}>Sub Category</th>
            <th className={th}>Minor Category</th>
            {onRemove && <th className={cn(th, "w-16 text-center")}>Action</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {items.length === 0 ? (
            <tr>
              <td colSpan={onRemove ? 8 : 7} className="px-3 py-10 text-center">
                <PackageSearch className="mx-auto mb-1.5 size-7 text-ink-faint" aria-hidden />
                <p className="text-[13px] font-medium text-ink">No items yet</p>
                <p className="text-xs text-ink-muted">{onRemove ? "Pick a category or item above, then Add." : "This channel has no items."}</p>
              </td>
            </tr>
          ) : (
            items.map((it, i) => (
              <tr key={it.id} className="hover:bg-hover">
                <td className={cn(td, "text-center tabular-nums text-ink-muted")}>{i + 1}</td>
                <td className={cn(td, "font-mono text-xs whitespace-nowrap")}>{it.code}</td>
                <td className={td}>{it.name}</td>
                <td className={cn(td, "whitespace-nowrap")}>{(showType ? it.itemType : it.uom) ?? dash}</td>
                <td className={td}>{it.category ?? dash}</td>
                <td className={td}>{it.subCategory ?? dash}</td>
                <td className={td}>{it.minorCategory ?? dash}</td>
                {onRemove && (
                  <td className="text-center">
                    <Button variant="ghost" size="icon" aria-label={`Remove ${it.name}`} title="Remove" className="hover:text-danger" onClick={() => onRemove(it.id)}>
                      <Trash2 />
                    </Button>
                  </td>
                )}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

// ── Setup (create / edit) ────────────────────────────────────────────────────

function ChannelSetup({ channelId, onClose, onSaved }: { channelId: string | null; onClose: () => void; onSaved: () => void }) {
  const opts = useResource("rtm-channel-options", () => rtmApi.get<ItemOptions>("distribution-channel/options"));
  const detail = useResource(channelId ? `rtm-channel-${channelId}` : null, () => rtmApi.get<ChannelDetail>(`distribution-channel/${channelId}`));
  if (opts.error || detail.error) {
    const error = (opts.error ?? detail.error)!;
    return (
      <SetupShell title={channelId ? "Edit Distribution Channel" : "Distribution Channel Setup"} onClose={onClose}>
        <ErrorState message={error.message} onRetry={() => (opts.error ? opts.reload() : detail.reload())} />
      </SetupShell>
    );
  }
  if (!opts.data || (channelId && !detail.data))
    return (
      <SetupShell title={channelId ? "Edit Distribution Channel" : "Distribution Channel Setup"} onClose={onClose}>
        <LoadingState />
      </SetupShell>
    );
  return <ChannelForm options={opts.data} channel={detail.data ?? null} onClose={onClose} onSaved={onSaved} />;
}

function SetupShell({ title, subtitle, actions, onClose, busy = false, children }: { title: string; subtitle?: string; actions?: ReactNode; onClose: () => void; busy?: boolean; children: ReactNode }) {
  return (
    <PageContainer full>
      <PageHead
        title={
          <span className="flex items-center gap-2">
            <Button variant="ghost" size="icon" aria-label="Back to Distribution Channel" title="Back" onClick={onClose} disabled={busy}>
              <ArrowLeft />
            </Button>
            {title}
          </span>
        }
        subtitle={subtitle}
        actions={actions}
      />
      <div className="flex flex-col gap-4">{children}</div>
    </PageContainer>
  );
}

function ChannelForm({ options: o, channel, onClose, onSaved }: { options: ItemOptions; channel: ChannelDetail | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const formRef = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(channel?.name ?? "");
  const [isActive, setIsActive] = useState(channel?.isActive ?? true);
  const [picked, setPicked] = useState<ChannelItem[]>(channel?.items ?? []);
  const [saving, setSaving] = useState(false);
  const pickedIds = useMemo(() => new Set(picked.map((p) => p.id)), [picked]);

  const save = async () => {
    if (!formRef.current?.reportValidity()) return;
    if (picked.length === 0) return toast.error("Add at least one item.");
    setSaving(true);
    try {
      const body = { name, isActive, description: channel?.description ?? "", itemIds: picked.map((p) => p.id) };
      if (channel) await rtmApi.patch(`distribution-channel/${channel.id}`, body);
      else await rtmApi.post("distribution-channel", body);
      toast.success(`${name} saved with ${picked.length} item${picked.length === 1 ? "" : "s"}.`);
      onSaved();
      onClose();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SetupShell
      title={channel ? "Edit Distribution Channel" : "Distribution Channel Setup"}
      subtitle={channel ? `${channel.code} · ${channel.name}` : "Name the channel and add the items sold through it."}
      onClose={onClose}
      busy={saving}
      actions={
        <Button variant="primary" onClick={save} loading={saving}>
          {!saving && <Check />} Save
        </Button>
      }
    >
      <form
        ref={formRef}
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <SectionCard icon={<Layers />} title="Channel">
          <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-[minmax(0,22rem)_auto]">
            <TextField label="Channel Name" required value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="e.g. SKU-1, General Trade" />
            {channel && <CheckboxField label="Active" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />}
          </div>
        </SectionCard>

        <SectionCard icon={<ListChecks />} title="Items" aside={<Badge variant={picked.length ? "primary" : "neutral"}>{picked.length} item{picked.length === 1 ? "" : "s"}</Badge>}>
          <div className="flex flex-col gap-3">
            <ItemPicker options={o} excludeIds={pickedIds} required={picked.length === 0} onAdd={(next) => setPicked([...picked, ...next])} />
            <ItemTable items={picked} onRemove={(id) => setPicked(picked.filter((p) => p.id !== id))} />
          </div>
        </SectionCard>
      </form>
    </SetupShell>
  );
}

/**
 * Category › Sub Category › Minor Category › Item picker with "All": adds the picked item,
 * or every item of the chosen categories, that is not in `excludeIds` yet.
 */
export function ItemPicker({ options: o, excludeIds, required = false, onAdd }: { options: ItemOptions; excludeIds: ReadonlySet<string>; required?: boolean; onAdd: (items: ChannelItem[]) => void }) {
  const toast = useToast();
  const [filter, setFilter] = useState({ category: "", subCategory: "", minorCategory: "", itemId: "", all: false });
  const level = (n: number, parentId: string) => o.categories.filter((c) => c.level === n && (!parentId || c.parentId === parentId));
  const chosen = filter.minorCategory || filter.subCategory || filter.category;
  /** Items under the chosen category level (all items when none). */
  const matching = useMemo(() => o.items.filter((it) => !chosen || it.categoryIds.includes(chosen)), [o.items, chosen]);
  const addable = matching.filter((it) => !excludeIds.has(it.id));

  const add = () => {
    const next = filter.all ? addable : addable.filter((it) => it.id === filter.itemId);
    if (!filter.all && !filter.itemId) return toast.error("Select an item, or tick All to add every item shown.");
    if (next.length === 0) return toast.error(filter.all ? "Every item of this selection is already added." : "That item is already added.");
    onAdd(next);
    setFilter((f) => ({ ...f, itemId: "", all: false }));
    toast.success(`${next.length} item${next.length === 1 ? "" : "s"} added.`);
  };

  return (
    <div className="grid grid-cols-1 items-end gap-3 rounded border border-line bg-canvas p-3 sm:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
      <SelectField label="Category" value={filter.category} onChange={(e) => setFilter({ category: e.target.value, subCategory: "", minorCategory: "", itemId: "", all: false })} options={[{ value: "", label: "All categories" }, ...level(1, "").map((c) => ({ value: c.id, label: c.name }))]} />
      <SelectField label="Sub Category" value={filter.subCategory} disabled={!filter.category} onChange={(e) => setFilter((f) => ({ ...f, subCategory: e.target.value, minorCategory: "", itemId: "" }))} options={[{ value: "", label: filter.category ? "All sub categories" : "Select a category first" }, ...(filter.category ? level(2, filter.category) : []).map((c) => ({ value: c.id, label: c.name }))]} />
      <SelectField label="Minor Category" value={filter.minorCategory} disabled={!filter.subCategory} onChange={(e) => setFilter((f) => ({ ...f, minorCategory: e.target.value, itemId: "" }))} options={[{ value: "", label: filter.subCategory ? "All minor categories" : "Select a sub category first" }, ...(filter.subCategory ? level(3, filter.subCategory) : []).map((c) => ({ value: c.id, label: c.name }))]} />
      <div className="flex flex-col gap-1">
        <ComboPick
          label="Item"
          required={!filter.all && required}
          disabled={filter.all}
          options={addable.map((it) => ({ id: it.id, label: `${it.code} · ${it.name}` }))}
          selectedId={filter.itemId}
          onPick={(id) => setFilter((f) => ({ ...f, itemId: id ?? "" }))}
          placeholder={filter.all ? `All ${addable.length} items` : "Select / search item"}
        />
        <label className="flex min-h-6 w-fit cursor-pointer items-center gap-1.5 text-xs text-ink-muted">
          <input type="checkbox" checked={filter.all} onChange={(e) => setFilter((f) => ({ ...f, all: e.target.checked, itemId: "" }))} className="size-4 accent-blue-600" />
          All ({addable.length} not added yet)
        </label>
      </div>
      <Button variant="primary" onClick={add} className="mb-6 xl:mb-6">
        <Plus /> Add
      </Button>
    </div>
  );
}

export function SectionCard({ icon, title, aside, children }: { icon: ReactNode; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded bg-blue-50 text-blue-600 [&_svg]:size-4" aria-hidden>
          {icon}
        </span>
        <h2 className="min-w-0 flex-1 text-sm font-semibold text-ink">{title}</h2>
        {aside}
      </header>
      <div className="p-4">{children}</div>
    </Card>
  );
}
