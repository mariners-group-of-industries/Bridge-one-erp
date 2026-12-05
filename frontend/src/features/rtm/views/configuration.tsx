"use client";

import { ArrowLeft, Check, ClipboardList, Eye, ListChecks, PackageCheck, Pencil, Plus, Settings2, Trash2, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { BusinessUnitField } from "@/components/ui/business-unit-field";
import { Button, buttonClasses } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import { CheckboxField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { configuration } from "../navigation";
import { rtmPaths } from "../paths";
import { rtmApi } from "../services/rtm.api";
import { RtmPage } from "../components/kit";
import { RtmSettingsView } from "./setup";
import { ItemPicker, ItemTable, SectionCard, type ChannelItem, type ItemOptions } from "./distribution-channel";

/**
 * RTM › Configuration (Managerium): a page of setups, each opened from its tile.
 *   Order Configuration — "No Order Sales": the reasons an SR gives when an outlet orders nothing.
 *   Stock Check         — the items the SR counts at an outlet.
 *   RTM Settings        — numbering, direct delivery, credit limit, holiday, work start time.
 */

export type ConfigurationSection = "order" | "stock-check" | "settings";

const sectionHref = (section: ConfigurationSection) => `${rtmPaths.configuration}?section=${section}`;

const TILES: { section: ConfigurationSection; title: string; text: string; icon: LucideIcon }[] = [
  { section: "order", title: "Order Configuration", text: "No Order reasons the SR picks, and whether each needs a written reason or a photo.", icon: ClipboardList },
  { section: "stock-check", title: "Stock Check Configuration", text: "Items the SR counts on the shelf when visiting an outlet.", icon: PackageCheck },
  { section: "settings", title: "RTM Settings", text: "Outlet numbering, direct delivery, credit limit, weekly holiday and work start time.", icon: Settings2 },
];

export function RtmConfigurationView({ section }: { section?: ConfigurationSection }) {
  if (section === "order") return <OrderConfigurationView />;
  if (section === "stock-check") return <StockCheckView />;
  if (section === "settings") return <RtmSettingsView />;
  return (
    <RtmPage page={configuration}>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {TILES.map(({ section: s, title, text, icon: Icon }) => (
          <li key={s}>
            <Link
              href={sectionHref(s)}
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
