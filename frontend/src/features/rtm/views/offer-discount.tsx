"use client";

import { ArrowLeft, BadgePercent, Check, Eye, Gift, ListChecks, Loader2, Paperclip, Pencil, Plus, Search, Store, Tag, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { CONTROL, CheckboxField, SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { apiRequest, errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { ComboPick } from "@/features/sales/components/ComboPick";
import { offerAndDiscount } from "../navigation";
import { rtmPaths } from "../paths";
import { money, rtmApi } from "../services/rtm.api";
import { FilterBar, RtmPage, useAction } from "../components/kit";

/**
 * RTM Offer & Discount (Managerium): three tabs, each a list › full-page setup.
 * - Special Discount: a discount on the whole order between From and To Amount, for
 *   the outlets of Outlet Setup (or every outlet when Is Open).
 * - Product Discount: a discount per item (percent of the trade price or Tk per unit).
 * - Offer: Item Offer — buy a quantity of an item, get some free.
 * Retail orders and direct deliveries are priced with them ("Apply Offer").
 */

type Kind = "SPECIAL" | "PRODUCT" | "OFFER";
type By = "PERCENT" | "AMOUNT";

interface OfferRow {
  id: string;
  kind: Kind;
  code: string;
  name: string;
  layer: string;
  layerWise: string;
  channel: string;
  remarks: string | null;
  startAt: string;
  endAt: string;
  minAmount: number | null;
  maxAmount: number | null;
  discountBy: By | null;
  discountValue: number;
  paymentType: string | null;
  offerType: string | null;
  isOpen: boolean;
  isOnlyDiscount: boolean;
  isAutoApplied: boolean;
  isActive: boolean;
  items: number;
  outlets: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

interface ItemOption {
  id: string;
  code: string;
  name: string;
  uom: string;
  category: string | null;
  subCategory: string | null;
  minorCategory: string | null;
  categoryIds: string[];
  tp: number;
}

interface OfferItem extends ItemOption {
  discountBy: By | null;
  discountValue: number | null;
  internalPercent: number | null;
  supplierPercent: number | null;
  maxQty: number | null;
  buyQty: number | null;
  freeItemId: string | null;
  freeItem: string | null;
  freeQty: number | null;
}

interface OutletOption {
  id: string;
  code: string;
  name: string;
  channel: string | null;
  distributor: string;
}

interface OfferDetail {
  id: string;
  kind: Kind;
  code: string;
  name: string;
  layerId: string | null;
  layer: string | null;
  nodeId: string | null;
  layerWise: string | null;
  channelId: string | null;
  channel: string | null;
  startAt: string;
  endAt: string;
  remarks: string | null;
  isActive: boolean;
  isOpen: boolean;
  isOnlyDiscount: boolean;
  isAutoApplied: boolean;
  minAmount: number | null;
  maxAmount: number | null;
  discountBy: By | null;
  discountValue: number;
  paymentType: string | null;
  offerType: string | null;
  attachment: { name: string; type: string | null } | null;
  createdBy: string;
  updatedBy: string | null;
  items: OfferItem[];
  outlets: OutletOption[];
}

interface Options {
  layers: { id: string; name: string; level: number; nodes: { id: string; code: string; name: string }[] }[];
  channels: { id: string; name: string; outlets: number }[];
  categories: { id: string; parentId: string | null; level: number; name: string }[];
  items: ItemOption[];
}

const TABS: { id: Kind; label: string; title: string }[] = [
  { id: "SPECIAL", label: "Special Discount", title: "Special Discount" },
  { id: "PRODUCT", label: "Product Discount", title: "Product Discount" },
  { id: "OFFER", label: "Offer", title: "Offer" },
];
const PAYMENT: Record<string, string> = { ALL: "All", CASH: "Cash", CREDIT: "Credit" };
const BY_OPTIONS = [
  { value: "PERCENT", label: "Percentage" },
  { value: "AMOUNT", label: "Amount" },
];

const th = "px-3 py-2 text-left text-xs font-semibold text-ink-muted whitespace-nowrap";
const td = "px-3 py-1.5 text-[13px] text-ink";
const dash = <span className="text-ink-faint">—</span>;
const cell = "h-8 w-full min-w-20 text-right tabular-nums";

const pad = (n: number) => String(n).padStart(2, "0");
/** "YYYY-MM-DDTHH:mm" of a Date in the browser's time zone. */
const localValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fmtDate = (v: string) => `${v.slice(8, 10)}-${v.slice(5, 7)}-${v.slice(0, 4)}`;
const fmtTime = (v: string) => {
  const h = Number(v.slice(11, 13));
  return `${h % 12 || 12}:${v.slice(14, 16)} ${h < 12 ? "AM" : "PM"}`;
};
const fmtDateTime = (v: string) => `${fmtDate(v)} ${fmtTime(v)}`;
const fmtIso = (iso: string) => fmtDate(localValue(new Date(iso)));
const fmtNum = (n: number | null | undefined) => (n === null || n === undefined ? "" : n.toLocaleString("en-US", { maximumFractionDigits: 3 }));
const byText = (by: By | null, value: number | null) => (value === null ? "" : by === "AMOUNT" ? `${money(value)} Tk` : `${fmtNum(value)}%`);
const monthBounds = () => {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return { from: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`, to: `${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(last.getDate())}` };
};
const toNumber = (v: string) => (v.trim() === "" ? undefined : Number(v));

// ── List (tabs) ──────────────────────────────────────────────────────────────

export function OfferAndDiscountView() {
  const [tab, setTab] = useState<Kind>("SPECIAL");
  const [editing, setEditing] = useState<{ kind: Kind; id: string | null } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  if (editing)
    return (
      <OfferSetup
        key={`${editing.kind}-${editing.id ?? "new"}`}
        kind={editing.kind}
        offerId={editing.id}
        onClose={() => setEditing(null)}
        onSaved={() => setReloadKey((k) => k + 1)}
      />
    );

  return (
    <RtmPage page={offerAndDiscount}>
      <Card className="overflow-hidden">
        <Tabs tabs={TABS} value={tab} onChange={setTab} label="Offer and discount type" className="px-4" panelClassName="p-4">
          <OfferList key={`${tab}-${reloadKey}`} kind={tab} onCreate={() => setEditing({ kind: tab, id: null })} onEdit={(id) => setEditing({ kind: tab, id })} />
        </Tabs>
      </Card>
    </RtmPage>
  );
}

function OfferList({ kind, onCreate, onEdit }: { kind: Kind; onCreate: () => void; onEdit: (id: string) => void }) {
  const can = useFeaturePermissions(rtmPaths.offerAndDiscount);
  const opts = useResource("rtm-offer-options", () => rtmApi.get<Options>("offer-and-discount/options"));
  const [draft, setDraft] = useState(() => ({ layerId: "", nodeId: "", status: "all", ...(kind === "PRODUCT" ? monthBounds() : { from: "", to: "" }) }));
  const [applied, setApplied] = useState(draft);
  const query = { kind, layerId: applied.layerId, nodeId: applied.nodeId, status: applied.status, from: applied.from, to: applied.to };
  const list = useResource(`rtm-offers-${JSON.stringify(query)}`, () => rtmApi.get<OfferRow[]>("offer-and-discount", query));
  const { busy, run } = useAction(list.reload);
  const [viewing, setViewing] = useState<OfferRow | null>(null);
  const layer = opts.data?.layers.find((l) => l.id === draft.layerId);

  const status = (o: OfferRow) =>
    can.edit ? (
      <ActiveSwitch checked={o.isActive} label={o.name} busy={busy === o.id} onToggle={() => run(o.id, () => rtmApi.patch(`offer-and-discount/${o.id}/status`, { isActive: !o.isActive }), `${o.name} ${o.isActive ? "deactivated" : "activated"}.`)} />
    ) : (
      <Badge variant={o.isActive ? "success" : "neutral"}>{o.isActive ? "Active" : "Inactive"}</Badge>
    );
  const actions = (o: OfferRow) => (
    <div className="flex items-center justify-center gap-0.5">
      <Button variant="ghost" size="icon" aria-label={`View ${o.name}`} title="View" onClick={() => setViewing(o)}>
        <Eye />
      </Button>
      {can.edit && (
        <Button variant="ghost" size="icon" aria-label={`Edit ${o.name}`} title="Edit" onClick={() => onEdit(o.id)}>
          <Pencil />
        </Button>
      )}
    </div>
  );
  const yesNo = (on: boolean) => <Badge variant={on ? "primary" : "neutral"}>{on ? "Yes" : "No"}</Badge>;
  const sl: Column<OfferRow> = { id: "sl", header: "SL", cell: (_o, i) => i + 1, className: "w-12 text-center tabular-nums" };
  const nameCol: Column<OfferRow> = { id: "name", header: "Offer Name", cell: (o) => <span className="font-medium text-ink">{o.name}</span>, sortValue: (o) => o.name };
  const codeCol: Column<OfferRow> = { id: "code", header: "Offer Code", cell: (o) => <span className="font-mono text-xs">{o.code}</span>, sortValue: (o) => o.code };
  const layerCol: Column<OfferRow> = { id: "layer", header: "Layer", cell: (o) => o.layer, sortValue: (o) => o.layer };
  const wiseCol: Column<OfferRow> = { id: "layerWise", header: "Layer Wise", cell: (o) => o.layerWise, sortValue: (o) => o.layerWise };
  const statusCol: Column<OfferRow> = { id: "status", header: kind === "SPECIAL" ? "Active/InActive" : "Status", cell: status, className: "text-center" };
  const actionCol: Column<OfferRow> = { id: "actions", header: "Action", cell: actions, className: "w-24 text-center" };

  const columns: Column<OfferRow>[] =
    kind === "SPECIAL"
      ? [
          sl,
          nameCol,
          { ...layerCol, cell: (o) => (o.layerWise === "All" ? o.layer : `${o.layer} · ${o.layerWise}`) },
          { id: "value", header: "Amount/Percentage", cell: (o) => byText(o.discountBy, o.discountValue), className: "text-right tabular-nums" },
          { id: "min", header: "Min Amount", cell: (o) => money(o.minAmount ?? 0), className: "text-right tabular-nums", sortValue: (o) => o.minAmount ?? 0 },
          { id: "max", header: "Max Amount", cell: (o) => money(o.maxAmount ?? 0), className: "text-right tabular-nums", sortValue: (o) => o.maxAmount ?? 0 },
          { id: "from", header: "From Date", cell: (o) => fmtDate(o.startAt), className: "whitespace-nowrap tabular-nums", sortValue: (o) => o.startAt },
          { id: "to", header: "To Date", cell: (o) => fmtDate(o.endAt), className: "whitespace-nowrap tabular-nums", sortValue: (o) => o.endAt },
          { id: "start", header: "Start Time", cell: (o) => fmtTime(o.startAt), className: "whitespace-nowrap tabular-nums", hideBelow: "lg" },
          { id: "end", header: "End Time", cell: (o) => fmtTime(o.endAt), className: "whitespace-nowrap tabular-nums", hideBelow: "lg" },
          { id: "only", header: "Is Only Discount Applied", cell: (o) => yesNo(o.isOnlyDiscount), className: "text-center", hideBelow: "md" },
          { id: "auto", header: "Is Auto Applied", cell: (o) => yesNo(o.isAutoApplied), className: "text-center", hideBelow: "md" },
          statusCol,
          actionCol,
        ]
      : kind === "PRODUCT"
        ? [
            sl,
            codeCol,
            nameCol,
            layerCol,
            wiseCol,
            { id: "remarks", header: "Remarks", cell: (o) => o.remarks ?? dash, hideBelow: "lg" },
            { id: "period", header: "Time Period", cell: (o) => <span className="whitespace-nowrap tabular-nums">{fmtDateTime(o.startAt)} – {fmtDateTime(o.endAt)}</span>, sortValue: (o) => o.startAt },
            { id: "payment", header: "Payment Type", cell: (o) => PAYMENT[o.paymentType ?? ""] ?? dash, hideBelow: "md" },
            { id: "items", header: "Items", cell: (o) => o.items, className: "text-center tabular-nums", sortValue: (o) => o.items },
            { id: "createdBy", header: "Created By", cell: (o) => o.createdBy, hideBelow: "lg" },
            { id: "created", header: "Created Date", cell: (o) => fmtIso(o.createdAt), className: "whitespace-nowrap tabular-nums", sortValue: (o) => o.createdAt, hideBelow: "md" },
            { id: "modified", header: "Modified Date", cell: (o) => fmtIso(o.updatedAt), className: "whitespace-nowrap tabular-nums", sortValue: (o) => o.updatedAt, hideBelow: "lg" },
            statusCol,
            actionCol,
          ]
        : [
            sl,
            { id: "created", header: "Create Date", cell: (o) => fmtIso(o.createdAt), className: "whitespace-nowrap tabular-nums", sortValue: (o) => o.createdAt },
            codeCol,
            nameCol,
            { id: "type", header: "Offer Type", cell: () => "Item Offer" },
            { ...layerCol, cell: (o) => (o.layerWise === "All" ? o.layer : `${o.layer} · ${o.layerWise}`) },
            { id: "from", header: "From Date Time", cell: (o) => fmtDateTime(o.startAt), className: "whitespace-nowrap tabular-nums", sortValue: (o) => o.startAt },
            { id: "to", header: "To Date Time", cell: (o) => fmtDateTime(o.endAt), className: "whitespace-nowrap tabular-nums", sortValue: (o) => o.endAt },
            { id: "group", header: "Customer Group", cell: (o) => o.channel, hideBelow: "md" },
            statusCol,
            actionCol,
          ];

  return (
    <div className="flex flex-col gap-3">
      <form
        className="contents"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(draft);
        }}
      >
        <FilterBar loading={!opts.data && !opts.error}>
          <SelectField
            label="Layer"
            className="w-44"
            value={draft.layerId}
            onChange={(e) => setDraft((d) => ({ ...d, layerId: e.target.value, nodeId: "" }))}
            options={[{ value: "", label: "All layers" }, ...(opts.data?.layers ?? []).map((l) => ({ value: l.id, label: l.name }))]}
          />
          <ComboPick
            label="Layer Wise"
            className="w-52"
            disabled={!layer}
            options={(layer?.nodes ?? []).map((n) => ({ id: n.id, label: n.name }))}
            selectedId={draft.nodeId}
            onPick={(id) => setDraft((d) => ({ ...d, nodeId: id ?? "" }))}
            placeholder={layer ? `All ${layer.name}` : "Select a layer first"}
          />
          <SelectField
            label="Status"
            className="w-32"
            value={draft.status}
            onChange={(e) => setDraft((d) => ({ ...d, status: e.target.value }))}
            options={[
              { value: "all", label: "All" },
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
            ]}
          />
          <TextField label="From Date" type="date" className="w-40" value={draft.from} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} />
          <TextField label="To Date" type="date" className="w-40" value={draft.to} min={draft.from || undefined} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} />
          <Button type="submit" variant="primary" loading={list.loading && !!list.data}>
            View
          </Button>
          <div className="ml-auto self-end">
            {can.create && (
              <Button variant="primary" onClick={onCreate}>
                <Plus /> Create
              </Button>
            )}
          </div>
        </FilterBar>
      </form>
      {list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <DataTable
          rows={list.data}
          columns={columns}
          getRowId={(o) => o.id}
          getRowLabel={(o) => o.name}
          modifiedAt={(o) => o.updatedAt}
          search={{ placeholder: "Search…", match: (o, q) => `${o.code} ${o.name} ${o.layer} ${o.layerWise} ${o.remarks ?? ""} ${o.createdBy}`.toLowerCase().includes(q) }}
          emptyState={
            <EmptyState title={`No ${TABS.find((t) => t.id === kind)!.title.toLowerCase()} found`}>
              {can.create ? "Change the filters, or Create one." : "Change the filters to see more."}
            </EmptyState>
          }
        />
      )}
      {viewing && <OfferDetailDialog row={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

function ActiveSwitch({ checked, label, busy, onToggle }: { checked: boolean; label: string; busy: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={`${checked ? "Deactivate" : "Activate"} ${label}`}
      title={checked ? "Active (click to deactivate)" : "Inactive (click to activate)"}
      disabled={busy}
      onClick={onToggle}
      className="group inline-flex h-8 min-w-11 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:cursor-wait"
    >
      <span className={cn("relative inline-flex h-5 w-9 items-center rounded-full transition-colors", checked ? "bg-blue-600 group-hover:bg-blue-700" : "bg-slate-300 group-hover:bg-slate-400")}>
        <span className={cn("absolute size-4 rounded-full bg-white shadow-xs transition-transform", checked ? "translate-x-[18px]" : "translate-x-0.5")}>
          {busy && <Loader2 className="size-4 animate-spin p-0.5 text-blue-600" />}
        </span>
      </span>
    </button>
  );
}

// ── Details ──────────────────────────────────────────────────────────────────

function OfferDetailDialog({ row, onClose }: { row: OfferRow; onClose: () => void }) {
  const detail = useResource(`rtm-offer-${row.id}`, () => rtmApi.get<OfferDetail>(`offer-and-discount/${row.id}`));
  const d = detail.data;
  const facts: [string, ReactNode][] = d
    ? [
        ["Layer", d.layer ? `${d.layer}${d.layerWise ? ` · ${d.layerWise}` : ""}` : "All"],
        ["Start", fmtDateTime(d.startAt)],
        ["End", fmtDateTime(d.endAt)],
        ...(d.kind === "SPECIAL"
          ? ([
              ["Discount", byText(d.discountBy, d.discountValue)],
              ["Order amount", `${money(d.minAmount ?? 0)} – ${money(d.maxAmount ?? 0)} Tk`],
              ["Outlets", d.isOpen ? "Every outlet (Is Open)" : `${d.outlets.length} outlet${d.outlets.length === 1 ? "" : "s"}`],
              ["Auto applied", d.isAutoApplied ? "Yes" : "No"],
              ["Only this discount", d.isOnlyDiscount ? "Yes (no item discounts)" : "No"],
            ] as [string, ReactNode][])
          : d.kind === "PRODUCT"
            ? ([["Payment type", PAYMENT[d.paymentType ?? ""] ?? "—"]] as [string, ReactNode][])
            : ([
                ["Offer type", "Item Offer"],
                ["Customer group", d.channel ?? "All"],
              ] as [string, ReactNode][])),
        ["Status", d.isActive ? "Active" : "Inactive"],
        ["Remarks", d.remarks ?? "—"],
        [
          "Attachment",
          d.attachment ? (
            <a className="text-blue-600 underline-offset-2 hover:underline" href={`/api/rtm/offer-and-discount/${d.id}/attachment`} target="_blank" rel="noreferrer">
              {d.attachment.name}
            </a>
          ) : (
            "—"
          ),
        ],
        ["Created by", d.createdBy],
        ...(d.updatedBy ? ([["Last saved by", d.updatedBy]] as [string, ReactNode][]) : []),
      ]
    : [];
  return (
    <Dialog open size="2xl" title={`${row.name} · Details`} description={row.code} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      {detail.error ? (
        <ErrorState message={detail.error.message} onRetry={detail.reload} />
      ) : !d ? (
        <LoadingState />
      ) : (
        <div className="flex flex-col gap-4">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded border border-line bg-canvas p-3 text-[13px] sm:grid-cols-2">
            {facts.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-ink-muted">{k}</dt>
                <dd className="text-right font-medium text-ink">{v}</dd>
              </div>
            ))}
          </dl>
          {d.kind === "SPECIAL" ? !d.isOpen && <OutletTable outlets={d.outlets} /> : d.kind === "PRODUCT" ? <ProductTable items={d.items} /> : <OfferItemTable items={d.items} itemOptions={[]} />}
        </div>
      )}
    </Dialog>
  );
}

// ── Setup (create / edit) ────────────────────────────────────────────────────

function OfferSetup({ kind, offerId, onClose, onSaved }: { kind: Kind; offerId: string | null; onClose: () => void; onSaved: () => void }) {
  const opts = useResource("rtm-offer-options", () => rtmApi.get<Options>("offer-and-discount/options"));
  const detail = useResource(offerId ? `rtm-offer-${offerId}` : null, () => rtmApi.get<OfferDetail>(`offer-and-discount/${offerId}`));
  const title = `${offerId ? "Edit" : "Create"} ${TABS.find((t) => t.id === kind)!.title}`;
  const error = opts.error ?? detail.error;
  if (error)
    return (
      <SetupShell title={title} onClose={onClose}>
        <ErrorState message={error.message} onRetry={() => (opts.error ? opts.reload() : detail.reload())} />
      </SetupShell>
    );
  if (!opts.data || (offerId && !detail.data))
    return (
      <SetupShell title={title} onClose={onClose}>
        <LoadingState />
      </SetupShell>
    );
  return <OfferForm kind={kind} title={title} options={opts.data} offer={detail.data ?? null} onClose={onClose} onSaved={onSaved} />;
}

function SetupShell({ title, subtitle, actions, onClose, busy = false, children }: { title: string; subtitle?: string; actions?: ReactNode; onClose: () => void; busy?: boolean; children: ReactNode }) {
  return (
    <PageContainer full>
      <PageHead
        title={
          <span className="flex items-center gap-2">
            <Button variant="ghost" size="icon" aria-label="Back to Offer & Discount" title="Back" onClick={onClose} disabled={busy}>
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

function SectionCard({ icon, title, aside, children }: { icon: ReactNode; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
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

/** One item row being edited (numbers kept as typed). */
interface Line {
  item: ItemOption;
  discountBy: By;
  discountValue: string;
  internalPercent: string;
  supplierPercent: string;
  maxQty: string;
  buyQty: string;
  freeItemId: string;
  freeQty: string;
}

const str = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

function OfferForm({ kind, title, options: o, offer, onClose, onSaved }: { kind: Kind; title: string; options: Options; offer: OfferDetail | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const formRef = useRef<HTMLFormElement>(null);
  const [saving, setSaving] = useState(false);
  const [head, setHead] = useState(() => {
    const start = new Date();
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 23, 59);
    return {
      name: offer?.name ?? "",
      layerId: offer?.layerId ?? "",
      nodeId: offer?.nodeId ?? "",
      startAt: offer?.startAt ?? localValue(start),
      endAt: offer?.endAt ?? (kind === "SPECIAL" ? localValue(end) : ""),
      remarks: offer?.remarks ?? "",
      isActive: offer?.isActive ?? true,
      isOpen: offer?.isOpen ?? false,
      isOnlyDiscount: offer?.isOnlyDiscount ?? false,
      isAutoApplied: offer?.isAutoApplied ?? false,
      minAmount: str(offer?.minAmount),
      maxAmount: str(offer?.maxAmount),
      discountBy: (offer?.discountBy ?? "PERCENT") as By,
      discountValue: offer && offer.kind === "SPECIAL" ? str(offer.discountValue) : "",
      paymentType: offer?.paymentType ?? "ALL",
      channelId: offer?.channelId ?? "",
    };
  });
  const set = <K extends keyof typeof head>(key: K, value: (typeof head)[K]) => setHead((h) => ({ ...h, [key]: value }));
  const [file, setFile] = useState<File | null>(null);
  const [dropAttachment, setDropAttachment] = useState(false);
  const [lines, setLines] = useState<Line[]>(
    () =>
      offer?.items.map((i) => ({
        item: i,
        discountBy: (i.discountBy ?? "PERCENT") as By,
        discountValue: str(i.discountValue),
        internalPercent: str(i.internalPercent),
        supplierPercent: str(i.supplierPercent),
        maxQty: str(i.maxQty),
        buyQty: str(i.buyQty),
        freeItemId: i.freeItemId ?? i.id,
        freeQty: str(i.freeQty),
      })) ?? [],
  );
  const [outlets, setOutlets] = useState<OutletOption[]>(offer?.outlets ?? []);
  const layer = o.layers.find((l) => l.id === head.layerId);

  const save = async () => {
    if (!formRef.current?.reportValidity()) return;
    if (!head.nodeId) return toast.error("Pick the Layer Wise.");
    if (kind !== "SPECIAL" && lines.length === 0) return toast.error("Add at least one item.");
    if (kind === "SPECIAL" && !head.isOpen && outlets.length === 0) return toast.error("Add outlets in Outlet Setup, or tick Is Open for every outlet.");
    setSaving(true);
    try {
      const common = { kind, name: head.name, layerId: head.layerId, nodeId: head.nodeId, startAt: head.startAt, endAt: head.endAt, remarks: head.remarks, isActive: head.isActive };
      const body =
        kind === "SPECIAL"
          ? { ...common, isOpen: head.isOpen, isOnlyDiscount: head.isOnlyDiscount, isAutoApplied: head.isAutoApplied, minAmount: head.minAmount, maxAmount: head.maxAmount, discountBy: head.discountBy, discountValue: head.discountValue, outletIds: head.isOpen ? [] : outlets.map((x) => x.id) }
          : kind === "PRODUCT"
            ? {
                ...common,
                paymentType: head.paymentType,
                items: lines.map((l) => ({ itemId: l.item.id, discountBy: l.discountBy, discountValue: l.discountValue, internalPercent: l.internalPercent, supplierPercent: l.supplierPercent, maxQty: l.maxQty })),
              }
            : { ...common, offerType: "ITEM", channelId: head.channelId, items: lines.map((l) => ({ itemId: l.item.id, buyQty: l.buyQty, freeItemId: l.freeItemId === l.item.id ? "" : l.freeItemId, freeQty: l.freeQty, maxQty: l.maxQty })) };
      const saved = offer ? (await rtmApi.patch<{ id: string }>(`offer-and-discount/${offer.id}`, body), { id: offer.id }) : await rtmApi.post<{ id: string }>("offer-and-discount", body);
      let note = "";
      try {
        if (file) {
          const form = new FormData();
          form.set("file", file);
          await apiRequest(`/api/rtm/offer-and-discount/${saved.id}/attachment`, { method: "POST", body: form });
        } else if (dropAttachment && offer?.attachment) await rtmApi.del(`offer-and-discount/${saved.id}/attachment`);
      } catch (error) {
        note = ` The attachment was not saved: ${errorMessage(error)}`;
      }
      toast.success(`${head.name} saved.${note}`);
      onSaved();
      onClose();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const attachmentName = file?.name ?? (!dropAttachment ? offer?.attachment?.name : undefined);

  return (
    <SetupShell
      title={title}
      subtitle={offer ? `${offer.code} · ${offer.name}` : undefined}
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
        <SectionCard
          icon={kind === "OFFER" ? <Gift /> : <BadgePercent />}
          title={kind === "SPECIAL" ? "Special Discount Offer Setup" : kind === "PRODUCT" ? "Product Discount Offer Setup" : "Offer Setup"}
          aside={<CheckboxField label="Is Active" checked={head.isActive} onChange={(e) => set("isActive", e.target.checked)} />}
        >
          <div className="flex flex-col gap-4">
            {kind === "SPECIAL" && (
              <div className="flex flex-wrap gap-x-8 gap-y-2 rounded border border-line bg-canvas px-3 py-2">
                <CheckboxField label="Is Open (every outlet)" checked={head.isOpen} onChange={(e) => set("isOpen", e.target.checked)} />
                <CheckboxField label="Is Only Discount Applied" checked={head.isOnlyDiscount} onChange={(e) => set("isOnlyDiscount", e.target.checked)} />
                <CheckboxField label="Is Auto Applied" checked={head.isAutoApplied} onChange={(e) => set("isAutoApplied", e.target.checked)} />
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <TextField label="Offer Name" required maxLength={150} value={head.name} onChange={(e) => set("name", e.target.value)} placeholder="Offer Name" />
              <SelectField
                label="Layer"
                required
                value={head.layerId}
                onChange={(e) => setHead((h) => ({ ...h, layerId: e.target.value, nodeId: "" }))}
                options={[{ value: "", label: "Select Layer" }, ...o.layers.map((l) => ({ value: l.id, label: l.name }))]}
              />
              <ComboPick
                label="Layer Wise"
                required
                disabled={!layer}
                options={(layer?.nodes ?? []).map((n) => ({ id: n.id, label: n.name }))}
                selectedId={head.nodeId}
                onPick={(id) => set("nodeId", id ?? "")}
                placeholder={layer ? `Select / search ${layer.name}` : "Select Layer first"}
              />
              {kind === "PRODUCT" ? (
                <SelectField
                  label="Payment Type"
                  required
                  value={head.paymentType}
                  onChange={(e) => set("paymentType", e.target.value)}
                  options={Object.entries(PAYMENT).map(([value, label]) => ({ value, label }))}
                />
              ) : kind === "OFFER" ? (
                <SelectField label="Offer Type" required value="ITEM" onChange={() => undefined} options={[{ value: "ITEM", label: "Item Offer" }]} />
              ) : (
                <span className="hidden xl:block" />
              )}
              <TextField label={kind === "OFFER" ? "From Date Time" : kind === "PRODUCT" ? "Start Time" : "Start Date"} type="datetime-local" required value={head.startAt} onChange={(e) => set("startAt", e.target.value)} />
              <TextField label={kind === "OFFER" ? "To Date Time" : kind === "PRODUCT" ? "End Time" : "End Date"} type="datetime-local" required min={head.startAt || undefined} value={head.endAt} onChange={(e) => set("endAt", e.target.value)} />
              {kind === "OFFER" && (
                <SelectField
                  label="Customer Group"
                  value={head.channelId}
                  onChange={(e) => set("channelId", e.target.value)}
                  options={[{ value: "", label: "All" }, ...o.channels.map((c) => ({ value: c.id, label: c.name }))]}
                />
              )}
              <TextField label="Remarks" maxLength={500} value={head.remarks} onChange={(e) => set("remarks", e.target.value)} placeholder="Remarks" className={kind === "OFFER" ? "" : "xl:col-span-2"} />
            </div>
            <AttachmentPicker
              name={attachmentName}
              stored={!file && !dropAttachment && !!offer?.attachment}
              href={offer ? `/api/rtm/offer-and-discount/${offer.id}/attachment` : undefined}
              onPick={(f) => {
                setFile(f);
                setDropAttachment(false);
              }}
              onClear={() => {
                setFile(null);
                setDropAttachment(true);
              }}
            />
            {kind === "SPECIAL" && (
              <>
                <h3 className="border-t border-line pt-3 text-[13px] font-semibold text-ink">Discount &amp; Offer Setup</h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <TextField label="From Amount" type="number" min={0} step="any" required value={head.minAmount} onChange={(e) => set("minAmount", e.target.value)} placeholder="From Amount" />
                  <TextField label="To Amount" type="number" min={head.minAmount || 0} step="any" required value={head.maxAmount} onChange={(e) => set("maxAmount", e.target.value)} placeholder="To Amount" />
                  <SelectField label="Discount By" required value={head.discountBy} onChange={(e) => set("discountBy", e.target.value as By)} options={BY_OPTIONS} />
                  <TextField
                    label={head.discountBy === "PERCENT" ? "Discount Percentage" : "Discount Amount (Tk)"}
                    type="number"
                    min={0}
                    max={head.discountBy === "PERCENT" ? 100 : undefined}
                    step="any"
                    required
                    value={head.discountValue}
                    onChange={(e) => set("discountValue", e.target.value)}
                    placeholder={head.discountBy === "PERCENT" ? "Discount Percentage" : "Discount Amount"}
                  />
                </div>
                <p className="text-xs text-ink-muted">An order of {head.minAmount || "…"} to {head.maxAmount || "…"} Tk gets {head.discountBy === "PERCENT" ? `${head.discountValue || "…"}%` : `${head.discountValue || "…"} Tk`} off{head.isAutoApplied ? ", applied by itself" : ", when picked on the order"}{head.isOnlyDiscount ? "; item discounts are then not given" : ""}.</p>
              </>
            )}
          </div>
        </SectionCard>

        {kind === "SPECIAL" ? (
          <OutletSetup channels={o.channels} outlets={outlets} onChange={setOutlets} open={head.isOpen} />
        ) : (
          <ItemSetup kind={kind} options={o} lines={lines} onChange={setLines} />
        )}
      </form>
    </SetupShell>
  );
}

function AttachmentPicker({ name, stored, href, onPick, onClear }: { name?: string; stored: boolean; href?: string; onPick: (f: File) => void; onClear: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <input ref={input} type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} onChange={(e) => e.target.files?.[0] && onPick(e.target.files[0])} />
      <Button variant="secondary" onClick={() => input.current?.click()}>
        <Paperclip /> {name ? "Change Attachment" : "Attachment"}
      </Button>
      {name ? (
        <span className="flex min-w-0 items-center gap-1 rounded border border-line bg-canvas py-0.5 pl-2 text-[13px]">
          {stored && href ? (
            <a href={href} target="_blank" rel="noreferrer" className="truncate text-blue-600 hover:underline">
              {name}
            </a>
          ) : (
            <span className="truncate">{name}</span>
          )}
          <Button variant="ghost" size="icon" aria-label="Remove attachment" title="Remove" onClick={onClear}>
            <X />
          </Button>
        </span>
      ) : (
        <span className="text-xs text-ink-muted">PDF, PNG, JPEG or WebP, up to 5 MB.</span>
      )}
    </div>
  );
}

// ── Special Discount › Outlet Setup ──────────────────────────────────────────

function OutletSetup({ channels, outlets, onChange, open }: { channels: Options["channels"]; outlets: OutletOption[]; onChange: (o: OutletOption[]) => void; open: boolean }) {
  const toast = useToast();
  const [group, setGroup] = useState("");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState("");
  const [result, setResult] = useState<{ q: string; rows: OutletOption[] }>({ q: "", rows: [] });
  const term = q.trim();
  const found = result.q === term ? result.rows : [];
  const searching = term.length >= 3 && result.q !== term;
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    if (term.length < 3) return;
    let live = true;
    const t = setTimeout(() => {
      rtmApi
        .get<OutletOption[]>("offer-and-discount/outlets", { q: term })
        .then((rows) => live && setResult({ q: term, rows }))
        .catch(() => live && setResult({ q: term, rows: [] }));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [term]);

  const have = new Set(outlets.map((x) => x.id));
  const add = async () => {
    if (!group && !picked) return toast.error("Pick an outlet group or an outlet.");
    setAdding(true);
    try {
      const next = group ? await rtmApi.get<OutletOption[]>("offer-and-discount/outlets", { channelId: group }) : found.filter((x) => x.id === picked);
      const fresh = next.filter((x) => !have.has(x.id));
      if (!fresh.length) return toast.error(next.length ? "Already added." : "That outlet group has no active outlet.");
      onChange([...outlets, ...fresh]);
      toast.success(`${fresh.length} outlet${fresh.length === 1 ? "" : "s"} added.`);
      setPicked("");
      setGroup("");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setAdding(false);
    }
  };
  const shown = filter ? outlets.filter((x) => `${x.code} ${x.name} ${x.channel ?? ""} ${x.distributor}`.toLowerCase().includes(filter.toLowerCase())) : outlets;

  return (
    <SectionCard icon={<Store />} title="Outlet Setup" aside={<Badge variant={open ? "success" : outlets.length ? "primary" : "neutral"}>{open ? "Every outlet" : `${outlets.length} outlet${outlets.length === 1 ? "" : "s"}`}</Badge>}>
      {open ? (
        <p className="text-[13px] text-ink-muted">Is Open is ticked: every outlet in the chosen Layer Wise gets this discount. Untick it to pick outlets.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 items-end gap-3 rounded border border-line bg-canvas p-3 sm:grid-cols-2 xl:grid-cols-[repeat(2,minmax(0,1fr))_auto]">
            <SelectField
              label="Outlet Group"
              value={group}
              onChange={(e) => {
                setGroup(e.target.value);
                setPicked("");
              }}
              options={[{ value: "", label: "Outlet Group (adds all its outlets)" }, ...channels.map((c) => ({ value: c.id, label: `${c.name} (${c.outlets})` }))]}
            />
            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-ink-muted" htmlFor="offer-outlet-search">
                Select Outlet
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-ink-faint" aria-hidden />
                <input
                  id="offer-outlet-search"
                  className={cn(CONTROL, "h-8 w-full pl-8")}
                  disabled={!!group}
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    setPicked("");
                  }}
                  placeholder="Search outlet (min 3 letters)"
                  autoComplete="off"
                />
                {searching && <Loader2 className="absolute top-1/2 right-2 size-4 -translate-y-1/2 animate-spin text-ink-faint" aria-hidden />}
              </div>
            </div>
            <Button variant="primary" onClick={add} loading={adding}>
              {!adding && <Plus />} Add
            </Button>
            {term.length >= 3 && !group && (
              <ul className="max-h-48 overflow-auto rounded border border-line bg-surface sm:col-span-2 xl:col-span-3" aria-label="Matching outlets">
                {found.length === 0 && !searching ? (
                  <li className="px-3 py-2 text-[13px] text-ink-muted">No outlet matches “{q}”.</li>
                ) : (
                  found.map((x) => (
                    <li key={x.id}>
                      <button
                        type="button"
                        disabled={have.has(x.id)}
                        onClick={() => setPicked(x.id)}
                        className={cn("flex min-h-8 w-full items-center gap-2 px-3 py-1 text-left text-[13px] hover:bg-hover disabled:cursor-default disabled:text-ink-faint", picked === x.id && "bg-blue-50 text-blue-700")}
                      >
                        <span className="font-mono text-xs">{x.code}</span>
                        <span className="flex-1 truncate">{x.name}</span>
                        <span className="text-xs text-ink-muted">{have.has(x.id) ? "Added" : x.distributor}</span>
                      </button>
                    </li>
                  ))
                )}
              </ul>
            )}
          </div>
          <div className="flex justify-end">
            <div className="relative w-full max-w-72">
              <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-ink-faint" aria-hidden />
              <input aria-label="Search added outlets" className={cn(CONTROL, "h-8 w-full pl-8")} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search…" />
            </div>
          </div>
          <OutletTable outlets={shown} onRemove={(id) => onChange(outlets.filter((x) => x.id !== id))} />
        </div>
      )}
    </SectionCard>
  );
}

function OutletTable({ outlets, onRemove }: { outlets: OutletOption[]; onRemove?: (id: string) => void }) {
  return (
    <div className="max-h-[55vh] overflow-auto rounded border border-line">
      <table className="w-full">
        <thead className="sticky top-0 z-10 bg-blue-50">
          <tr>
            <th className={cn(th, "w-12 text-center")}>SL</th>
            <th className={th}>Outlet Code</th>
            <th className={th}>Outlet Name</th>
            <th className={th}>Outlet Group</th>
            <th className={th}>Distributor</th>
            {onRemove && <th className={cn(th, "w-16 text-center")}>Action</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {outlets.length === 0 ? (
            <tr>
              <td colSpan={onRemove ? 6 : 5} className="px-3 py-10 text-center">
                <Store className="mx-auto mb-1.5 size-7 text-ink-faint" aria-hidden />
                <p className="text-[13px] font-medium text-ink">No outlets yet</p>
                {onRemove && <p className="text-xs text-ink-muted">Pick an outlet group or search an outlet above, then Add.</p>}
              </td>
            </tr>
          ) : (
            outlets.map((x, i) => (
              <tr key={x.id} className="hover:bg-hover">
                <td className={cn(td, "text-center tabular-nums text-ink-muted")}>{i + 1}</td>
                <td className={cn(td, "font-mono text-xs whitespace-nowrap")}>{x.code}</td>
                <td className={td}>{x.name}</td>
                <td className={td}>{x.channel ?? dash}</td>
                <td className={td}>{x.distributor}</td>
                {onRemove && (
                  <td className="text-center">
                    <Button variant="ghost" size="icon" aria-label={`Remove ${x.name}`} title="Remove" className="hover:text-danger" onClick={() => onRemove(x.id)}>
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

// ── Product Discount / Offer › Item Setup ────────────────────────────────────

function ItemSetup({ kind, options: o, lines, onChange }: { kind: "PRODUCT" | "OFFER"; options: Options; lines: Line[]; onChange: (l: Line[]) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ category: "", subCategory: "", minorCategory: "", itemId: "", all: false });
  const [v, setV] = useState({ discountBy: "PERCENT" as By, discountValue: "", maxQty: "", buyQty: "", freeItemId: "", freeQty: "" });
  const [filter, setFilter] = useState("");
  const level = (n: number, parentId: string) => o.categories.filter((c) => c.level === n && (!parentId || c.parentId === parentId));
  const chosen = f.minorCategory || f.subCategory || f.category;
  const have = useMemo(() => new Set(lines.map((l) => l.item.id)), [lines]);
  const addable = useMemo(() => o.items.filter((it) => !have.has(it.id) && (!chosen || it.categoryIds.includes(chosen))), [o.items, have, chosen]);
  const itemOptions = useMemo(() => o.items.map((it) => ({ id: it.id, label: `${it.code} · ${it.name}` })), [o.items]);

  const add = () => {
    if (!f.all && !f.itemId) return toast.error("Select an item, or tick All to add every item shown.");
    if (kind === "PRODUCT" && !(Number(v.discountValue) > 0)) return toast.error(`Enter the ${v.discountBy === "PERCENT" ? "percentage" : "amount"} first.`);
    if (kind === "OFFER" && (!(Number(v.buyQty) > 0) || !(Number(v.freeQty) > 0))) return toast.error("Enter the Buy Qty and Free Qty first.");
    const next = f.all ? addable : addable.filter((it) => it.id === f.itemId);
    if (!next.length) return toast.error(f.all ? "Every item of this selection is already added." : "That item is already added.");
    onChange([
      ...lines,
      ...next.map((item) => ({ item, discountBy: v.discountBy, discountValue: v.discountValue, internalPercent: "", supplierPercent: "", maxQty: v.maxQty, buyQty: v.buyQty, freeItemId: v.freeItemId || item.id, freeQty: v.freeQty })),
    ]);
    setF((x) => ({ ...x, itemId: "", all: false }));
    toast.success(`${next.length} item${next.length === 1 ? "" : "s"} added.`);
  };
  const update = (id: string, patch: Partial<Line>) => onChange(lines.map((l) => (l.item.id === id ? { ...l, ...patch } : l)));
  const remove = (id: string) => onChange(lines.filter((l) => l.item.id !== id));
  const shown = filter ? lines.filter((l) => `${l.item.code} ${l.item.name}`.toLowerCase().includes(filter.toLowerCase())) : lines;

  return (
    <SectionCard icon={kind === "OFFER" ? <Gift /> : <Tag />} title="Item Setup" aside={<Badge variant={lines.length ? "primary" : "neutral"}>{lines.length} item{lines.length === 1 ? "" : "s"}</Badge>}>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-1 items-end gap-3 rounded border border-line bg-canvas p-3 sm:grid-cols-2 xl:grid-cols-4">
          {kind === "PRODUCT" ? (
            <>
              <SelectField label="Discount By" value={v.discountBy} onChange={(e) => setV((x) => ({ ...x, discountBy: e.target.value as By }))} options={BY_OPTIONS} />
              <TextField
                label={v.discountBy === "PERCENT" ? "Percentage" : "Amount (Tk per unit)"}
                type="number"
                min={0}
                max={v.discountBy === "PERCENT" ? 100 : undefined}
                step="any"
                value={v.discountValue}
                onChange={(e) => setV((x) => ({ ...x, discountValue: e.target.value }))}
                placeholder={v.discountBy === "PERCENT" ? "Percentage" : "Amount"}
              />
              <TextField label="Max Quantity (per order)" type="number" min={0} step="any" value={v.maxQty} onChange={(e) => setV((x) => ({ ...x, maxQty: e.target.value }))} placeholder="No limit" />
            </>
          ) : (
            <>
              <TextField label="Buy Qty" type="number" min={0} step="any" value={v.buyQty} onChange={(e) => setV((x) => ({ ...x, buyQty: e.target.value }))} placeholder="e.g. 10" />
              <TextField label="Free Qty" type="number" min={0} step="any" value={v.freeQty} onChange={(e) => setV((x) => ({ ...x, freeQty: e.target.value }))} placeholder="e.g. 1" />
              <ComboPick label="Free Item" options={itemOptions} selectedId={v.freeItemId} onPick={(id) => setV((x) => ({ ...x, freeItemId: id ?? "" }))} placeholder="Same item" />
              <TextField label="Max Free Qty (per order)" type="number" min={0} step="any" value={v.maxQty} onChange={(e) => setV((x) => ({ ...x, maxQty: e.target.value }))} placeholder="No limit" />
            </>
          )}
          <SelectField label="Category" value={f.category} onChange={(e) => setF({ category: e.target.value, subCategory: "", minorCategory: "", itemId: "", all: false })} options={[{ value: "", label: "All categories" }, ...level(1, "").map((c) => ({ value: c.id, label: c.name }))]} />
          <SelectField label="Sub Category" value={f.subCategory} disabled={!f.category} onChange={(e) => setF((x) => ({ ...x, subCategory: e.target.value, minorCategory: "", itemId: "" }))} options={[{ value: "", label: f.category ? "All sub categories" : "Select a category first" }, ...(f.category ? level(2, f.category) : []).map((c) => ({ value: c.id, label: c.name }))]} />
          <SelectField label="Minor Category" value={f.minorCategory} disabled={!f.subCategory} onChange={(e) => setF((x) => ({ ...x, minorCategory: e.target.value, itemId: "" }))} options={[{ value: "", label: f.subCategory ? "All minor categories" : "Select a sub category first" }, ...(f.subCategory ? level(3, f.subCategory) : []).map((c) => ({ value: c.id, label: c.name }))]} />
          <div className="flex flex-col gap-1">
            <ComboPick label="Item" disabled={f.all} options={addable.map((it) => ({ id: it.id, label: `${it.code} · ${it.name}` }))} selectedId={f.itemId} onPick={(id) => setF((x) => ({ ...x, itemId: id ?? "" }))} placeholder={f.all ? `All ${addable.length} items` : "Search item"} />
            <label className="flex min-h-6 w-fit cursor-pointer items-center gap-1.5 text-xs text-ink-muted">
              <input type="checkbox" checked={f.all} onChange={(e) => setF((x) => ({ ...x, all: e.target.checked, itemId: "" }))} className="size-4 accent-blue-600" />
              All ({addable.length} not added yet)
            </label>
          </div>
          <div className="flex items-end sm:col-span-2 xl:col-span-4 xl:justify-end">
            <Button variant="primary" onClick={add}>
              <Plus /> Add
            </Button>
          </div>
        </div>
        <div className="flex justify-end">
          <div className="relative w-full max-w-72">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-ink-faint" aria-hidden />
            <input aria-label="Search added items" className={cn(CONTROL, "h-8 w-full pl-8")} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search…" />
          </div>
        </div>
        {kind === "PRODUCT" ? <ProductTable lines={shown} onUpdate={update} onRemove={remove} /> : <OfferItemTable lines={shown} itemOptions={itemOptions} onUpdate={update} onRemove={remove} />}
      </div>
    </SectionCard>
  );
}

function NoItems({ cols, editable }: { cols: number; editable: boolean }) {
  return (
    <tr>
      <td colSpan={cols} className="px-3 py-10 text-center">
        <ListChecks className="mx-auto mb-1.5 size-7 text-ink-faint" aria-hidden />
        <p className="text-[13px] font-medium text-ink">No items yet</p>
        {editable && <p className="text-xs text-ink-muted">Set the discount, pick an item (or All), then Add.</p>}
      </td>
    </tr>
  );
}

const discounted = (tp: number, by: By, value: number) => Math.max(0, by === "PERCENT" ? tp - (tp * value) / 100 : tp - value);

/** Product Discount items. Editable when `lines` are given, read-only for `items` (details). */
function ProductTable({ lines, items, onUpdate, onRemove }: { lines?: Line[]; items?: OfferItem[]; onUpdate?: (id: string, p: Partial<Line>) => void; onRemove?: (id: string) => void }) {
  const editable = !!lines;
  const rows: Line[] =
    lines ??
    (items ?? []).map((i) => ({ item: i, discountBy: (i.discountBy ?? "PERCENT") as By, discountValue: str(i.discountValue), internalPercent: str(i.internalPercent), supplierPercent: str(i.supplierPercent), maxQty: str(i.maxQty), buyQty: "", freeItemId: "", freeQty: "" }));
  return (
    <div className="max-h-[60vh] overflow-auto rounded border border-line">
      <table className="w-full">
        <thead className="sticky top-0 z-10 bg-blue-50">
          <tr>
            <th className={cn(th, "w-12 text-center")}>SL</th>
            <th className={th}>Item Code</th>
            <th className={th}>Item Name</th>
            <th className={cn(th, "text-right")}>Sales Price</th>
            <th className={th}>Discount By</th>
            <th className={cn(th, "text-right")}>Discount Value</th>
            <th className={cn(th, "text-right")}>Discounted Price</th>
            <th className={cn(th, "text-right")}>Internal Contribution (%)</th>
            <th className={cn(th, "text-right")}>Supplier Contribution (%)</th>
            <th className={cn(th, "text-right")}>Max Quantity</th>
            {editable && <th className={cn(th, "w-14 text-center")}>Action</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.length === 0 ? (
            <NoItems cols={editable ? 11 : 10} editable={editable} />
          ) : (
            rows.map((l, i) => (
              <tr key={l.item.id} className="hover:bg-hover">
                <td className={cn(td, "text-center tabular-nums text-ink-muted")}>{i + 1}</td>
                <td className={cn(td, "font-mono text-xs whitespace-nowrap")}>{l.item.code}</td>
                <td className={td}>{l.item.name}</td>
                <td className={cn(td, "text-right tabular-nums")}>{l.item.tp ? money(l.item.tp) : <span className="text-ink-faint">No price</span>}</td>
                <td className={td}>
                  {editable ? (
                    <select aria-label={`Discount by for ${l.item.name}`} className={cn(CONTROL, "h-8 min-w-28")} value={l.discountBy} onChange={(e) => onUpdate!(l.item.id, { discountBy: e.target.value as By })}>
                      {BY_OPTIONS.map((b) => (
                        <option key={b.value} value={b.value}>
                          {b.label}
                        </option>
                      ))}
                    </select>
                  ) : l.discountBy === "PERCENT" ? (
                    "Percentage"
                  ) : (
                    "Amount"
                  )}
                </td>
                <td className={cn(td, "text-right tabular-nums")}>
                  {editable ? (
                    <input aria-label={`Discount value for ${l.item.name}`} type="number" min={0} max={l.discountBy === "PERCENT" ? 100 : undefined} step="any" required className={cn(CONTROL, cell)} value={l.discountValue} onChange={(e) => onUpdate!(l.item.id, { discountValue: e.target.value })} />
                  ) : (
                    byText(l.discountBy, toNumber(l.discountValue) ?? 0)
                  )}
                </td>
                <td className={cn(td, "text-right tabular-nums")}>{l.item.tp ? money(discounted(l.item.tp, l.discountBy, Number(l.discountValue) || 0)) : dash}</td>
                <td className={cn(td, "text-right tabular-nums")}>
                  {editable ? <input aria-label={`Internal contribution for ${l.item.name}`} type="number" min={0} max={100} step="any" className={cn(CONTROL, cell)} value={l.internalPercent} onChange={(e) => onUpdate!(l.item.id, { internalPercent: e.target.value, supplierPercent: e.target.value === "" ? "" : String(Math.max(0, 100 - Number(e.target.value))) })} /> : l.internalPercent || dash}
                </td>
                <td className={cn(td, "text-right tabular-nums")}>
                  {editable ? <input aria-label={`Supplier contribution for ${l.item.name}`} type="number" min={0} max={100} step="any" className={cn(CONTROL, cell)} value={l.supplierPercent} onChange={(e) => onUpdate!(l.item.id, { supplierPercent: e.target.value, internalPercent: e.target.value === "" ? "" : String(Math.max(0, 100 - Number(e.target.value))) })} /> : l.supplierPercent || dash}
                </td>
                <td className={cn(td, "text-right tabular-nums")}>
                  {editable ? <input aria-label={`Max quantity for ${l.item.name}`} type="number" min={0} step="any" placeholder="No limit" className={cn(CONTROL, cell)} value={l.maxQty} onChange={(e) => onUpdate!(l.item.id, { maxQty: e.target.value })} /> : l.maxQty || "No limit"}
                </td>
                {editable && (
                  <td className="text-center">
                    <Button variant="ghost" size="icon" aria-label={`Remove ${l.item.name}`} title="Remove" className="hover:text-danger" onClick={() => onRemove!(l.item.id)}>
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

/** Offer (free goods) items. Editable when `lines` are given, read-only for `items` (details). */
function OfferItemTable({ lines, items, itemOptions, onUpdate, onRemove }: { lines?: Line[]; items?: OfferItem[]; itemOptions: { id: string; label: string }[]; onUpdate?: (id: string, p: Partial<Line>) => void; onRemove?: (id: string) => void }) {
  const editable = !!lines;
  return (
    <div className="max-h-[60vh] overflow-auto rounded border border-line">
      <table className="w-full">
        <thead className="sticky top-0 z-10 bg-blue-50">
          <tr>
            <th className={cn(th, "w-12 text-center")}>SL</th>
            <th className={th}>Item Code</th>
            <th className={th}>Item Name</th>
            <th className={cn(th, "text-right")}>Buy Qty</th>
            <th className={th}>Free Item</th>
            <th className={cn(th, "text-right")}>Free Qty</th>
            <th className={cn(th, "text-right")}>Max Free Qty</th>
            {editable && <th className={cn(th, "w-14 text-center")}>Action</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {editable ? (
            lines!.length === 0 ? (
              <NoItems cols={8} editable />
            ) : (
              lines!.map((l, i) => (
                <tr key={l.item.id} className="hover:bg-hover">
                  <td className={cn(td, "text-center tabular-nums text-ink-muted")}>{i + 1}</td>
                  <td className={cn(td, "font-mono text-xs whitespace-nowrap")}>{l.item.code}</td>
                  <td className={td}>{l.item.name}</td>
                  <td className={cn(td, "text-right")}>
                    <input aria-label={`Buy quantity for ${l.item.name}`} type="number" min={0} step="any" required className={cn(CONTROL, cell)} value={l.buyQty} onChange={(e) => onUpdate!(l.item.id, { buyQty: e.target.value })} />
                  </td>
                  <td className={cn(td, "min-w-56")}>
                    <select aria-label={`Free item for ${l.item.name}`} className={cn(CONTROL, "h-8 w-full")} value={l.freeItemId} onChange={(e) => onUpdate!(l.item.id, { freeItemId: e.target.value })}>
                      <option value={l.item.id}>Same item</option>
                      {itemOptions
                        .filter((x) => x.id !== l.item.id)
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.label}
                          </option>
                        ))}
                    </select>
                  </td>
                  <td className={cn(td, "text-right")}>
                    <input aria-label={`Free quantity for ${l.item.name}`} type="number" min={0} step="any" required className={cn(CONTROL, cell)} value={l.freeQty} onChange={(e) => onUpdate!(l.item.id, { freeQty: e.target.value })} />
                  </td>
                  <td className={cn(td, "text-right")}>
                    <input aria-label={`Max free quantity for ${l.item.name}`} type="number" min={0} step="any" placeholder="No limit" className={cn(CONTROL, cell)} value={l.maxQty} onChange={(e) => onUpdate!(l.item.id, { maxQty: e.target.value })} />
                  </td>
                  <td className="text-center">
                    <Button variant="ghost" size="icon" aria-label={`Remove ${l.item.name}`} title="Remove" className="hover:text-danger" onClick={() => onRemove!(l.item.id)}>
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              ))
            )
          ) : (items ?? []).length === 0 ? (
            <NoItems cols={7} editable={false} />
          ) : (
            items!.map((it, i) => (
              <tr key={it.id} className="hover:bg-hover">
                <td className={cn(td, "text-center tabular-nums text-ink-muted")}>{i + 1}</td>
                <td className={cn(td, "font-mono text-xs whitespace-nowrap")}>{it.code}</td>
                <td className={td}>{it.name}</td>
                <td className={cn(td, "text-right tabular-nums")}>{fmtNum(it.buyQty)}</td>
                <td className={td}>{it.freeItem ?? "Same item"}</td>
                <td className={cn(td, "text-right tabular-nums")}>{fmtNum(it.freeQty)}</td>
                <td className={cn(td, "text-right tabular-nums")}>{it.maxQty ? fmtNum(it.maxQty) : "No limit"}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
