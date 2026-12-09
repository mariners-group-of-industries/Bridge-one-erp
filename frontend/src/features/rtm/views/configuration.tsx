"use client";

import { ArrowLeft, Boxes, Building2, CalendarDays, Check, ClipboardList, Eye, ListChecks, ListOrdered, PackageCheck, PackageX, Pencil, Plus, RotateCcw, Search, Settings2, Target, Trash2, UserCheck, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ComboPick } from "@/features/sales/components/ComboPick";
import { useGrowingList } from "@/components/ui/infinite-scroll";
import { cn } from "@/lib/cn";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { BusinessUnitField } from "@/components/ui/business-unit-field";
import { Button, buttonClasses } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { CONTROL, Checkbox, CheckboxField, SelectField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { configuration } from "../navigation";
import { rtmPaths } from "../paths";
import { rtmApi } from "../services/rtm.api";
import { RtmPage } from "../components/kit";
import { StatusSwitch } from "../components/status-switch";
import { AttendanceConfigView } from "./attendance-config";
import { ItemSerialView } from "./item-serial";
import { BranchConfigView } from "./branch-config";
import { RtmSettingsView } from "./setup";
import { LayerFields, deepestNode } from "../components/sales-filters";
import type { TerritoryFilters } from "../services/rtm.api";
import { MONTH_NAMES } from "@/features/sales/targets/schemas/target.schema";
import { ItemPicker, ItemTable, SectionCard, type ChannelItem, type ItemOptions } from "./distribution-channel";

/**
 * RTM › Configuration (Managerium): a page of setups, each opened from its tile.
 *   Order Configuration — "No Order Sales": the reasons an SR gives when an outlet orders nothing.
 *   Stock Check         — the items the SR counts at an outlet.
 *   Damage Rate         — per item, what a damaged unit returned by an outlet is worth.
 *   Return Reason       — the reasons offered on Sales Return.
 *   Target Setup        — whom RTM Sales Targets are assigned to: Distributor, Employee or Route Wise.
 *   Calendar Setup      — a branch's Working Days and Off Days, month by month.
 *   SR Attendance       — working hours and check-in rules of the sales force (attendance-config.tsx).
 *   Item Serial         — the order items are listed in across RTM (item-serial.tsx).
 *   Branch Config       — layer roles and the branch's RTM switches (branch-config.tsx).
 *   RTM Settings        — numbering, direct delivery, credit limit, holiday, work start time.
 */

export type ConfigurationSection = "order" | "stock-check" | "damage-rate" | "return-reason" | "target-setup" | "calendar-setup" | "attendance" | "item-serial" | "branch" | "settings";

const sectionHref = (section: ConfigurationSection) => `${rtmPaths.configuration}?section=${section}`;

const TILES: { key: string; href: string; title: string; text: string; icon: LucideIcon }[] = [
  { key: "order", href: sectionHref("order"), title: "Order Configuration", text: "No Order reasons the SR picks, and whether each needs a written reason or a photo.", icon: ClipboardList },
  { key: "stock-check", href: sectionHref("stock-check"), title: "Stock Check Configuration", text: "Items the SR counts on the shelf when visiting an outlet.", icon: PackageCheck },
  { key: "damage-rate", href: sectionHref("damage-rate"), title: "Damage Rate", text: "What a damaged unit of each item is worth when an outlet returns it: a percentage or a fixed amount.", icon: PackageX },
  { key: "return-reason", href: sectionHref("return-reason"), title: "Return Reason Setup", text: "The reasons picked on Sales Return when an outlet sends goods back.", icon: RotateCcw },
  { key: "target-setup", href: sectionHref("target-setup"), title: "Target Setup", text: "Whom RTM Sales Targets are assigned to: Distributor Wise, Employee Wise or Route Wise.", icon: Target },
  { key: "calendar-setup", href: sectionHref("calendar-setup"), title: "Calendar Setup", text: "A branch's Working Days and Off Days for each month.", icon: CalendarDays },
  // Its own page (Distributor Stock Adjustment › Opening Stock Bulk Upload), opened from here as on Managerium.
  { key: "attendance", href: sectionHref("attendance"), title: "SR Attendance Config", text: "Working hours, late / half day / absent rules, check-in place, selfie and manual attendance of the sales force.", icon: UserCheck },
  { key: "opening-stock", href: rtmPaths.openingStock, title: "Opening Stock", text: "Each distributor's opening stock: add items or upload the Excel sheet; posted to stock once approved.", icon: Boxes },
  { key: "item-serial", href: sectionHref("item-serial"), title: "Item Serial Maintain", text: "The order items are listed in across RTM: order taking, delivery, stock and item pickers.", icon: ListOrdered },
  { key: "branch", href: sectionHref("branch"), title: "Branch Config", text: "What each sales layer is for (Territory Config) and the branch's RTM switches: outlet approval, stock check, field day, SR level, damage approval.", icon: Building2 },
  { key: "settings", href: sectionHref("settings"), title: "RTM Settings", text: "Outlet numbering, direct delivery, credit limit, weekly holiday and work start time.", icon: Settings2 },
];

export function RtmConfigurationView({ section }: { section?: ConfigurationSection }) {
  if (section === "order") return <OrderConfigurationView />;
  if (section === "stock-check") return <StockCheckView />;
  if (section === "damage-rate") return <DamageRateView />;
  if (section === "return-reason") return <ReturnReasonView />;
  if (section === "target-setup") return <TargetSetupView />;
  if (section === "calendar-setup") return <CalendarSetupView />;
  if (section === "attendance") return <AttendanceConfigView />;
  if (section === "item-serial") return <ItemSerialView />;
  if (section === "branch") return <BranchConfigView />;
  if (section === "settings") return <RtmSettingsView />;
  return (
    <RtmPage page={configuration}>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {TILES.map(({ key, href, title, text, icon: Icon }) => (
          <li key={key}>
            <Link
              href={href}
              className="group flex h-full flex-col gap-3 rounded border border-line bg-surface p-4 shadow-2xs transition-colors hover:border-blue-300 hover:bg-blue-50/40 focus-visible:ring-2 focus-visible:ring-blue-500/20 focus-visible:outline-none active:bg-blue-50"
            >
              <span className="flex size-8 items-center justify-center rounded bg-blue-600/10 text-blue-700" aria-hidden>
                <Icon className="size-4" />
              </span>
              <span className="flex flex-col gap-1">
                <span className="text-sm font-semibold text-ink group-hover:text-blue-700">{title}</span>
                <span className="text-xs leading-relaxed text-ink-muted">{text}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </RtmPage>
  );
}

// ── Order Configuration: No Order Sales ──────────────────────────────────────

interface Reason {
  id: string;
  label: string;
  remarks: string;
  isImageRequired: boolean;
  isReasonRequired: boolean;
  isActive: boolean;
  used: number;
  actionBy: string;
  updatedAt: string;
}

interface ReasonList {
  businessUnitId: string;
  businessUnits: { id: string; name: string }[];
  reasons: Reason[];
}

const yesNo = (v: boolean) => (v ? "Yes" : "No");

function OrderConfigurationView() {
  const can = useFeaturePermissions(rtmPaths.configuration);
  const toast = useToast();
  const [unit, setUnit] = useState<string | undefined>();
  const list = useResource(`rtm-no-order-reasons:${unit ?? ""}`, () => rtmApi.get<ReasonList>("configuration/no-order-reasons", { businessUnitId: unit }));
  const [editing, setEditing] = useState<Reason | "new" | null>(null);
  const [viewing, setViewing] = useState<Reason | null>(null);
  const [deleting, setDeleting] = useState<Reason | null>(null);
  const [busy, setBusy] = useState(false);
  const data = list.data;

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await rtmApi.del(`configuration/no-order-reasons/${deleting.id}`);
      toast.success(`"${deleting.label}" deleted.`);
      setDeleting(null);
      list.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const columns: Column<Reason>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => i + 1, className: "w-14 text-center tabular-nums" },
    {
      id: "label",
      header: "Label",
      cell: (r) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium text-ink">{r.label}</span>
          {!r.isActive && <Badge variant="neutral">Inactive</Badge>}
        </span>
      ),
      sortValue: (r) => r.label,
    },
    { id: "image", header: "Is Image Required", cell: (r) => yesNo(r.isImageRequired), sortValue: (r) => yesNo(r.isImageRequired) },
    { id: "reason", header: "Is Reason Required", cell: (r) => yesNo(r.isReasonRequired), sortValue: (r) => yesNo(r.isReasonRequired) },
    { id: "remarks", header: "Remarks", cell: (r) => r.remarks, sortValue: (r) => r.remarks, hideBelow: "md" },
    {
      id: "actions",
      header: "Action",
      className: "w-32 text-center",
      cell: (r) => (
        <div className="flex items-center justify-center gap-0.5">
          <Button variant="ghost" size="icon" aria-label={`View ${r.label}`} title="View" onClick={() => setViewing(r)}>
            <Eye />
          </Button>
          {can.edit && (
            <Button variant="ghost" size="icon" aria-label={`Edit ${r.label}`} title="Edit" onClick={() => setEditing(r)}>
              <Pencil />
            </Button>
          )}
          {can.delete && r.used === 0 && (
            <Button variant="ghost" size="icon" aria-label={`Delete ${r.label}`} title="Delete" onClick={() => setDeleting(r)}>
              <Trash2 />
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <PageContainer full>
      <PageHead
        title="No Order Sales"
        subtitle="The reasons an SR picks when an outlet orders nothing (Create Retail Order › No Order)."
        breadcrumbs={[{ label: configuration.label, href: rtmPaths.configuration }]}
        actions={
          <>
            <Link href={rtmPaths.configuration} className={buttonClasses()}>
              <ArrowLeft /> Back
            </Link>
            {can.create && data && (
              <Button variant="primary" onClick={() => setEditing("new")}>
                <Plus /> Create
              </Button>
            )}
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {list.error ? (
          <ErrorState message={list.error.message} onRetry={list.reload} />
        ) : !data ? (
          <LoadingState />
        ) : (
          <>
            <Card className="p-4">
              <BusinessUnitField units={data.businessUnits} value={data.businessUnitId} onChange={setUnit} className="max-w-sm" />
            </Card>
            <Card>
              <DataTable
                rows={data.reasons}
                columns={columns}
                getRowId={(r) => r.id}
                getRowLabel={(r) => r.label}
                modifiedAt={(r) => r.updatedAt}
                search={{ placeholder: "Search reason…", match: (r, q) => `${r.label} ${r.remarks}`.toLowerCase().includes(q) }}
                emptyState={
                  <EmptyState title="No No Order reason yet">
                    Until one is created, the SR writes the reason by hand on No Order.
                  </EmptyState>
                }
              />
            </Card>
          </>
        )}
      </div>
      {viewing && <ReasonDetails reason={viewing} onClose={() => setViewing(null)} />}
      {editing && data && (
        <ReasonForm
          key={editing === "new" ? "new" : editing.id}
          reason={editing === "new" ? null : editing}
          businessUnitId={data.businessUnitId}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload();
          }}
        />
      )}
      <Dialog
        open={Boolean(deleting)}
        title="Delete No Order reason"
        description={deleting ? `"${deleting.label}" will be removed. No No Order uses it yet.` : undefined}
        onClose={() => setDeleting(null)}
        footer={
          <>
            <Button onClick={() => setDeleting(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" onClick={remove} loading={busy}>
              Delete
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-muted">A reason that has been used can be made inactive from Edit instead.</p>
      </Dialog>
    </PageContainer>
  );
}

function ReasonDetails({ reason, onClose }: { reason: Reason; onClose: () => void }) {
  const rows: [string, string][] = [
    ["Label", reason.label],
    ["Is Reason Required", yesNo(reason.isReasonRequired)],
    ["Is Image Required", yesNo(reason.isImageRequired)],
    ["Remarks", reason.remarks],
    ["Status", reason.isActive ? "Active" : "Inactive"],
    ["Used", `${reason.used} No Order${reason.used === 1 ? "" : "s"}`],
    ["Last saved by", reason.actionBy],
  ];
  return (
    <Dialog open size="lg" title="No Order Text Details" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <dl className="grid gap-x-6 gap-y-2.5 rounded border border-line p-4 sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex min-w-0 gap-2 text-[13px]">
            <dt className="shrink-0 text-ink-muted">{label}:</dt>
            <dd className="min-w-0 font-semibold break-words text-ink">{value}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}

function ReasonForm({ reason, businessUnitId, onClose, onSaved }: { reason: Reason | null; businessUnitId: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [values, setValues] = useState({
    label: reason?.label ?? "",
    remarks: reason?.remarks ?? "",
    isImageRequired: reason?.isImageRequired ?? false,
    isReasonRequired: reason?.isReasonRequired ?? false,
    isActive: reason?.isActive ?? true,
  });
  const [errors, setErrors] = useState<{ label?: string; remarks?: string }>({});
  const [saving, setSaving] = useState(false);

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    const next = { label: values.label.trim() ? undefined : "Label is required.", remarks: values.remarks.trim() ? undefined : "Remarks is required." };
    setErrors(next);
    if (next.label || next.remarks) return;
    setSaving(true);
    try {
      if (reason) await rtmApi.put(`configuration/no-order-reasons/${reason.id}`, values);
      else await rtmApi.post("configuration/no-order-reasons", { ...values, businessUnitId });
      toast.success(reason ? `"${values.label.trim()}" saved.` : `"${values.label.trim()}" created.`);
      onSaved();
    } catch (error) {
      toast.error(errorMessage(error));
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      size="lg"
      title="No Order Text Configuration"
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <Button type="button" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={saving}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <TextField label="Label" required maxLength={150} placeholder="Label" value={values.label} error={errors.label} onChange={(e) => setValues({ ...values, label: e.target.value })} />
        <TextField label="Remarks" required maxLength={300} placeholder="Remarks" value={values.remarks} error={errors.remarks} onChange={(e) => setValues({ ...values, remarks: e.target.value })} />
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <CheckboxField label="Is Image Required" checked={values.isImageRequired} onChange={(e) => setValues({ ...values, isImageRequired: e.target.checked })} />
          <CheckboxField label="Is Reason Required" checked={values.isReasonRequired} onChange={(e) => setValues({ ...values, isReasonRequired: e.target.checked })} />
          {reason && <CheckboxField label="Active" checked={values.isActive} onChange={(e) => setValues({ ...values, isActive: e.target.checked })} />}
        </div>
      </div>
    </Dialog>
  );
}

// ── Stock Check Configuration ────────────────────────────────────────────────

interface StockCheckRow extends ChannelItem {
  rowId: string;
  addedBy: string;
  addedAt: string;
}

interface StockCheckList {
  businessUnitId: string;
  businessUnits: { id: string; name: string }[];
  items: StockCheckRow[];
}

const dash = <span className="text-ink-faint">—</span>;

function StockCheckView() {
  const can = useFeaturePermissions(rtmPaths.configuration);
  const toast = useToast();
  const [unit, setUnit] = useState<string | undefined>();
  const list = useResource(`rtm-stock-check:${unit ?? ""}`, () => rtmApi.get<StockCheckList>("configuration/stock-check", { businessUnitId: unit }));
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<StockCheckRow | null>(null);
  const [busy, setBusy] = useState(false);
  const data = list.data;

  if (adding && data)
    return (
      <StockCheckSetup
        businessUnitId={data.businessUnitId}
        existing={data.items}
        onClose={() => setAdding(false)}
        onSaved={() => {
          setAdding(false);
          list.reload();
        }}
      />
    );

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await rtmApi.del(`configuration/stock-check/${removing.rowId}`);
      toast.success(`${removing.name} removed from stock check.`);
      setRemoving(null);
      list.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const columns: Column<StockCheckRow>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => i + 1, className: "w-14 text-center tabular-nums" },
    { id: "code", header: "Item Code", cell: (r) => <span className="font-mono text-xs font-semibold">{r.code}</span>, sortValue: (r) => r.code },
    { id: "name", header: "Item Name", cell: (r) => <span className="font-medium text-ink">{r.name}</span>, sortValue: (r) => r.name },
    { id: "uom", header: "UOM", cell: (r) => r.uom, hideBelow: "md" },
    { id: "category", header: "Category", cell: (r) => r.category ?? dash, sortValue: (r) => r.category ?? "", hideBelow: "md" },
    { id: "sub", header: "Sub Category", cell: (r) => r.subCategory ?? dash, sortValue: (r) => r.subCategory ?? "", hideBelow: "lg" },
    { id: "minor", header: "Minor Category", cell: (r) => r.minorCategory ?? dash, sortValue: (r) => r.minorCategory ?? "", hideBelow: "lg" },
    { id: "by", header: "Added By", cell: (r) => r.addedBy, sortValue: (r) => r.addedBy, hideBelow: "lg" },
    ...(can.delete
      ? [
          {
            id: "actions",
            header: "Action",
            className: "w-20 text-center",
            cell: (r: StockCheckRow) => (
              <Button variant="ghost" size="icon" aria-label={`Remove ${r.name}`} title="Remove" onClick={() => setRemoving(r)}>
                <Trash2 />
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <PageContainer full>
      <PageHead
        title="Stock Check Setup"
        subtitle="The items the SR counts on the shelf when visiting an outlet."
        breadcrumbs={[{ label: configuration.label, href: rtmPaths.configuration }]}
        actions={
          <>
            <Link href={rtmPaths.configuration} className={buttonClasses()}>
              <ArrowLeft /> Back
            </Link>
            {can.create && data && (
              <Button variant="primary" onClick={() => setAdding(true)}>
                <Plus /> Stock Check
              </Button>
            )}
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {list.error ? (
          <ErrorState message={list.error.message} onRetry={list.reload} />
        ) : !data ? (
          <LoadingState />
        ) : (
          <>
            <Card className="p-4">
              <BusinessUnitField units={data.businessUnits} value={data.businessUnitId} onChange={setUnit} className="max-w-sm" />
            </Card>
            <Card>
              <DataTable
                rows={data.items}
                columns={columns}
                getRowId={(r) => r.rowId}
                getRowLabel={(r) => r.name}
                modifiedAt={(r) => r.addedAt}
                search={{ placeholder: "Search item…", match: (r, q) => `${r.code} ${r.name} ${r.category ?? ""} ${r.subCategory ?? ""} ${r.minorCategory ?? ""}`.toLowerCase().includes(q) }}
                emptyState={<EmptyState title="No stock check item yet">Use “Stock Check” to pick the items the SR counts at an outlet.</EmptyState>}
              />
            </Card>
          </>
        )}
      </div>
      <Dialog
        open={Boolean(removing)}
        title="Remove from stock check"
        description={removing ? `${removing.code} · ${removing.name} will no longer be counted at outlets.` : undefined}
        onClose={() => setRemoving(null)}
        footer={
          <>
            <Button onClick={() => setRemoving(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" onClick={remove} loading={busy}>
              Remove
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-muted">It can be added again with “Stock Check”.</p>
      </Dialog>
    </PageContainer>
  );
}

/** Stock Check: pick items by Category › Sub › Minor › Item (or All), then Save adds them. */
function StockCheckSetup({ businessUnitId, existing, onClose, onSaved }: { businessUnitId: string; existing: StockCheckRow[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const opts = useResource(`rtm-stock-check-options:${businessUnitId}`, () => rtmApi.get<ItemOptions>("configuration/stock-check/options", { businessUnitId }));
  const [picked, setPicked] = useState<ChannelItem[]>([]);
  const [saving, setSaving] = useState(false);
  /** Items already on the list, and those picked now, are not offered again. */
  const excluded = useMemo(() => new Set([...existing.map((e) => e.id), ...picked.map((p) => p.id)]), [existing, picked]);

  const save = async () => {
    if (picked.length === 0) return toast.error("Add at least one item.");
    setSaving(true);
    try {
      const { added } = await rtmApi.post<{ added: number }>("configuration/stock-check", { businessUnitId, itemIds: picked.map((p) => p.id) });
      toast.success(`${added} item${added === 1 ? "" : "s"} added to stock check.`);
      onSaved();
    } catch (error) {
      toast.error(errorMessage(error));
      setSaving(false);
    }
  };

  return (
    <PageContainer full>
      <PageHead
        title={
          <span className="flex items-center gap-2">
            <Button variant="ghost" size="icon" aria-label="Back to Stock Check Setup" title="Back" onClick={onClose} disabled={saving}>
              <ArrowLeft />
            </Button>
            Stock Check
          </span>
        }
        subtitle={`${existing.length} item${existing.length === 1 ? "" : "s"} already on the stock check list.`}
        actions={
          <Button variant="primary" onClick={save} loading={saving} disabled={!opts.data}>
            {!saving && <Check />} Save
          </Button>
        }
      />
      <div className="flex flex-col gap-4">
        {opts.error ? (
          <ErrorState message={opts.error.message} onRetry={opts.reload} />
        ) : !opts.data ? (
          <LoadingState />
        ) : (
          <SectionCard icon={<ListChecks />} title="Items" aside={<Badge variant={picked.length ? "primary" : "neutral"}>{picked.length} new</Badge>}>
            <div className="flex flex-col gap-3">
              <ItemPicker options={opts.data} excludeIds={excluded} required={picked.length === 0} onAdd={(next) => setPicked([...picked, ...next])} />
              <ItemTable items={picked} onRemove={(id) => setPicked(picked.filter((p) => p.id !== id))} />
            </div>
          </SectionCard>
        )}
      </div>
    </PageContainer>
  );
}

// ── Damage Rate ──────────────────────────────────────────────────────────────

type DamageRateType = "PERCENTAGE" | "FIXED";

interface DamageRateRow extends ChannelItem {
  rateType: DamageRateType | null;
  rate: string | null;
  isActive: boolean;
  actionBy: string | null;
  updatedAt: string | null;
}

interface DamageRateList extends ItemOptions {
  businessUnitId: string;
  businessUnits: { id: string; name: string }[];
  items: DamageRateRow[];
}

/** A row as the user is editing it. */
interface RateDraft {
  rateType: DamageRateType | "";
  rate: string;
  isActive: boolean;
}

const RATE_TYPES: { value: DamageRateType | ""; label: string }[] = [
  { value: "", label: "Select" },
  { value: "PERCENTAGE", label: "Percentage (%)" },
  { value: "FIXED", label: "Fixed Amount" },
];

const savedDraft = (r: DamageRateRow): RateDraft => ({ rateType: r.rateType ?? "", rate: r.rate === null ? "" : String(Number(r.rate)), isActive: r.isActive });

/** A draft's problem, if any: a type without an amount (or the other way round), a negative amount, or a percentage above 100. */
function draftError(d: RateDraft): string | null {
  const text = d.rate.trim();
  if (!d.rateType && !text) return null;
  if (!d.rateType) return "Pick a rate type.";
  const n = Number(text);
  if (!text || !Number.isFinite(n) || n < 0) return "Enter a damage rate of 0 or more.";
  if (d.rateType === "PERCENTAGE" && n > 100) return "A percentage cannot be above 100.";
  return null;
}

function DamageRateView() {
  const [unit, setUnit] = useState<string | undefined>();
  const list = useResource(`rtm-damage-rate:${unit ?? ""}`, () => rtmApi.get<DamageRateList>("configuration/damage-rate", { businessUnitId: unit }));
  const data = list.data;
  return list.error ? (
    <DamageRateFrame>
      <ErrorState message={list.error.message} onRetry={list.reload} />
    </DamageRateFrame>
  ) : !data ? (
    <DamageRateFrame>
      <LoadingState />
    </DamageRateFrame>
  ) : (
    // Another unit starts from its saved rates with nothing selected.
    <DamageRateEditor key={data.businessUnitId} data={data} onUnit={setUnit} onSaved={list.reload} />
  );
}

function DamageRateFrame({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return (
    <PageContainer full>
      <PageHead
        title={
          <span className="flex items-center gap-2">
            <Link href={rtmPaths.configuration} aria-label="Back to Configuration" title="Back" className={buttonClasses("ghost", "icon")}>
              <ArrowLeft />
            </Link>
            Damage Rate
          </span>
        }
        subtitle="What a damaged unit of each item is worth when an outlet returns it."
        breadcrumbs={[{ label: configuration.label, href: rtmPaths.configuration }]}
        actions={actions}
      />
      <div className="flex flex-col gap-4">{children}</div>
    </PageContainer>
  );
}

const EMPTY_FILTER = { category: "", subCategory: "", minorCategory: "", itemId: "" };

function DamageRateEditor({ data, onUnit, onSaved }: { data: DamageRateList; onUnit: (id: string) => void; onSaved: () => void }) {
  const can = useFeaturePermissions(rtmPaths.configuration);
  const toast = useToast();
  const [filter, setFilter] = useState(EMPTY_FILTER);
  /** The filter the table shows, set by View. */
  const [applied, setApplied] = useState(EMPTY_FILTER);
  const [drafts, setDrafts] = useState<Record<string, RateDraft>>({});
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);

  const level = (n: number, parentId: string) => data.categories.filter((c) => c.level === n && (!parentId || c.parentId === parentId));
  const underFilter = (f: typeof EMPTY_FILTER) => {
    const chosen = f.minorCategory || f.subCategory || f.category;
    return data.items.filter((it) => (!chosen || it.categoryIds.includes(chosen)) && (!f.itemId || it.id === f.itemId));
  };
  const pickable = useMemo(() => underFilter({ ...filter, itemId: "" }), [data.items, filter.category, filter.subCategory, filter.minorCategory]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => underFilter(applied), [data.items, applied]); // eslint-disable-line react-hooks/exhaustive-deps
  const growing = useGrowingList(rows, applied, 100);

  const draftOf = (r: DamageRateRow) => drafts[r.id] ?? savedDraft(r);
  const edit = (r: DamageRateRow, patch: Partial<RateDraft>) => {
    setDrafts((d) => ({ ...d, [r.id]: { ...draftOf(r), ...patch } }));
    setSelected((s) => (s.has(r.id) ? s : new Set(s).add(r.id)));
  };
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const allShownSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const someShownSelected = rows.some((r) => selected.has(r.id));
  const toggleAll = (on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      for (const r of rows) {
        if (on) next.add(r.id);
        else next.delete(r.id);
      }
      return next;
    });

  const save = async () => {
    const picked = data.items.filter((r) => selected.has(r.id));
    if (picked.length === 0) return toast.error("Select the items to save (tick the row, or edit its rate).");
    const bad = picked.filter((r) => draftError(draftOf(r)));
    if (bad.length) {
      setShowErrors(true);
      return toast.error(`${bad.length} selected row${bad.length === 1 ? " needs" : "s need"} fixing: ${bad[0].name}: ${draftError(draftOf(bad[0]))}`);
    }
    setSaving(true);
    try {
      const { saved, cleared } = await rtmApi.put<{ saved: number; cleared: number }>("configuration/damage-rate", {
        businessUnitId: data.businessUnitId,
        rows: picked.map((r) => {
          const d = draftOf(r);
          return { itemId: r.id, rateType: d.rateType || null, rate: d.rate.trim() || null, isActive: d.isActive };
        }),
      });
      toast.success([saved && `${saved} damage rate${saved === 1 ? "" : "s"} saved`, cleared && `${cleared} cleared`].filter(Boolean).join(", ") + ".");
      // The edits now match what was stored, so they can stay on screen while the list reloads.
      setSelected(new Set());
      setShowErrors(false);
      onSaved();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const th = "px-3 py-2 text-left text-xs font-semibold whitespace-nowrap text-ink-muted";
  const td = "px-3 py-1.5 text-[13px] text-ink align-middle";

  return (
    <DamageRateFrame
      actions={
        can.edit && (
          <Button variant="primary" onClick={save} loading={saving}>
            {!saving && <Check />} Save{selected.size ? ` (${selected.size})` : ""}
          </Button>
        )
      }
    >
      <Card className="p-4">
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-[repeat(5,minmax(0,1fr))_auto]">
          <BusinessUnitField units={data.businessUnits} value={data.businessUnitId} onChange={onUnit} />
          <SelectField
            label="Item Category"
            value={filter.category}
            onChange={(e) => setFilter({ ...EMPTY_FILTER, category: e.target.value })}
            options={[{ value: "", label: "All categories" }, ...level(1, "").map((c) => ({ value: c.id, label: c.name }))]}
          />
          <SelectField
            label="Item Sub Category"
            value={filter.subCategory}
            disabled={!filter.category}
            onChange={(e) => setFilter((f) => ({ ...f, subCategory: e.target.value, minorCategory: "", itemId: "" }))}
            options={[{ value: "", label: filter.category ? "All sub categories" : "Select a category first" }, ...(filter.category ? level(2, filter.category) : []).map((c) => ({ value: c.id, label: c.name }))]}
          />
          <SelectField
            label="Item Minor Category"
            value={filter.minorCategory}
            disabled={!filter.subCategory}
            onChange={(e) => setFilter((f) => ({ ...f, minorCategory: e.target.value, itemId: "" }))}
            options={[{ value: "", label: filter.subCategory ? "All minor categories" : "Select a sub category first" }, ...(filter.subCategory ? level(3, filter.subCategory) : []).map((c) => ({ value: c.id, label: c.name }))]}
          />
          <ComboPick
            label="Item"
            options={pickable.map((it) => ({ id: it.id, label: `${it.code} · ${it.name}` }))}
            selectedId={filter.itemId}
            onPick={(id) => setFilter((f) => ({ ...f, itemId: id ?? "" }))}
            placeholder="Select / search item"
          />
          <Button variant="primary" onClick={() => setApplied(filter)}>
            <Search /> View
          </Button>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <h2 className="text-sm font-semibold text-ink">Items</h2>
          <Badge variant="neutral">{rows.length}</Badge>
          <span className="ml-auto text-xs text-ink-muted">Editing a row ticks it; Save stores the ticked rows. Clear both rate type and rate to remove an item&apos;s rate.</span>
        </header>
        {rows.length === 0 ? (
          <EmptyState title="No item found">No active item matches this selection in the business unit.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] border-collapse">
              <thead className="sticky top-0 z-10 bg-canvas">
                <tr className="border-b border-line">
                  <th className="w-12 px-2 py-1">
                    <label className="flex size-8 cursor-pointer items-center justify-center" title="Select all rows shown">
                      <input
                        type="checkbox"
                        aria-label="Select all rows shown"
                        checked={allShownSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = !allShownSelected && someShownSelected;
                        }}
                        onChange={(e) => toggleAll(e.target.checked)}
                        className="size-4 cursor-pointer rounded accent-(--accent-strong)"
                      />
                    </label>
                  </th>
                  <th className={cn(th, "w-14 text-center")}>SL</th>
                  <th className={th}>Category</th>
                  <th className={th}>Sub Category</th>
                  <th className={th}>Item</th>
                  <th className={cn(th, "w-48")}>Rate Type</th>
                  <th className={cn(th, "w-44 text-right")}>Damage Rate</th>
                  <th className={cn(th, "w-24 text-center")}>Action</th>
                </tr>
              </thead>
              <tbody>
                {growing.shown.map((r, i) => {
                  const d = draftOf(r);
                  const error = showErrors && selected.has(r.id) ? draftError(d) : null;
                  const isSelected = selected.has(r.id);
                  return (
                    <tr key={r.id} className={cn("border-b border-line last:border-b-0", isSelected ? "bg-blue-50/50" : "hover:bg-canvas")}>
                      <td className="px-2 py-1">
                        <label className="flex size-8 cursor-pointer items-center justify-center">
                          <Checkbox tone="accent" aria-label={`Select ${r.name}`} checked={isSelected} onChange={(e) => toggle(r.id, e.target.checked)} />
                        </label>
                      </td>
                      <td className={cn(td, "text-center tabular-nums text-ink-muted")}>{i + 1}</td>
                      <td className={td}>{r.category ?? dash}</td>
                      <td className={td}>{r.subCategory ?? dash}</td>
                      <td className={td}>
                        <span className="block font-medium">{r.name}</span>
                        <span className="font-mono text-[11px] font-semibold text-ink-muted">{r.code}</span>
                      </td>
                      <td className={td}>
                        <select
                          aria-label={`Rate type of ${r.name}`}
                          value={d.rateType}
                          disabled={!can.edit}
                          onChange={(e) => edit(r, { rateType: e.target.value as RateDraft["rateType"] })}
                          className={cn(CONTROL, "h-8", error && !d.rateType && "border-danger")}
                        >
                          {RATE_TYPES.map((t) => (
                            <option key={t.value} value={t.value}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className={td}>
                        <div className="relative">
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            max={d.rateType === "PERCENTAGE" ? 100 : undefined}
                            step="any"
                            placeholder="Amount"
                            aria-label={`Damage rate of ${r.name}`}
                            aria-invalid={error ? true : undefined}
                            title={error ?? undefined}
                            value={d.rate}
                            disabled={!can.edit}
                            onChange={(e) => edit(r, { rate: e.target.value })}
                            className={cn(CONTROL, "h-8 text-right tabular-nums", d.rateType === "PERCENTAGE" && "pr-7", error && "border-danger focus:border-danger focus:ring-danger")}
                          />
                          {d.rateType === "PERCENTAGE" && <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-ink-muted">%</span>}
                        </div>
                      </td>
                      <td className={cn(td, "text-center")}>
                        <StatusSwitch on={d.isActive} label={`Damage rate of ${r.name}`} disabled={!can.edit} onToggle={() => edit(r, { isActive: !d.isActive })} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {growing.hasMore && (
              <div className="flex justify-center border-t border-line p-3">
                <Button onClick={growing.loadMore}>
                  Show more ({growing.total - growing.shown.length} left)
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>
    </DamageRateFrame>
  );
}

/** On/off switch for a table row: a 32px-tall hit target around a 20px track. */

// ── Return Reason Setup ──────────────────────────────────────────────────────

interface ReturnReason {
  id: string;
  name: string;
  isActive: boolean;
  used: number;
  actionBy: string;
  updatedAt: string;
}

interface ReturnReasonList {
  businessUnitId: string;
  businessUnits: { id: string; name: string }[];
  reasons: ReturnReason[];
}

function ReturnReasonView() {
  const can = useFeaturePermissions(rtmPaths.configuration);
  const toast = useToast();
  const [unit, setUnit] = useState<string | undefined>();
  const list = useResource(`rtm-return-reasons:${unit ?? ""}`, () => rtmApi.get<ReturnReasonList>("configuration/return-reasons", { businessUnitId: unit }));
  const [editing, setEditing] = useState<ReturnReason | "new" | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const data = list.data;

  const toggle = async (r: ReturnReason) => {
    setToggling(r.id);
    try {
      await rtmApi.put(`configuration/return-reasons/${r.id}`, { isActive: !r.isActive });
      toast.success(`"${r.name}" ${r.isActive ? "deactivated" : "activated"}.`);
      list.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setToggling(null);
    }
  };

  const columns: Column<ReturnReason>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => i + 1, className: "w-16 text-center tabular-nums" },
    { id: "name", header: "Return Reason", cell: (r) => <span className="font-medium text-ink">{r.name}</span>, sortValue: (r) => r.name },
    {
      id: "used",
      header: "Used",
      cell: (r) => (r.used ? `${r.used} return${r.used === 1 ? "" : "s"}` : dash),
      sortValue: (r) => r.used,
      className: "w-32 text-right tabular-nums",
      hideBelow: "md",
    },
    {
      id: "status",
      header: "Status",
      className: "w-32 text-center",
      cell: (r) => <StatusSwitch on={r.isActive} label={r.name} disabled={!can.edit} busy={toggling === r.id} onToggle={() => toggle(r)} />,
      sortValue: (r) => (r.isActive ? 0 : 1),
    },
    ...(can.edit
      ? [
          {
            id: "actions",
            header: "Action",
            className: "w-24 text-center",
            cell: (r: ReturnReason) => (
              <Button variant="ghost" size="icon" aria-label={`Edit ${r.name}`} title="Edit" onClick={() => setEditing(r)}>
                <Pencil />
              </Button>
            ),
          },
        ]
      : []),
  ];

  return (
    <PageContainer full>
      <PageHead
        title="Return Reason Setup"
        subtitle="The reasons picked on Sales Return when an outlet sends goods back."
        breadcrumbs={[{ label: configuration.label, href: rtmPaths.configuration }]}
        actions={
          <>
            <Link href={rtmPaths.configuration} className={buttonClasses()}>
              <ArrowLeft /> Back
            </Link>
            {can.create && data && (
              <Button variant="primary" onClick={() => setEditing("new")}>
                <Plus /> Return Reason
              </Button>
            )}
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {list.error ? (
          <ErrorState message={list.error.message} onRetry={list.reload} />
        ) : !data ? (
          <LoadingState />
        ) : (
          <>
            <Card className="p-4">
              <BusinessUnitField units={data.businessUnits} value={data.businessUnitId} onChange={setUnit} className="max-w-sm" />
            </Card>
            <Card>
              <DataTable
                rows={data.reasons}
                columns={columns}
                getRowId={(r) => r.id}
                getRowLabel={(r) => r.name}
                modifiedAt={(r) => r.updatedAt}
                search={{ placeholder: "Search return reason…", match: (r, q) => r.name.toLowerCase().includes(q) }}
                emptyState={
                  <EmptyState title="No return reason yet">
                    Until one is created, the reason is typed by hand on Sales Return.
                  </EmptyState>
                }
              />
            </Card>
          </>
        )}
      </div>
      {editing && data && (
        <ReturnReasonForm
          key={editing === "new" ? "new" : editing.id}
          reason={editing === "new" ? null : editing}
          businessUnitId={data.businessUnitId}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload();
          }}
        />
      )}
    </PageContainer>
  );
}

function ReturnReasonForm({ reason, businessUnitId, onClose, onSaved }: { reason: ReturnReason | null; businessUnitId: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(reason?.name ?? "");
  const [isActive, setIsActive] = useState(reason?.isActive ?? true);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setError("Return Reason is required.");
    setError(undefined);
    setSaving(true);
    try {
      if (reason) await rtmApi.put(`configuration/return-reasons/${reason.id}`, { name: trimmed, isActive });
      else await rtmApi.post("configuration/return-reasons", { businessUnitId, name: trimmed, isActive });
      toast.success(reason ? `"${trimmed}" saved.` : `"${trimmed}" created.`);
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      title={reason ? "Edit Return Reason" : "Create Return Reason"}
      description={reason?.used ? `Used on ${reason.used} return${reason.used === 1 ? "" : "s"}; renaming keeps those returns as they were.` : undefined}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <Button type="button" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={saving}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <TextField label="Return Reason" required autoFocus maxLength={150} placeholder="e.g. Expired" value={name} error={error} onChange={(e) => setName(e.target.value)} />
        <CheckboxField label="Active" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
      </div>
    </Dialog>
  );
}

// ── Target Setup ─────────────────────────────────────────────────────────────

type TargetBasedOn = "DISTRIBUTOR" | "EMPLOYEE" | "ROUTE";
type TargetKind = "QUANTITY" | "VALUE";

const TARGET_BASED_ON: { value: TargetBasedOn; label: string }[] = [
  { value: "DISTRIBUTOR", label: "Distributor Wise" },
  { value: "EMPLOYEE", label: "Employee Wise" },
  { value: "ROUTE", label: "Route Wise" },
];
/** One assignee of the basis, as a field or column label. */
const ASSIGNEE: Record<TargetBasedOn, string> = { DISTRIBUTOR: "Distributor", EMPLOYEE: "Employee", ROUTE: "Route" };
const TARGET_KINDS: { value: TargetKind; label: string }[] = [
  { value: "QUANTITY", label: "Quantity" },
  { value: "VALUE", label: "Value" },
];
const kindLabel = (k: TargetKind) => (k === "QUANTITY" ? "Quantity" : "Value");
const monthLabel = (month: string) => `${MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month.slice(5, 7)} ${month.slice(0, 4)}`;
const fmtNumber = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

interface TargetLine {
  month: string;
  assigneeId: string;
  assigneeCode: string;
  assigneeName: string;
  targetType: TargetKind;
  items: number;
  total: number;
  createdBy: string;
  updatedAt: string;
}

interface Assignee {
  id: string;
  code: string;
  name: string;
  /** Employee's designation or route's base point. */
  hint: string | null;
}

interface TargetOptions extends ItemOptions {
  businessUnitId: string;
  distributors: Assignee[];
  employees: Assignee[];
}

/** What the form opens with: a new target of a basis, or a saved one to edit. */
interface TargetFormStart {
  basedOn: TargetBasedOn;
  month?: string;
  targetType?: TargetKind;
  assigneeId?: string;
}

function TargetSetupView() {
  const can = useFeaturePermissions(rtmPaths.configuration);
  const toast = useToast();
  const [basedOn, setBasedOn] = useState<TargetBasedOn>("DISTRIBUTOR");
  const list = useResource(`rtm-target-setup:${basedOn}`, () => rtmApi.get<{ businessUnitId: string; targets: TargetLine[] }>("configuration/target-setup", { basedOn }));
  const [form, setForm] = useState<TargetFormStart | null>(null);
  const [removing, setRemoving] = useState<TargetLine | null>(null);
  const [busy, setBusy] = useState(false);
  const data = list.data;
  const noun = ASSIGNEE[basedOn];

  if (form)
    return (
      <TargetForm
        start={form}
        onClose={() => setForm(null)}
        onSaved={(saved) => {
          setForm(null);
          setBasedOn(saved);
          list.reload();
        }}
      />
    );

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      const q = new URLSearchParams({ basedOn, targetType: removing.targetType, month: removing.month, assigneeId: removing.assigneeId });
      await rtmApi.del(`configuration/target-setup?${q}`);
      toast.success(`${removing.assigneeName}'s ${kindLabel(removing.targetType).toLowerCase()} target of ${monthLabel(removing.month)} deleted.`);
      setRemoving(null);
      list.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const columns: Column<TargetLine>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => i + 1, className: "w-14 text-center tabular-nums" },
    { id: "month", header: "Month", cell: (r) => monthLabel(r.month), sortValue: (r) => r.month },
    {
      id: "assignee",
      header: noun,
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-medium text-ink">{r.assigneeName}</span>
          <span className="font-mono text-[11px] font-semibold text-ink-muted">{r.assigneeCode}</span>
        </span>
      ),
      sortValue: (r) => r.assigneeName,
    },
    { id: "type", header: "Target Type", cell: (r) => <Badge variant={r.targetType === "VALUE" ? "primary" : "neutral"}>{kindLabel(r.targetType)}</Badge>, sortValue: (r) => r.targetType },
    { id: "items", header: "Items", cell: (r) => (r.targetType === "QUANTITY" ? r.items : dash), className: "w-20 text-right tabular-nums", hideBelow: "md" },
    { id: "total", header: "Target", cell: (r) => (r.targetType === "VALUE" ? `৳ ${fmtNumber(r.total)}` : fmtNumber(r.total)), sortValue: (r) => r.total, className: "text-right tabular-nums" },
    { id: "by", header: "Saved By", cell: (r) => r.createdBy, hideBelow: "lg" },
    ...(can.edit || can.delete
      ? [
          {
            id: "actions",
            header: "Action",
            className: "w-28 text-center",
            cell: (r: TargetLine) => (
              <div className="flex items-center justify-center gap-0.5">
                {can.edit && (
                  <Button variant="ghost" size="icon" aria-label={`Edit ${r.assigneeName} ${monthLabel(r.month)}`} title="Edit" onClick={() => setForm({ basedOn, month: r.month, targetType: r.targetType, assigneeId: r.assigneeId })}>
                    <Pencil />
                  </Button>
                )}
                {can.delete && (
                  <Button variant="ghost" size="icon" aria-label={`Delete ${r.assigneeName} ${monthLabel(r.month)}`} title="Delete" onClick={() => setRemoving(r)}>
                    <Trash2 />
                  </Button>
                )}
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <PageContainer full>
      <PageHead
        title={
          <span className="flex items-center gap-2">
            <Link href={rtmPaths.configuration} aria-label="Back to Configuration" title="Back" className={buttonClasses("ghost", "icon")}>
              <ArrowLeft />
            </Link>
            Target Setup
          </span>
        }
        subtitle="Monthly targets by distributor, employee or route: item-wise quantity, or a value in taka."
        breadcrumbs={[{ label: configuration.label, href: rtmPaths.configuration }]}
        actions={
          (can.create || can.edit) && (
            <Button variant="primary" onClick={() => setForm({ basedOn })}>
              <Plus /> New Target
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-4">
        <Card className="p-4">
          <TargetBasedOnField value={basedOn} onChange={(v) => v && setBasedOn(v)} className="max-w-sm" />
        </Card>
        {list.error ? (
          <ErrorState message={list.error.message} onRetry={list.reload} />
        ) : !data ? (
          <LoadingState />
        ) : (
          <Card>
            <DataTable
              rows={data.targets}
              columns={columns}
              getRowId={(r) => `${r.month}:${r.assigneeId}:${r.targetType}`}
              getRowLabel={(r) => `${r.assigneeName} ${monthLabel(r.month)}`}
              modifiedAt={(r) => r.updatedAt}
              search={{ placeholder: `Search ${noun.toLowerCase()} or month…`, match: (r, q) => `${r.assigneeName} ${r.assigneeCode} ${monthLabel(r.month)}`.toLowerCase().includes(q) }}
              emptyState={<EmptyState title={`No ${noun.toLowerCase()} target yet`}>Use New Target to set a monthly target.</EmptyState>}
            />
          </Card>
        )}
      </div>
      <Dialog
        open={Boolean(removing)}
        title="Delete target"
        description={removing ? `${removing.assigneeName} · ${monthLabel(removing.month)} · ${kindLabel(removing.targetType)}${removing.targetType === "QUANTITY" ? ` (${removing.items} item${removing.items === 1 ? "" : "s"})` : ""}` : undefined}
        onClose={() => setRemoving(null)}
        footer={
          <>
            <Button onClick={() => setRemoving(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" onClick={remove} loading={busy}>
              Delete
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-ink-muted">The whole target of that month is removed. It can be set again from New Target.</p>
      </Dialog>
    </PageContainer>
  );
}

function TargetBasedOnField({ value, onChange, className, placeholder }: { value: TargetBasedOn | ""; onChange: (v: TargetBasedOn | "") => void; className?: string; placeholder?: string }) {
  return (
    <SelectField
      label="Target Based On Type"
      required
      className={className}
      value={value}
      onChange={(e) => onChange(e.target.value as TargetBasedOn | "")}
      options={[...(placeholder ? [{ value: "", label: placeholder }] : []), ...TARGET_BASED_ON]}
    />
  );
}

/**
 * Create Target (Managerium). Target Based On Type, then:
 *   Distributor / Employee Wise — Year, Month, Target Type and the distributor / employee;
 *     Quantity: filter the items, View, enter each item's quantity for that one;
 *     Value: pick an area (National › … › Market) or one of them, View, enter each one's value.
 *   Route Wise — area, Year, Month; View lists the area's routes, each with a value.
 * Save stores the rows that changed; clearing a saved row removes it.
 */
function TargetForm({ start, onClose, onSaved }: { start: TargetFormStart; onClose: () => void; onSaved: (basedOn: TargetBasedOn) => void }) {
  const toast = useToast();
  const editing = Boolean(start.month);
  const opts = useResource("rtm-target-setup-options", () => rtmApi.get<TargetOptions>("configuration/target-setup/options"));
  const territory = useResource("rtm-territory", () => rtmApi.get<TerritoryFilters>("territory"));
  const thisYear = new Date().getFullYear();
  const [basedOn, setBasedOn] = useState<TargetBasedOn | "">(start.basedOn);
  const [year, setYear] = useState(start.month?.slice(0, 4) ?? "");
  const [month, setMonth] = useState(start.month ? String(Number(start.month.slice(5, 7))) : "");
  const [pickedKind, setKind] = useState<TargetKind | "">(start.targetType ?? "");
  const [assigneeId, setAssigneeId] = useState(start.assigneeId ?? "");
  const [filter, setFilter] = useState({ category: "", subCategory: "", minorCategory: "", itemId: "" });
  const [layers, setLayers] = useState<Record<string, string>>({});
  /** What View loaded: the form's choices then, and the saved targets. */
  const [view, setView] = useState<{ key: string; filter: typeof filter; saved: Record<string, number>; assignees: (Assignee & { value: number | null })[] } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  /** Route Wise has no Target Type: a value per route. */
  const kind: TargetKind | "" = basedOn === "ROUTE" ? "VALUE" : pickedKind;
  const noun = basedOn ? ASSIGNEE[basedOn] : "";
  const monthKey = year && month ? `${year}-${month.padStart(2, "0")}` : "";
  const node = deepestNode(territory.data, layers);
  const viewKey = `${basedOn}:${kind}:${monthKey}:${assigneeId}:${kind === "VALUE" ? node : ""}`;
  const stale = view && view.key !== viewKey;
  const o = opts.data;
  const assigneeList = basedOn === "EMPLOYEE" ? (o?.employees ?? []) : basedOn === "DISTRIBUTOR" ? (o?.distributors ?? []) : [];

  const load = async () => {
    if (!basedOn) return toast.error("Select Target Based On Type.");
    if (!monthKey) return toast.error("Pick the year and month.");
    if (!kind) return toast.error("Pick the target type.");
    if (kind === "QUANTITY" && !assigneeId) return toast.error(`Pick the ${noun.toLowerCase()}.`);
    setLoading(true);
    try {
      const r = await rtmApi.get<{ quantities: { itemId: string; qty: number }[]; assignees: (Assignee & { value: number | null })[] }>("configuration/target-setup/sheet", {
        basedOn,
        targetType: kind,
        month: monthKey,
        assigneeId: assigneeId || undefined,
        nodeId: kind === "VALUE" ? node || undefined : undefined,
      });
      const saved = kind === "QUANTITY" ? Object.fromEntries(r.quantities.map((q) => [q.itemId, q.qty])) : Object.fromEntries(r.assignees.filter((a) => a.value !== null).map((a) => [a.id, a.value!]));
      setView({ key: viewKey, filter, saved, assignees: r.assignees });
      setDrafts({});
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  // An edit opens with its target already shown.
  const autoLoaded = useRef(false);
  useEffect(() => {
    if (!editing || autoLoaded.current || !o) return;
    autoLoaded.current = true;
    void load();
  }, [editing, o]); // eslint-disable-line react-hooks/exhaustive-deps

  const level = (n: number, parentId: string) => (o?.categories ?? []).filter((c) => c.level === n && (!parentId || c.parentId === parentId));
  const shownItems = useMemo(() => {
    if (!o || !view || kind !== "QUANTITY") return [];
    const f = view.filter;
    const chosen = f.minorCategory || f.subCategory || f.category;
    return o.items.filter((it) => (!chosen || it.categoryIds.includes(chosen)) && (!f.itemId || it.id === f.itemId));
  }, [o, view, kind]);
  const rowIds = kind === "QUANTITY" ? shownItems.map((i) => i.id) : (view?.assignees ?? []).map((a) => a.id);
  const growingItems = useGrowingList(shownItems, view, 100);
  /** A unit can have well over a thousand routes: rows are drawn in batches. */
  const growingAssignees = useGrowingList(view?.assignees ?? [], view, 100);
  const draftOf = (id: string) => drafts[id] ?? (view?.saved[id] !== undefined ? String(view.saved[id]) : "");
  const changed = rowIds.filter((id) => (Number(draftOf(id)) || 0) !== (view?.saved[id] ?? 0));
  const total = rowIds.reduce((s, id) => s + (Number(draftOf(id)) || 0), 0);

  const save = async () => {
    if (!basedOn) return toast.error("Select Target Based On Type.");
    if (!view || stale) return toast.error("Press View to load the target first.");
    if (changed.length === 0) return toast.error("Nothing changed.");
    if (changed.some((id) => Number(draftOf(id)) < 0)) return toast.error("Targets cannot be negative.");
    setSaving(true);
    try {
      const body =
        kind === "QUANTITY"
          ? { basedOn, targetType: kind, month: monthKey, assigneeId, rows: changed.map((itemId) => ({ itemId, qty: draftOf(itemId).trim() || null })) }
          : { basedOn, targetType: kind, month: monthKey, rows: changed.map((id) => ({ assigneeId: id, value: draftOf(id).trim() || null })) };
      const r = await rtmApi.put<{ saved: number; cleared: number }>("configuration/target-setup", body);
      toast.success([r.saved && `${r.saved} target${r.saved === 1 ? "" : "s"} saved`, r.cleared && `${r.cleared} cleared`].filter(Boolean).join(", ") + ` for ${monthLabel(monthKey)}.`);
      onSaved(basedOn);
    } catch (error) {
      toast.error(errorMessage(error));
      setSaving(false);
    }
  };

  const th = "px-3 py-2 text-left text-xs font-semibold whitespace-nowrap text-ink-muted";
  const td = "px-3 py-1.5 text-[13px] text-ink align-middle";
  const amountInput = (id: string, label: string) => (
    <input
      type="number"
      inputMode="decimal"
      min={0}
      step="any"
      placeholder={kind === "VALUE" ? "Value" : "Quantity"}
      aria-label={label}
      value={draftOf(id)}
      onChange={(e) => setDrafts((d) => ({ ...d, [id]: e.target.value }))}
      className={cn(CONTROL, "h-8 text-right tabular-nums", changed.includes(id) && "border-blue-400 bg-blue-50/40")}
    />
  );
  const yearField = (
    <SelectField
      label="Year"
      required
      value={year}
      onChange={(e) => setYear(e.target.value)}
      options={[{ value: "", label: "Select year" }, ...[thisYear - 1, thisYear, thisYear + 1, thisYear + 2].map((y) => ({ value: String(y), label: String(y) }))]}
    />
  );
  const monthField = <SelectField label="Month" required value={month} onChange={(e) => setMonth(e.target.value)} options={[{ value: "", label: "Select month" }, ...MONTH_NAMES.map((m, i) => ({ value: String(i + 1), label: m }))]} />;
  const viewButton = (
    <Button variant="primary" onClick={load} loading={loading}>
      {!loading && <Search />} View
    </Button>
  );
  const areaFields = territory.error ? (
    <p className="text-xs text-danger">Could not load Sales Setup areas: {territory.error.message}</p>
  ) : (
    <LayerFields value={layers} srId="" withSr={false} territory={territory.data} onChange={(next) => setLayers(next)} />
  );

  return (
    <PageContainer full>
      <PageHead
        title={
          <span className="flex items-center gap-2">
            <Button variant="ghost" size="icon" aria-label="Back to Target Setup" title="Back" onClick={onClose} disabled={saving}>
              <ArrowLeft />
            </Button>
            {editing ? "Edit Target" : "Create Target"}
          </span>
        }
        actions={
          <Button variant="primary" onClick={save} loading={saving} disabled={!view || Boolean(stale)}>
            {!saving && <Check />} Save{changed.length ? ` (${changed.length})` : ""}
          </Button>
        }
      />
      <div className="flex flex-col gap-4">
        {opts.error ? (
          <ErrorState message={opts.error.message} onRetry={opts.reload} />
        ) : !o ? (
          <LoadingState />
        ) : (
          <Card className="flex flex-col gap-4 p-4">
            <TargetBasedOnField
              value={basedOn}
              placeholder="Select Target Based On Type"
              onChange={(v) => {
                if (editing) return;
                setBasedOn(v);
                setAssigneeId("");
                setView(null);
              }}
              className="max-w-xs"
            />
            {basedOn === "ROUTE" && (
              <div className="flex flex-wrap items-end gap-3">
                {areaFields}
                <div className="w-44">{yearField}</div>
                <div className="w-44">{monthField}</div>
                {viewButton}
              </div>
            )}
            {(basedOn === "DISTRIBUTOR" || basedOn === "EMPLOYEE") && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {yearField}
                  {monthField}
                  <SelectField label="Target Type" required value={pickedKind} disabled={editing} onChange={(e) => setKind(e.target.value as TargetKind | "")} options={[{ value: "", label: "Select target type" }, ...TARGET_KINDS]} />
                  <ComboPick
                    label={noun}
                    required={kind !== "VALUE"}
                    disabled={editing}
                    options={assigneeList.map((a) => ({ id: a.id, label: `${a.name} (${a.code}${a.hint ? ` · ${a.hint}` : ""})` }))}
                    selectedId={assigneeId}
                    onPick={(id) => setAssigneeId(id ?? "")}
                    placeholder={kind === "VALUE" ? `All ${noun.toLowerCase()}s of the area` : `Select ${noun.toLowerCase()}`}
                  />
                </div>
                {kind === "QUANTITY" && (
                  <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
                    <SelectField
                      label="Item Category"
                      value={filter.category}
                      onChange={(e) => setFilter({ category: e.target.value, subCategory: "", minorCategory: "", itemId: "" })}
                      options={[{ value: "", label: "All categories" }, ...level(1, "").map((c) => ({ value: c.id, label: c.name }))]}
                    />
                    <SelectField
                      label="Item Sub Category"
                      value={filter.subCategory}
                      disabled={!filter.category}
                      onChange={(e) => setFilter((f) => ({ ...f, subCategory: e.target.value, minorCategory: "", itemId: "" }))}
                      options={[{ value: "", label: filter.category ? "All sub categories" : "Select a category first" }, ...(filter.category ? level(2, filter.category) : []).map((c) => ({ value: c.id, label: c.name }))]}
                    />
                    <SelectField
                      label="Item Minor Category"
                      value={filter.minorCategory}
                      disabled={!filter.subCategory}
                      onChange={(e) => setFilter((f) => ({ ...f, minorCategory: e.target.value, itemId: "" }))}
                      options={[{ value: "", label: filter.subCategory ? "All minor categories" : "Select a sub category first" }, ...(filter.subCategory ? level(3, filter.subCategory) : []).map((c) => ({ value: c.id, label: c.name }))]}
                    />
                    <ComboPick
                      label="Item"
                      options={o.items.filter((it) => !(filter.minorCategory || filter.subCategory || filter.category) || it.categoryIds.includes(filter.minorCategory || filter.subCategory || filter.category)).map((it) => ({ id: it.id, label: `${it.code} · ${it.name}` }))}
                      selectedId={filter.itemId}
                      onPick={(id) => setFilter((f) => ({ ...f, itemId: id ?? "" }))}
                      placeholder="Select / search item"
                    />
                    {viewButton}
                  </div>
                )}
                {kind === "VALUE" && (
                  <div className="flex flex-wrap items-end gap-3">
                    {areaFields}
                    {viewButton}
                  </div>
                )}
              </>
            )}
          </Card>
        )}

        {o && basedOn && kind && (
          <Card className="overflow-hidden">
            {!view ? (
              <EmptyState title="No data found">
                Pick the year, month{kind === "QUANTITY" ? ` and ${noun.toLowerCase()}` : ""}, then press View.
              </EmptyState>
            ) : stale ? (
              <EmptyState title="Selection changed">Press View to load the target for the new selection.</EmptyState>
            ) : kind === "QUANTITY" ? (
              shownItems.length === 0 ? (
                <EmptyState title="No item found">No active finished-goods item matches this selection.</EmptyState>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] border-collapse">
                    <thead className="bg-canvas">
                      <tr className="border-b border-line">
                        <th className={cn(th, "w-14 text-center")}>SL</th>
                        <th className={th}>Category</th>
                        <th className={th}>Sub Category</th>
                        <th className={th}>Item</th>
                        <th className={cn(th, "w-20")}>UOM</th>
                        <th className={cn(th, "w-44 text-right")}>Quantity</th>
                      </tr>
                    </thead>
                    <tbody>
                      {growingItems.shown.map((it, i) => (
                        <tr key={it.id} className="border-b border-line last:border-b-0 hover:bg-canvas">
                          <td className={cn(td, "text-center text-ink-muted tabular-nums")}>{i + 1}</td>
                          <td className={td}>{it.category ?? dash}</td>
                          <td className={td}>{it.subCategory ?? dash}</td>
                          <td className={td}>
                            <span className="block font-medium">{it.name}</span>
                            <span className="font-mono text-[11px] font-semibold text-ink-muted">{it.code}</span>
                          </td>
                          <td className={cn(td, "text-ink-muted")}>{it.uom}</td>
                          <td className={td}>{amountInput(it.id, `Quantity of ${it.name}`)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-line bg-canvas">
                        <td colSpan={5} className={cn(td, "text-right font-semibold")}>
                          Total ({shownItems.length} items)
                        </td>
                        <td className={cn(td, "text-right font-semibold tabular-nums")}>{fmtNumber(total)}</td>
                      </tr>
                    </tfoot>
                  </table>
                  {growingItems.hasMore && (
                    <div className="flex justify-center border-t border-line p-3">
                      <Button onClick={growingItems.loadMore}>Show more ({growingItems.total - growingItems.shown.length} left)</Button>
                    </div>
                  )}
                </div>
              )
            ) : view.assignees.length === 0 ? (
              <EmptyState title={`No ${noun.toLowerCase()} found`}>
                {basedOn === "ROUTE" ? "No route of Sales Setup is in this area." : `No ${noun.toLowerCase()} is in this area. Pick another area or a ${noun.toLowerCase()}.`}
              </EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse">
                  <thead className="bg-canvas">
                    <tr className="border-b border-line">
                      <th className={cn(th, "w-14 text-center")}>SL</th>
                      <th className={th}>Month</th>
                      <th className={th}>Target Type</th>
                      <th className={th}>Target Name</th>
                      <th className={cn(th, "w-48 text-right")}>Target Value (৳)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {growingAssignees.shown.map((a, i) => (
                      <tr key={a.id} className="border-b border-line last:border-b-0 hover:bg-canvas">
                        <td className={cn(td, "text-center text-ink-muted tabular-nums")}>{i + 1}</td>
                        <td className={td}>{monthLabel(monthKey)}</td>
                        <td className={td}>Value</td>
                        <td className={td}>
                          <span className="block font-medium">{a.name}</span>
                          <span className="font-mono text-[11px] font-semibold text-ink-muted">
                            {a.code}
                            {a.hint ? ` · ${a.hint}` : ""}
                          </span>
                        </td>
                        <td className={td}>{amountInput(a.id, `Target value of ${a.name}`)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-line bg-canvas">
                      <td colSpan={4} className={cn(td, "text-right font-semibold")}>
                        Total ({view.assignees.length} {noun.toLowerCase()}s)
                      </td>
                      <td className={cn(td, "text-right font-semibold tabular-nums")}>৳ {fmtNumber(total)}</td>
                    </tr>
                  </tfoot>
                </table>
                {growingAssignees.hasMore && (
                  <div className="flex justify-center border-t border-line p-3">
                    <Button onClick={growingAssignees.loadMore}>Show more ({growingAssignees.total - growingAssignees.shown.length} left)</Button>
                  </div>
                )}
              </div>
            )}
          </Card>
        )}
      </div>
    </PageContainer>
  );
}

// ── Calendar Setup ───────────────────────────────────────────────────────────

interface CalendarMonth {
  month: string;
  businessUnitId: string;
  branch: string;
  workingDays: number;
  offDays: number;
  updatedBy: string;
  updatedAt: string;
}

interface CalendarList {
  businessUnitId: string;
  businessUnits: { id: string; name: string }[];
  months: CalendarMonth[];
}

interface CalendarDay {
  day: string;
  weekday: string;
  isOffDay: boolean;
}

interface CalendarDays {
  businessUnitId: string;
  month: string;
  saved: boolean;
  days: CalendarDay[];
}

const yearOptions = (placeholder: string) => {
  const y = new Date().getFullYear();
  return [{ value: "", label: placeholder }, ...[y - 1, y, y + 1, y + 2].map((n) => ({ value: String(n), label: String(n) }))];
};
const monthOptions = (placeholder: string) => [{ value: "", label: placeholder }, ...MONTH_NAMES.map((m, i) => ({ value: String(i + 1), label: m }))];
const branchOptions = (units: { id: string; name: string }[]) => units.map((u) => ({ value: u.id, label: u.name }));

function CalendarSetupView() {
  const can = useFeaturePermissions(rtmPaths.configuration);
  const toast = useToast();
  const [draft, setDraft] = useState({ year: "", month: "", unit: "" });
  const [applied, setApplied] = useState({ year: "", month: "", unit: "" });
  const list = useResource(`rtm-calendar-setup:${applied.unit}:${applied.year}:${applied.month}`, () =>
    rtmApi.get<CalendarList>("configuration/calendar-setup", { businessUnitId: applied.unit || undefined, year: applied.year || undefined, month: applied.month || undefined }),
  );
  const [editing, setEditing] = useState<{ month?: string; businessUnitId: string } | null>(null);
  const [removing, setRemoving] = useState<CalendarMonth | null>(null);
  const [busy, setBusy] = useState(false);
  const data = list.data;
  const unit = draft.unit || data?.businessUnitId || "";

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await rtmApi.del(`configuration/calendar-setup?businessUnitId=${removing.businessUnitId}&month=${removing.month}`);
      toast.success(`Calendar for ${monthLabel(removing.month)} deleted.`);
      setRemoving(null);
      list.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const columns: Column<CalendarMonth>[] = [
    { id: "sl", header: "SL", cell: (_r, i) => i + 1, className: "w-16 text-center tabular-nums" },
    { id: "year", header: "Year", cell: (r) => r.month.slice(0, 4), sortValue: (r) => r.month, className: "w-24 tabular-nums" },
    { id: "month", header: "Month", cell: (r) => <span className="font-medium text-ink">{MONTH_NAMES[Number(r.month.slice(5)) - 1]}</span>, sortValue: (r) => r.month },
    { id: "branch", header: "Branch", cell: (r) => r.branch, sortValue: (r) => r.branch },
    { id: "working", header: "Working Days", cell: (r) => r.workingDays, sortValue: (r) => r.workingDays, className: "w-32 text-right tabular-nums" },
    { id: "off", header: "Off Days", cell: (r) => r.offDays, sortValue: (r) => r.offDays, className: "w-28 text-right tabular-nums" },
    { id: "by", header: "Updated By", cell: (r) => r.updatedBy || dash, hideBelow: "md" },
    {
      id: "actions",
      header: "Action",
      className: "w-28 text-center",
      cell: (r) => (
        <span className="inline-flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label={`${can.edit ? "Edit" : "View"} ${monthLabel(r.month)}`} title={can.edit ? "Edit" : "View"} onClick={() => setEditing({ month: r.month, businessUnitId: r.businessUnitId })}>
            {can.edit ? <Pencil /> : <Eye />}
          </Button>
          {can.delete && (
            <Button variant="ghost" size="icon" aria-label={`Delete ${monthLabel(r.month)}`} title="Delete" onClick={() => setRemoving(r)}>
              <Trash2 />
            </Button>
          )}
        </span>
      ),
    },
  ];

  return (
    <PageContainer full>
      <PageHead
        title="Calendar Setup"
        subtitle="A branch's Working Days and Off Days, month by month."
        breadcrumbs={[{ label: configuration.label, href: rtmPaths.configuration }]}
        actions={
          <>
            <Link href={rtmPaths.configuration} className={buttonClasses()}>
              <ArrowLeft /> Back
            </Link>
            {can.create && data && (
              <Button variant="primary" onClick={() => setEditing({ businessUnitId: unit })}>
                <Plus /> Create Calendar
              </Button>
            )}
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {list.error ? (
          <ErrorState message={list.error.message} onRetry={list.reload} />
        ) : !data ? (
          <LoadingState />
        ) : (
          <>
            <Card className="p-4">
              <form
                className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,14rem))_auto]"
                onSubmit={(e) => {
                  e.preventDefault();
                  setApplied({ ...draft, unit });
                }}
              >
                <SelectField label="Year" value={draft.year} onChange={(e) => setDraft((d) => ({ ...d, year: e.target.value }))} options={yearOptions("All years")} />
                <SelectField label="Month" value={draft.month} onChange={(e) => setDraft((d) => ({ ...d, month: e.target.value }))} options={monthOptions("All months")} />
                <SelectField label="Branch" value={unit} disabled={data.businessUnits.length < 2} onChange={(e) => setDraft((d) => ({ ...d, unit: e.target.value }))} options={branchOptions(data.businessUnits)} />
                <Button type="submit" variant="primary" loading={list.loading} className="w-fit justify-self-start">
                  {!list.loading && <Search />} View
                </Button>
              </form>
            </Card>
            <Card>
              <DataTable
                rows={data.months}
                columns={columns}
                getRowId={(r) => `${r.businessUnitId}:${r.month}`}
                getRowLabel={(r) => monthLabel(r.month)}
                modifiedAt={(r) => r.updatedAt}
                emptyState={<EmptyState title="No calendar yet">Create a calendar to mark each day of a month as a Working Day or an Off Day.</EmptyState>}
              />
            </Card>
          </>
        )}
      </div>
      {editing && data && (
        <CalendarForm
          key={`${editing.businessUnitId}:${editing.month ?? "new"}`}
          start={editing}
          readOnly={!!editing.month && !can.edit}
          units={data.businessUnits}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload();
          }}
        />
      )}
      <Dialog
        open={!!removing}
        title="Delete calendar"
        description={removing ? `${monthLabel(removing.month)} · ${removing.branch}: all ${removing.workingDays + removing.offDays} days will be removed.` : undefined}
        onClose={() => setRemoving(null)}
        footer={
          <>
            <Button onClick={() => setRemoving(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" onClick={remove} loading={busy}>
              Delete
            </Button>
          </>
        }
      />
    </PageContainer>
  );
}

function CalendarForm({
  start,
  readOnly,
  units,
  onClose,
  onSaved,
}: {
  start: { month?: string; businessUnitId: string };
  readOnly: boolean;
  units: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [year, setYear] = useState(start.month?.slice(0, 4) ?? "");
  const [month, setMonth] = useState(start.month ? String(Number(start.month.slice(5))) : "");
  const [unit, setUnit] = useState(start.businessUnitId);
  const [sheet, setSheet] = useState<CalendarDays | null>(null);
  const [errors, setErrors] = useState<{ year?: string; month?: string; unit?: string }>({});
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const started = useRef(false);
  const key = year && month ? `${year}-${month.padStart(2, "0")}` : "";
  const stale = !!sheet && (sheet.month !== key || sheet.businessUnitId !== unit);

  const add = async () => {
    const next = { year: year ? undefined : "Year is required.", month: month ? undefined : "Month is required.", unit: unit ? undefined : "Branch is required." };
    setErrors(next);
    if (next.year || next.month || next.unit) return;
    setAdding(true);
    try {
      setSheet(await rtmApi.get<CalendarDays>("configuration/calendar-setup/days", { businessUnitId: unit, month: key }));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setAdding(false);
    }
  };

  useEffect(() => {
    if (!start.month || started.current) return;
    started.current = true;
    void add();
    // Opening a saved month loads it once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setType = (day: string, isOffDay: boolean) => setSheet((s) => (s ? { ...s, days: s.days.map((d) => (d.day === day ? { ...d, isOffDay } : d)) } : s));

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!sheet || stale) return toast.error("Click Add to list the month's days first.");
    setSaving(true);
    try {
      const result = await rtmApi.put<{ workingDays: number; offDays: number }>("configuration/calendar-setup", { businessUnitId: sheet.businessUnitId, month: sheet.month, days: sheet.days.map(({ day, isOffDay }) => ({ day, isOffDay })) });
      toast.success(`${monthLabel(sheet.month)} saved: ${result.workingDays} working, ${result.offDays} off.`);
      onSaved();
    } catch (error) {
      toast.error(errorMessage(error));
      setSaving(false);
    }
  };

  const offDays = sheet?.days.filter((d) => d.isOffDay).length ?? 0;
  const title = readOnly ? "Calendar Setup" : start.month ? "Edit Calendar Setup" : "Create Calendar Setup";

  return (
    <Dialog
      open
      size="xl"
      title={title}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <Button type="button" onClick={onClose} disabled={saving}>
            Close
          </Button>
          {!readOnly && (
            <Button type="submit" variant="primary" loading={saving} disabled={!sheet || stale || adding}>
              Save
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid items-end gap-3 sm:grid-cols-[repeat(3,minmax(0,1fr))_auto]">
          <SelectField label="Year" required disabled={readOnly} value={year} error={errors.year} onChange={(e) => setYear(e.target.value)} options={yearOptions("Select year")} />
          <SelectField label="Month" required disabled={readOnly} value={month} error={errors.month} onChange={(e) => setMonth(e.target.value)} options={monthOptions("Select month")} />
          <SelectField
            label="Branch"
            required
            disabled={readOnly || units.length < 2}
            value={unit}
            error={errors.unit}
            onChange={(e) => setUnit(e.target.value)}
            options={[{ value: "", label: "Select branch" }, ...branchOptions(units)]}
          />
          {!readOnly && (
            <Button type="button" variant="primary" onClick={add} loading={adding}>
              {!adding && <Plus />} Add
            </Button>
          )}
        </div>
        {stale && <p className="text-xs text-warning">Year, month or branch changed: click Add to list that month&apos;s days.</p>}
        {sheet && !stale && sheet.saved && !start.month && <p className="text-xs text-ink-muted">This month is already saved for the branch; saving replaces it.</p>}
        {adding && !sheet ? (
          <LoadingState />
        ) : sheet && !stale ? (
          <div className="overflow-hidden rounded border border-line">
            <div className="max-h-[50vh] overflow-auto">
              <table className="w-full text-[13px]">
                <thead className="sticky top-0 z-10 bg-canvas text-xs text-ink-muted">
                  <tr className="border-b border-line">
                    <th className="w-14 px-3 py-2 text-center font-medium">SL</th>
                    <th className="px-3 py-2 text-left font-medium">Date</th>
                    <th className="px-3 py-2 text-left font-medium">Days</th>
                    <th className="w-48 px-3 py-2 text-left font-medium">Type</th>
                  </tr>
                </thead>
                <tbody>
                  {sheet.days.map((d, i) => (
                    <tr key={d.day} className={cn("border-b border-line last:border-0", d.isOffDay && "bg-red-50/50")}>
                      <td className="px-3 py-1.5 text-center tabular-nums text-ink-muted">{i + 1}</td>
                      <td className="px-3 py-1.5 tabular-nums text-ink">{d.day}</td>
                      <td className="px-3 py-1.5 text-ink">{d.weekday}</td>
                      <td className="px-3 py-1.5">
                        <select
                          aria-label={`Type of ${d.day}`}
                          disabled={readOnly}
                          value={d.isOffDay ? "OFF" : "WORKING"}
                          onChange={(e) => setType(d.day, e.target.value === "OFF")}
                          className={cn(CONTROL, "h-8", d.isOffDay && "text-red-700")}
                        >
                          <option value="WORKING">Working Day</option>
                          <option value="OFF">Off Day</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-4 border-t border-line bg-canvas px-3 py-2 text-xs text-ink-muted">
              <span>
                Working Days <span className="font-semibold text-ink tabular-nums">{sheet.days.length - offDays}</span>
              </span>
              <span>
                Off Days <span className="font-semibold text-ink tabular-nums">{offDays}</span>
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
