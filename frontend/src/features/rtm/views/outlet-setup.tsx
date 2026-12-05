"use client";

import { AlertCircle, ArrowLeft, Check, CheckCircle2, Eye, FileSpreadsheet, FileText, ImageIcon, Loader2, MapPin, Paperclip, Pencil, Plus, RotateCcw, Route, Store, Trash2, TrendingUp, Truck, Upload, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Dialog } from "@/components/ui/dialog";
import type { MenuItem } from "@/components/ui/dropdown-menu";
import { CONTROL, SelectField, TextAreaField, TextField } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { apiRequest, errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { downloadFile } from "@/lib/download";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { outletSetup } from "../navigation";
import { rtmPaths } from "../paths";
import { money, rtmApi, type TerritoryFilters } from "../services/rtm.api";
import { FilterBar, RtmPage, StatusBadge, options, useAction } from "../components/kit";
import { EMPTY_TERRITORY, ListCard, TerritoryFields, ViewButton, nodeOf, useListExport, useTerritory, useViewFilters, type ExportFile } from "../components/sales-filters";

// ── Types ────────────────────────────────────────────────────────────────────

interface Outlet {
  id: string;
  code: string;
  name: string;
  nameBn: string | null;
  partnerCode: string | null;
  category: string | null;
  businessType: string | null;
  outletGroup: string | null;
  division: string | null;
  districtId: number | null;
  district: string | null;
  thanaId: string | null;
  thana: string | null;
  phone: string | null;
  ownerPhone: string | null;
  contactPerson: string | null;
  ownerName: string | null;
  address: string | null;
  tradeLicense: string | null;
  nid: string | null;
  email: string | null;
  dateOfBirth: string | null;
  serial: number | null;
  maritalStatus: string | null;
  competitors: string | null;
  competitorItems: string | null;
  regularSales: number | null;
  salesPeriod: "DAILY" | "MONTHLY" | null;
  channelId: string | null;
  channel: string | null;
  distributorId: string;
  distributor: string;
  latitude: number | null;
  longitude: number | null;
  creditLimit: number | null;
  isActive: boolean;
  approvalStatus: string;
  approvedBy: string | null;
  areaNodeIds: string[];
  territory?: string;
  section?: string;
  basePoint?: string;
  route?: string;
  market?: string;
  moreAreas: number;
  assignedSrs: string[];
  attachments: number;
  updatedAt: string;
}

interface FormOptions {
  divisions: string[];
  districts: { id: number; name: string; division: string }[];
  thanas: { id: string; districtId: number; name: string }[];
  distributors: { id: string; code: string; name: string; basePointId: string | null }[];
  channels: { id: string; name: string }[];
  categories: string[];
  businessTypes: string[];
  outletGroups: string[];
}

interface Attachment {
  id: string;
  kind: "IMAGE" | "DOCUMENT";
  originalName: string;
  mimeType: string;
  size: number;
}

const APPROVAL_LABELS = { PENDING: "Pending approval", APPROVED: "Approved", REJECTED: "Rejected" };
const STATUSES = [
  { value: "", label: "All" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "PENDING", label: "Pending approval" },
  { value: "APPROVED", label: "Approved" },
  { value: "REJECTED", label: "Rejected" },
];
const outletType = (o: Outlet) => [o.businessType, o.category].filter(Boolean).join(" · ");
const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Node id → path (ancestors and itself) and label, from the Sales Territory tree. */
function useNodeIndex(territory: TerritoryFilters | undefined) {
  const index = new Map<string, { path: string[]; name: string; layer: string }>();
  for (const l of territory?.layers ?? []) for (const n of l.nodes) index.set(n.id, { path: n.path, name: n.name, layer: l.name });
  return index;
}

// ── List ─────────────────────────────────────────────────────────────────────

export function OutletSetupView() {
  const territory = useTerritory();
  const nodes = useNodeIndex(territory.data);
  const can = useFeaturePermissions(rtmPaths.outletSetup);
  const list = useResource("rtm-outlets", () => rtmApi.get<Outlet[]>("outlet-setup"));
  const f = useViewFilters({ ...EMPTY_TERRITORY, status: "" });
  const a = f.applied;
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Outlet | "new" | null>(null);
  const [viewing, setViewing] = useState<Outlet | null>(null);
  const [bulk, setBulk] = useState(false);
  const { busy, run } = useAction(list.reload);

  const node = nodeOf(a);
  const q = query.trim().toLowerCase();
  const rows = (list.data ?? []).filter((o) => {
    if (node && !o.areaNodeIds.some((id) => nodes.get(id)?.path.includes(node))) return false;
    if (a.status === "active" && !o.isActive) return false;
    if (a.status === "inactive" && o.isActive) return false;
    if (["PENDING", "APPROVED", "REJECTED"].includes(a.status) && o.approvalStatus !== a.status) return false;
    return !q || `${o.name} ${o.nameBn ?? ""} ${o.code} ${o.partnerCode ?? ""} ${o.phone ?? ""} ${o.ownerPhone ?? ""} ${o.contactPerson ?? ""}`.toLowerCase().includes(q);
  });

  const file: ExportFile<Outlet> = {
    title: "Outlets",
    headers: ["SL", "Code", "Base", "Section", "Assigned SR", "Route", "Market", "Outlet Name", "Outlet Name (Bangla)", "Partner Code", "Type", "Contact", "Distributor", "Status", "Approval Status"],
    row: (o, i) => [i + 1, o.code, o.territory ?? null, o.section ?? null, o.assignedSrs.join(", ") || null, o.route ?? null, o.market ?? null, o.name, o.nameBn, o.partnerCode, outletType(o) || null, o.phone, o.distributor, o.isActive ? "Active" : "Inactive", APPROVAL_LABELS[o.approvalStatus as keyof typeof APPROVAL_LABELS] ?? o.approvalStatus],
  };
  const selected = useListExport("outlet-setup", file);
  const bulkActions = (picked: Outlet[], clear: () => void): MenuItem[] => [
    ...(can.export ? [{ label: `Excel (${picked.length} selected)`, icon: <FileSpreadsheet className="size-4" />, onSelect: () => void selected.download(picked).then(clear) }] : []),
    ...(can.approve && picked.some((o) => o.approvalStatus === "PENDING")
      ? [
          {
            label: `Approve ${picked.filter((o) => o.approvalStatus === "PENDING").length} pending`,
            icon: <Check className="size-4" />,
            onSelect: () =>
              void run("bulk-approve", async () => {
                for (const o of picked.filter((x) => x.approvalStatus === "PENDING")) await rtmApi.post(`outlet-setup/${o.id}/approve`);
                clear();
              }, "Outlets approved."),
          },
        ]
      : []),
  ];

  const columns: Column<Outlet>[] = [
    { id: "sl", header: "SL", cell: (_o, i) => i + 1, className: "w-12 text-right tabular-nums" },
    { id: "territory", header: "Territory", cell: (o) => o.territory ?? "—", hideBelow: "lg" },
    { id: "section", header: "Section", cell: (o) => o.section ?? "N/A", hideBelow: "lg" },
    { id: "basePoint", header: "Base Point", cell: (o) => o.basePoint ?? "—", hideBelow: "lg" },
    { id: "sr", header: "Assigned SR", cell: (o) => (o.assignedSrs.length ? <span className="line-clamp-2 text-xs">{o.assignedSrs.join(", ")}</span> : <span className="text-ink-faint">—</span>), hideBelow: "md" },
    { id: "route", header: "Route", cell: (o) => o.route ?? "—", hideBelow: "md" },
    { id: "market", header: "Market", cell: (o) => (o.market ? <>{o.market}{o.moreAreas > 0 && <span className="ml-1 text-[12px] text-ink-faint">+{o.moreAreas}</span>}</> : "—"), hideBelow: "md" },
    {
      id: "name",
      header: "Outlet Name",
      cell: (o) => (
        <span className="flex flex-col">
          <span className="font-semibold text-ink">{o.name}</span>
          {o.nameBn && <span className="text-[12px] text-ink-muted" lang="bn">{o.nameBn}</span>}
          <span className="font-mono text-[12px] text-ink-faint">{o.code}</span>
        </span>
      ),
    },
    { id: "partner", header: "Partner Code", cell: (o) => (o.partnerCode ? <span className="font-mono text-xs">{o.partnerCode}</span> : "—") },
    { id: "type", header: "Type", cell: (o) => outletType(o) || "—", hideBelow: "lg" },
    { id: "contact", header: "Contact", cell: (o) => (o.phone ? <a href={`tel:${o.phone}`} className="tabular-nums hover:underline">{o.phone}</a> : "—") },
    { id: "status", header: "Status", cell: (o) => <Badge variant={o.isActive ? "success" : "neutral"}>{o.isActive ? "Active" : "Inactive"}</Badge> },
    { id: "approval", header: "Approval Status", cell: (o) => <StatusBadge status={o.approvalStatus} labels={APPROVAL_LABELS} /> },
    {
      id: "actions",
      header: "Actions",
      cell: (o) => (
        <div className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon" aria-label={`View ${o.name}`} title="View" onClick={() => setViewing(o)}>
            <Eye />
          </Button>
          {can.edit && (
            <Button variant="ghost" size="icon" aria-label={`Edit ${o.name}`} title="Edit" onClick={() => setEditing(o)}>
              <Pencil />
            </Button>
          )}
          {can.approve && o.approvalStatus === "PENDING" && (
            <>
              <Button variant="ghost" size="icon" aria-label={`Approve ${o.name}`} title="Approve" className="hover:text-success" loading={busy === `a-${o.id}`} onClick={() => run(`a-${o.id}`, () => rtmApi.post(`outlet-setup/${o.id}/approve`), `${o.name} approved.`)}>
                {busy !== `a-${o.id}` && <Check />}
              </Button>
              <Button variant="ghost" size="icon" aria-label={`Reject ${o.name}`} title="Reject" className="hover:text-danger" loading={busy === `r-${o.id}`} onClick={() => run(`r-${o.id}`, () => rtmApi.post(`outlet-setup/${o.id}/reject`), `${o.name} rejected.`)}>
                {busy !== `r-${o.id}` && <X />}
              </Button>
            </>
          )}
          {can.edit && o.approvalStatus === "REJECTED" && (
            <Button variant="ghost" size="icon" aria-label={`Send ${o.name} for approval again`} title="Send for approval again" loading={busy === `s-${o.id}`} onClick={() => run(`s-${o.id}`, () => rtmApi.post(`outlet-setup/${o.id}/resubmit`), `${o.name} sent for approval.`)}>
              {busy !== `s-${o.id}` && <RotateCcw />}
            </Button>
          )}
          {can.edit && (
            <ActiveSwitch
              checked={o.isActive}
              label={o.name}
              busy={busy === `p-${o.id}`}
              onToggle={() => run(`p-${o.id}`, () => rtmApi.post(`outlet-setup/${o.id}/status`, { isActive: !o.isActive }), `${o.name} ${o.isActive ? "deactivated" : "activated"}.`)}
            />
          )}
        </div>
      ),
    },
  ];

  if (editing)
    return (
      <OutletForm
        key={editing === "new" ? "new" : editing.id}
        outlet={editing === "new" ? null : editing}
        territory={territory.data}
        onClose={() => setEditing(null)}
        onSaved={list.reload}
      />
    );

  return (
    <RtmPage
      page={outletSetup}
      actions={
        <>
          {can.import && (
            <Button onClick={() => setBulk(true)}>
              <Upload /> Bulk Upload
            </Button>
          )}
          {can.create && (
            <Button variant="primary" onClick={() => setEditing("new")}>
              <Plus /> Outlet Create
            </Button>
          )}
        </>
      }
    >
      <FilterBar loading={!territory.data}>
        <TerritoryFields withSr={false} value={f.draft} onChange={f.set} territory={territory.data} />
        <SelectField label="Status" className="w-44" value={f.draft.status} onChange={(e) => f.set({ status: e.target.value })} options={STATUSES} />
        <ViewButton loading={list.loading} onClick={() => f.view(list.reload)} />
      </FilterBar>
      {list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <ListCard title="Outlets" rows={rows} query={query} onQuery={setQuery} placeholder="Search outlet, code, partner code, contact…" exportPage="outlet-setup" canExport={can.export} exportFile={file}>
          <DataTable
            rows={rows}
            columns={columns}
            getRowId={(o) => o.id}
            getRowLabel={(o) => o.name}
            bulkActions={can.export || can.approve ? bulkActions : undefined}
            emptyState={<EmptyState title="No outlets">No outlet matches these filters.</EmptyState>}
          />
        </ListCard>
      )}
      {viewing && <OutletDetail outlet={viewing} nodes={nodes} onClose={() => setViewing(null)} />}
      {bulk && <BulkUploadDialog onClose={() => setBulk(false)} onDone={list.reload} />}
    </RtmPage>
  );
}

/** Active / Inactive toggle (Managerium's switch in the Actions column); 44×24 hit area. */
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

// ── Detail ───────────────────────────────────────────────────────────────────

function OutletDetail({ outlet: o, nodes, onClose }: { outlet: Outlet; nodes: ReturnType<typeof useNodeIndex>; onClose: () => void }) {
  const files = useResource(`rtm-outlet-files-${o.id}`, () => rtmApi.get<Attachment[]>(`outlet-setup/${o.id}/attachments`));
  const fields: [string, ReactNode][] = [
    ["Outlet name (Bangla)", o.nameBn],
    ["Partner code", o.partnerCode],
    ["Distributor", o.distributor],
    ["Channel", o.channel],
    ["Credit limit", o.creditLimit === null ? "No limit" : money(o.creditLimit)],
    ["Outlet category", o.category],
    ["Business type", o.businessType],
    ["Outlet group", o.outletGroup],
    ["Division / District", [o.division, o.district].filter(Boolean).join(" › ")],
    ["Thana / Upazila", o.thana],
    ["Address", o.address],
    ["Contact number", o.phone],
    ["Owner number", o.ownerPhone],
    ["Contact person", o.contactPerson],
    ["Owner", o.ownerName],
    ["Email", o.email],
    ["Trade license", o.tradeLicense],
    ["NID", o.nid],
    ["Date of birth", o.dateOfBirth],
    ["Serial", o.serial],
    ["Marital status", o.maritalStatus],
    ["Competitors", o.competitors],
    ["Item name", o.competitorItems],
    ["Regular sales", o.regularSales === null ? null : `${money(o.regularSales)}${o.salesPeriod ? ` / ${o.salesPeriod === "DAILY" ? "day" : "month"}` : ""}`],
    ["Assigned SR", o.assignedSrs.join(", ")],
    ["Approval", <StatusBadge key="a" status={o.approvalStatus} labels={APPROVAL_LABELS} />],
    ["Approved by", o.approvedBy],
  ];
  return (
    <Dialog open size="xl" title={o.name} description={`${o.code}${o.isActive ? "" : " · Inactive"}`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div className="flex flex-col gap-5">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px] sm:grid-cols-3">
          {fields.map(([label, value]) => (
            <div key={label} className="flex min-w-0 flex-col">
              <dt className="text-xs font-medium text-ink-muted">{label}</dt>
              <dd className="break-words text-ink">{value === null || value === undefined || value === "" ? "—" : value}</dd>
            </div>
          ))}
        </dl>
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-ink">Areas</h3>
          {o.areaNodeIds.length === 0 ? (
            <p className="text-[13px] text-ink-faint">No base point, route or market assigned.</p>
          ) : (
            <ol className="flex flex-col gap-1 text-[13px]">
              {o.areaNodeIds.map((id, i) => (
                <li key={id}>
                  {i === 0 && <Badge variant="primary" className="mr-1.5">Main</Badge>}
                  {(nodes.get(id)?.path ?? [id]).map((p) => nodes.get(p)?.name ?? "…").join(" › ")}
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-ink">Image and documents</h3>
          {!files.data ? (
            <LoadingState />
          ) : files.data.length === 0 ? (
            <p className="text-[13px] text-ink-faint">No files.</p>
          ) : (
            <ul className="flex flex-wrap gap-3">
              {files.data.map((f) => (
                <li key={f.id}>
                  <a href={`/api/rtm/outlet-setup/${o.id}/attachments/${f.id}`} target="_blank" rel="noreferrer" className="flex w-40 flex-col gap-1 rounded border border-line p-2 hover:bg-hover focus-visible:outline-2">
                    {f.kind === "IMAGE" && f.mimeType.startsWith("image/") ? (
                      // eslint-disable-next-line @next/next/no-img-element -- an authenticated API file, not a static asset
                      <img src={`/api/rtm/outlet-setup/${o.id}/attachments/${f.id}`} alt={`Outlet image ${f.originalName}`} className="h-24 w-full rounded object-cover" />
                    ) : (
                      <span className="flex h-24 items-center justify-center rounded bg-canvas text-ink-faint">
                        <FileText className="size-8" />
                      </span>
                    )}
                    <span className="truncate text-xs text-ink">{f.originalName}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Dialog>
  );
}

// ── Create / edit ────────────────────────────────────────────────────────────

type FormValues = Record<string, string>;

const blank = (): FormValues => ({
  name: "",
  nameBn: "",
  partnerCode: "",
  creditLimit: "",
  category: "",
  businessType: "",
  outletGroup: "",
  distributorId: "",
  channelId: "",
  division: "",
  districtId: "",
  thanaId: "",
  phone: "",
  ownerPhone: "",
  contactPerson: "",
  ownerName: "",
  address: "",
  tradeLicense: "",
  nid: "",
  email: "",
  dateOfBirth: "",
  serial: "",
  maritalStatus: "",
  competitors: "",
  competitorItems: "",
  regularSales: "",
  salesPeriod: "MONTHLY",
  latitude: "",
  longitude: "",
});

const fromOutlet = (o: Outlet): FormValues => {
  const v = blank();
  for (const k of Object.keys(v)) {
    const value = (o as unknown as Record<string, unknown>)[k];
    if (value !== null && value !== undefined) v[k] = String(value);
  }
  v.division = o.division ?? "";
  v.salesPeriod = o.salesPeriod ?? "MONTHLY";
  return v;
};

interface PendingFile {
  key: string;
  kind: "IMAGE" | "DOCUMENT";
  file: File;
}

/**
 * Create / Edit Outlet Setup, as a page (Managerium): profile in three columns, outlet
 * image and other documents on the right, and the Base Point › Route › Market rows below.
 */
function OutletForm({ outlet, territory, onClose, onSaved }: { outlet: Outlet | null; territory: TerritoryFilters | undefined; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const opts = useResource("rtm-outlet-options", () => rtmApi.get<FormOptions>("outlet-setup/options"));
  const existing = useResource(outlet ? `rtm-outlet-files-${outlet.id}` : null, () => rtmApi.get<Attachment[]>(`outlet-setup/${outlet!.id}/attachments`));
  const nodes = useNodeIndex(territory);
  const formRef = useRef<HTMLFormElement>(null);
  const [v, setV] = useState<FormValues>(() => (outlet ? fromOutlet(outlet) : blank()));
  const [areas, setAreas] = useState<string[]>(outlet?.areaNodeIds ?? []);
  const [areaPick, setAreaPick] = useState(EMPTY_TERRITORY);
  const [image, setImage] = useState<File | null>(null);
  // Local preview of the chosen outlet image (revoked when it changes).
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  useEffect(() => {
    if (!image) return setImagePreview(null);
    const url = URL.createObjectURL(image);
    setImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  const [docInput, setDocInput] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [saving, setSaving] = useState<"save" | "new" | null>(null);
  const set = (k: string) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const o = opts.data;
  const districts = (o?.districts ?? []).filter((d) => !v.division || d.division === v.division);
  const thanas = (o?.thanas ?? []).filter((t) => v.districtId && t.districtId === Number(v.districtId));
  const datalist = (id: string, values: string[] | undefined) => (
    <datalist id={id}>
      {(values ?? []).map((x) => (
        <option key={x} value={x} />
      ))}
    </datalist>
  );

  /** Base Point / Route / Market names along an area's path. */
  const partsOf = (id: string) => {
    const out: { basePoint?: string; route?: string; market?: string; above: string[] } = { above: [] };
    for (const p of nodes.get(id)?.path ?? [id]) {
      const n = nodes.get(p);
      const layer = n?.layer.trim().toLowerCase();
      if (layer === "base point") out.basePoint = n!.name;
      else if (layer === "route") out.route = n!.name;
      else if (layer === "market") out.market = n!.name;
      else if (n) out.above.push(n.name);
    }
    return out;
  };

  // The distributor the server picks when none is selected: the one on the main area's Base Point (or above).
  const auto = (() => {
    const path = [...(nodes.get(areas[0] ?? "")?.path ?? [])].reverse();
    for (const id of path) {
      const here = (o?.distributors ?? []).filter((d) => d.basePointId === id);
      if (here.length === 1) return { name: `${here[0].code} · ${here[0].name}` };
      if (here.length > 1) return { error: `${here.length} distributors share this Base Point; select one.` };
    }
    return areas.length ? { error: "No distributor has this Base Point; select one." } : { error: "Add the Base Point, Route and Market below, or select one." };
  })();

  const addArea = () => {
    const id = nodeOf(areaPick);
    if (!id) return toast.error("Pick a base point, route or market to add.");
    if (areas.includes(id)) return toast.error("That area is already added.");
    setAreas([...areas, id]);
    setAreaPick(EMPTY_TERRITORY);
  };
  const okFile = (file: File, kind: "IMAGE" | "DOCUMENT") => {
    if (file.size > 5 * 1024 * 1024) return toast.error("Files must be 5 MB or smaller."), false;
    const allowed = kind === "IMAGE" ? ["image/png", "image/jpeg", "image/webp"] : ["application/pdf", "image/png", "image/jpeg", "image/webp"];
    if (!allowed.includes(file.type)) return toast.error(kind === "IMAGE" ? "The outlet image must be PNG, JPEG or WebP." : "Documents must be PDF, PNG, JPEG or WebP."), false;
    return true;
  };
  const addDoc = () => {
    if (!docInput) return toast.error("Choose a document to add.");
    if (!okFile(docInput, "DOCUMENT")) return;
    setPending([...pending, { key: `${Date.now()}-${docInput.name}`, kind: "DOCUMENT", file: docInput }]);
    setDocInput(null);
    setInputKey((k) => k + 1);
  };

  const save = async (andNew: boolean) => {
    if (!formRef.current?.reportValidity()) return;
    if (!v.distributorId && "error" in auto) return toast.error(`Distributor: ${auto.error}`);
    setSaving(andNew ? "new" : "save");
    try {
      const { division: _division, ...body } = v;
      const payload = { ...body, areaNodeIds: areas, isActive: outlet?.isActive ?? true };
      const saved = outlet ? await rtmApi.patch<{ id: string; code: string }>(`outlet-setup/${outlet.id}`, payload) : await rtmApi.post<{ id: string; code: string }>("outlet-setup", payload);
      const failed: string[] = [];
      const uploads = [...(image ? [{ key: "image", kind: "IMAGE" as const, file: image }] : []), ...pending];
      for (const p of uploads) {
        const form = new FormData();
        form.set("file", p.file);
        form.set("kind", p.kind);
        try {
          await apiRequest(`/api/rtm/outlet-setup/${saved.id}/attachments`, { method: "POST", body: form });
        } catch (error) {
          failed.push(`${p.file.name}: ${errorMessage(error)}`);
        }
      }
      for (const id of removed) await rtmApi.del(`outlet-setup/${saved.id}/attachments/${id}`).catch((error) => failed.push(errorMessage(error)));
      if (failed.length) toast.error(`Outlet saved, but some files were not: ${failed.join("; ")}`);
      else toast.success(outlet ? `${v.name} saved.` : `Outlet ${saved.code} created. It can take orders once approved.`);
      onSaved();
      if (andNew) {
        setV((x) => ({ ...blank(), division: x.division, districtId: x.districtId, thanaId: x.thanaId, channelId: x.channelId }));
        setAreas([]);
        setPending([]);
        setRemoved([]);
        setImage(null);
        setInputKey((k) => k + 1);
        if (outlet) onClose();
      } else onClose();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(null);
    }
  };

  const images = (existing.data ?? []).filter((a) => a.kind === "IMAGE" && !removed.includes(a.id));
  const docs = (existing.data ?? []).filter((a) => a.kind === "DOCUMENT" && !removed.includes(a.id));
  const removeButton = (label: string, onClick: () => void, title = "Remove") => (
    <Button variant="ghost" size="icon" aria-label={label} title={title} className="hover:text-danger" onClick={onClick}>
      <Trash2 />
    </Button>
  );
  const th = "px-3 py-2 text-left text-xs font-semibold text-ink-muted";
  const td = "px-3 py-2 text-[13px] text-ink";
  const fields = "grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2 2xl:grid-cols-3";
  const shownImage = imagePreview ?? (images[0] ? `/api/rtm/outlet-setup/${outlet!.id}/attachments/${images[0].id}` : null);

  return (
    <PageContainer full>
      <PageHead
        title={
          <span className="flex items-center gap-2">
            <Button variant="ghost" size="icon" aria-label="Back to Outlet Setup" title="Back" onClick={onClose} disabled={!!saving}>
              <ArrowLeft />
            </Button>
            {outlet ? "Edit Outlet Setup" : "Create Outlet Setup"}
          </span>
        }
        indicator={outlet ? <StatusBadge status={outlet.approvalStatus} labels={APPROVAL_LABELS} /> : undefined}
        subtitle={outlet ? `${outlet.code} · ${outlet.name}` : "A new outlet can take orders once it is approved."}
        actions={
          <>
            <Button onClick={() => save(true)} loading={saving === "new"} disabled={!!saving || !o}>
              {saving !== "new" && <Plus />} Save &amp; New
            </Button>
            <Button variant="primary" onClick={() => save(false)} loading={saving === "save"} disabled={!!saving || !o}>
              {saving !== "save" && <Check />} Save
            </Button>
          </>
        }
      />
      {opts.error ? (
        <ErrorState message={opts.error.message} onRetry={opts.reload} />
      ) : !o ? (
        <LoadingState />
      ) : (
        <form
          ref={formRef}
          className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]"
          onSubmit={(event) => {
            event.preventDefault();
            void save(false);
          }}
        >
          {datalist("outlet-categories", o.categories)}
          {datalist("outlet-business-types", o.businessTypes)}
          {datalist("outlet-groups", o.outletGroups)}

          {/* ── Main column ── */}
          <div className="flex min-w-0 flex-col gap-4">
            <FormCard icon={<Store />} title="Outlet Information" description="Name, codes and how the outlet is classified.">
              <div className={fields}>
                <TextField label="Outlet Name" required value={v.name} maxLength={150} onChange={set("name")} placeholder="e.g. Karim Store" />
                <TextField label="Outlet Name (Bangla)" lang="bn" value={v.nameBn} maxLength={150} onChange={set("nameBn")} placeholder="যেমন: করিম স্টোর" />
                <TextField label="Partner Code" value={v.partnerCode} maxLength={30} onChange={set("partnerCode")} hint={outlet ? `Outlet code ${outlet.code}` : "The outlet code is given on save."} />
                <TextField label="Outlet Category" list="outlet-categories" value={v.category} maxLength={60} onChange={set("category")} placeholder="Pick or type new" />
                <TextField label="Business Type" list="outlet-business-types" value={v.businessType} maxLength={60} onChange={set("businessType")} placeholder="Pick or type new" />
                <TextField label="Outlet Group" list="outlet-groups" value={v.outletGroup} maxLength={60} onChange={set("outletGroup")} placeholder="Pick or type new" />
                <TextField label="Credit Limit" type="number" min={0} step="any" value={v.creditLimit} onChange={set("creditLimit")} placeholder="0.00" hint="Empty = no limit." className="[&_input]:text-right [&_input]:tabular-nums" />
                <TextField label="Serial" type="number" min={0} step={1} value={v.serial} onChange={set("serial")} className="[&_input]:tabular-nums" />
              </div>
            </FormCard>

            <FormCard icon={<UserRound />} title="Owner & Contact" description="Who runs the outlet and how to reach them.">
              <div className={fields}>
                <TextField label="Owner Name" required value={v.ownerName} maxLength={150} onChange={set("ownerName")} />
                <TextField label="Contact Person" required value={v.contactPerson} maxLength={150} onChange={set("contactPerson")} />
                <TextField label="Contact Number" required type="tel" inputMode="tel" autoComplete="tel" value={v.phone} maxLength={30} onChange={set("phone")} placeholder="01XXXXXXXXX" className="[&_input]:tabular-nums" />
                <TextField label="Owner Number" type="tel" inputMode="tel" value={v.ownerPhone} maxLength={30} onChange={set("ownerPhone")} placeholder="01XXXXXXXXX" className="[&_input]:tabular-nums" />
                <TextField label="Email Address" type="email" autoComplete="email" value={v.email} maxLength={150} onChange={set("email")} placeholder="name@example.com" />
                <TextField label="NID" inputMode="numeric" value={v.nid} maxLength={17} onChange={set("nid")} hint="10, 13 or 17 digits." className="[&_input]:tabular-nums" />
                <TextField label="Trade License" value={v.tradeLicense} maxLength={60} onChange={set("tradeLicense")} />
                <TextField label="DOB" type="date" value={v.dateOfBirth} onChange={set("dateOfBirth")} />
                <SelectField label="Marital Status" value={v.maritalStatus} onChange={set("maritalStatus")} options={[{ value: "", label: "Select marital status" }, ...["Single", "Married", "Divorced", "Widowed"].map((m) => ({ value: m, label: m }))]} />
              </div>
            </FormCard>

            <FormCard icon={<MapPin />} title="Location" description="Administrative area, address and GPS point.">
              <div className={fields}>
                <SelectField label="Division" value={v.division} onChange={(e) => setV((x) => ({ ...x, division: e.target.value, districtId: "", thanaId: "" }))} options={[{ value: "", label: "Select division" }, ...o.divisions.map((d) => ({ value: d, label: d }))]} />
                <SelectField label="District" value={v.districtId} onChange={(e) => setV((x) => ({ ...x, districtId: e.target.value, thanaId: "", division: x.division || (o.districts.find((d) => String(d.id) === e.target.value)?.division ?? "") }))} options={[{ value: "", label: "Select district" }, ...districts.map((d) => ({ value: String(d.id), label: d.name }))]} />
                <SelectField label="Thana / Upazila" value={v.thanaId} disabled={!v.districtId} onChange={set("thanaId")} options={[{ value: "", label: !v.districtId ? "Select a district first" : thanas.length ? "Select thana / upazila" : "No thana added for this district" }, ...thanas.map((t) => ({ value: t.id, label: t.name }))]} />
                <TextAreaField label="Address" className="sm:col-span-2 2xl:col-span-3" value={v.address} maxLength={300} rows={2} onChange={set("address")} placeholder="House, road, bazar, union…" />
                <TextField label="Latitude" type="number" step="any" min={-90} max={90} value={v.latitude} onChange={set("latitude")} placeholder="23.8103" className="[&_input]:tabular-nums" />
                <TextField label="Longitude" type="number" step="any" min={-180} max={180} value={v.longitude} onChange={set("longitude")} placeholder="90.4125" className="[&_input]:tabular-nums" />
              </div>
            </FormCard>

            <FormCard icon={<TrendingUp />} title="Market Insight" description="Competition and the outlet's usual sales.">
              <div className={fields}>
                <TextField label="Competitors Name" value={v.competitors} maxLength={300} onChange={set("competitors")} />
                <TextField label="Item Name" value={v.competitorItems} maxLength={300} onChange={set("competitorItems")} />
                <TextField label="Regular Sales Amount" type="number" min={0} step="any" value={v.regularSales} onChange={set("regularSales")} placeholder="0.00" className="[&_input]:text-right [&_input]:tabular-nums" />
                <fieldset className="flex flex-col gap-1">
                  <legend className="mb-1 text-xs font-semibold text-ink-muted">Sales Period</legend>
                  <div className="inline-flex w-fit rounded border border-line bg-control p-0.5">
                    {(["DAILY", "MONTHLY"] as const).map((p) => (
                      <label
                        key={p}
                        className={cn(
                          "flex min-h-7 min-w-20 cursor-pointer items-center justify-center rounded px-3 text-[13px] font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-500/20",
                          v.salesPeriod === p ? "bg-surface text-blue-700 shadow-xs" : "text-ink-muted hover:text-ink",
                        )}
                      >
                        <input type="radio" name="salesPeriod" value={p} checked={v.salesPeriod === p} onChange={set("salesPeriod")} className="sr-only" />
                        {p === "DAILY" ? "Daily" : "Monthly"}
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
            </FormCard>

            <FormCard
              icon={<Route />}
              title="Coverage Area"
              description="Base Point › Route › Market where the outlet is served. The first row is the main one."
              aside={areas.length > 0 && <Badge variant="neutral">{areas.length} area{areas.length === 1 ? "" : "s"}</Badge>}
            >
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-end gap-3 rounded border border-line bg-canvas p-3">
                  <TerritoryFields withSr={false} value={areaPick} onChange={setAreaPick} territory={territory} />
                  <Button variant="primary" onClick={addArea} className="mb-px">
                    <Plus /> Add
                  </Button>
                </div>
                <div className="overflow-x-auto rounded border border-line">
                  <table className="w-full">
                    <thead className="bg-blue-50/70">
                      <tr>
                        <th className={cn(th, "w-12")}>SL</th>
                        <th className={th}>Base Point</th>
                        <th className={th}>Route</th>
                        <th className={th}>Market</th>
                        <th className={cn(th, "w-16 text-center")}>Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {areas.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-3 py-8 text-center">
                            <Route className="mx-auto mb-1.5 size-6 text-ink-faint" aria-hidden />
                            <p className="text-[13px] font-medium text-ink">No area yet</p>
                            <p className="text-xs text-ink-muted">Pick a Base Point, Route and Market above, then Add.</p>
                          </td>
                        </tr>
                      ) : (
                        areas.map((id, i) => {
                          const p = partsOf(id);
                          return (
                            <tr key={id} className="hover:bg-hover">
                              <td className={cn(td, "tabular-nums text-ink-muted")}>{i + 1}</td>
                              <td className={td}>
                                <span className="flex flex-wrap items-center gap-1.5">
                                  {p.basePoint ?? p.above.at(-1) ?? "—"}
                                  {i === 0 && <Badge variant="primary">Main</Badge>}
                                </span>
                              </td>
                              <td className={td}>{p.route ?? <span className="text-ink-faint">—</span>}</td>
                              <td className={td}>{p.market ?? <span className="text-ink-faint">—</span>}</td>
                              <td className="text-center">{removeButton("Remove area", () => setAreas(areas.filter((x) => x !== id)))}</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </FormCard>
          </div>

          {/* ── Side column ── */}
          <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-32">
            <FormCard icon={<Truck />} title="Distribution" description="Who supplies this outlet.">
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <SelectField label="Distributor" value={v.distributorId} onChange={set("distributorId")} options={options(o.distributors, (d) => `${d.code} · ${d.name}`, (d) => d.id, "Auto (from Base Point)")} />
                  {!v.distributorId && (
                    <p className={cn("flex items-start gap-1.5 rounded px-2 py-1.5 text-xs", "name" in auto ? "bg-emerald-500/10 text-emerald-700" : "bg-amber-500/10 text-amber-700")} role="status">
                      {"name" in auto ? <CheckCircle2 className="mt-px size-3.5 shrink-0" aria-hidden /> : <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden />}
                      <span>{"name" in auto ? <>Auto: <span className="font-semibold">{auto.name}</span></> : auto.error}</span>
                    </p>
                  )}
                </div>
                <SelectField label="Distribution Channel" value={v.channelId} onChange={set("channelId")} options={options(o.channels, (c) => c.name, (c) => c.id, "None")} />
              </div>
            </FormCard>

            <FormCard icon={<ImageIcon />} title="Outlet Image" description="PNG, JPEG or WebP · 5 MB at most.">
              <div className="flex flex-col gap-2">
                <label className="group relative flex aspect-[16/10] cursor-pointer flex-col items-center justify-center overflow-hidden rounded border border-dashed border-line-strong bg-canvas text-center transition-colors hover:border-blue-400 hover:bg-blue-50/40 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-500/20">
                  {shownImage ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a local preview or an authenticated API file
                    <img src={shownImage} alt="Outlet image preview" className="absolute inset-0 size-full object-cover" />
                  ) : (
                    <>
                      <Upload className="mb-1.5 size-6 text-ink-faint group-hover:text-blue-600" aria-hidden />
                      <span className="text-[13px] font-medium text-ink">Click to choose an image</span>
                      <span className="text-xs text-ink-muted">Shop front works best</span>
                    </>
                  )}
                  <input
                    key={`img-${inputKey}`}
                    type="file"
                    aria-label="Outlet image"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null;
                      if (file && !okFile(file, "IMAGE")) {
                        e.target.value = "";
                        return;
                      }
                      setImage(file);
                    }}
                  />
                </label>
                {(image || images[0]) && (
                  <div className="flex items-center gap-2 text-xs text-ink-muted">
                    <ImageIcon className="size-3.5 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{image ? `${image.name} · ${kb(image.size)} · uploads on Save` : images[0]!.originalName}</span>
                    {removeButton(
                      image ? `Remove ${image.name}` : `Remove ${images[0]!.originalName}`,
                      () => {
                        if (image) {
                          setImage(null);
                          setInputKey((k) => k + 1);
                        } else setRemoved([...removed, images[0]!.id]);
                      },
                      image ? "Remove" : "Remove (on Save)",
                    )}
                  </div>
                )}
              </div>
            </FormCard>

            <FormCard icon={<FileText />} title="Other Documents" description="Trade license, NID copy… PDF or picture, 5 MB at most." aside={docs.length + pending.length > 0 && <Badge variant="neutral">{docs.length + pending.length}</Badge>}>
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  <label className={cn(CONTROL, "flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 text-[13px] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-500/20")}>
                    <Paperclip className="size-3.5 shrink-0 text-ink-faint" aria-hidden />
                    <span className={cn("truncate", !docInput && "text-ink-faint")}>{docInput ? docInput.name : "Choose a file…"}</span>
                    <input key={`doc-${inputKey}`} type="file" aria-label="Other document" accept="application/pdf,image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => setDocInput(e.target.files?.[0] ?? null)} />
                  </label>
                  <Button variant="primary" onClick={addDoc} disabled={!docInput}>
                    <Plus /> Add
                  </Button>
                </div>
                {docs.length + pending.length === 0 ? (
                  <p className="rounded border border-dashed border-line px-3 py-4 text-center text-xs text-ink-muted">No documents added.</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-line rounded border border-line">
                    {docs.map((a) => (
                      <li key={a.id} className="flex items-center gap-2 py-1 pr-1 pl-3">
                        <FileText className="size-4 shrink-0 text-ink-faint" aria-hidden />
                        <a href={`/api/rtm/outlet-setup/${outlet!.id}/attachments/${a.id}`} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-[13px] text-blue-600 hover:underline">
                          {a.originalName}
                        </a>
                        <span className="text-xs text-ink-faint tabular-nums">{kb(a.size)}</span>
                        {removeButton(`Remove ${a.originalName}`, () => setRemoved([...removed, a.id]), "Remove (on Save)")}
                      </li>
                    ))}
                    {pending.map((p) => (
                      <li key={p.key} className="flex items-center gap-2 py-1 pr-1 pl-3">
                        <FileText className="size-4 shrink-0 text-ink-faint" aria-hidden />
                        <span className="min-w-0 flex-1 truncate text-[13px]">{p.file.name}</span>
                        <Badge variant="neutral">New</Badge>
                        {removeButton(`Remove ${p.file.name}`, () => setPending(pending.filter((x) => x.key !== p.key)))}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </FormCard>
          </aside>
        </form>
      )}
    </PageContainer>
  );
}

/** A form section card: icon tile, title and description over its fields. */
function FormCard({ icon, title, description, aside, children }: { icon: ReactNode; title: string; description?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded bg-blue-50 text-blue-600 [&_svg]:size-4" aria-hidden>
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-ink">{title}</h2>
          {description && <p className="truncate text-xs text-ink-muted">{description}</p>}
        </div>
        {aside}
      </header>
      <div className="p-4">{children}</div>
    </Card>
  );
}


// ── Bulk upload ──────────────────────────────────────────────────────────────

function BulkUploadDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [templating, setTemplating] = useState(false);
  const template = async () => {
    setTemplating(true);
    try {
      await downloadFile("/api/rtm/outlet-setup/bulk/template", "outlet-upload-template.xlsx");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setTemplating(false);
    }
  };
  const submit = async () => {
    if (!file) {
      toast.error("Choose the Excel file to upload.");
      return;
    }
    setSaving(true);
    try {
      const body = new FormData();
      body.set("file", file);
      const result = await apiRequest<{ created: number }>("/api/rtm/outlet-setup/bulk", { method: "POST", body });
      toast.success(`${result.created} outlet(s) created. They can take orders once approved.`);
      onDone();
      onClose();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      open
      size="lg"
      title="Bulk Upload"
      description="Create many outlets from an Excel sheet. Each outlet waits for approval."
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={saving}>
            {!saving && <Upload />} Upload
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-ink-muted">
          Columns: Outlet Name and Distributor Code are required; Outlet Name (Bangla), Partner Code, Market Code (any area code from the Sales Base tree), Contact Number, Owner Number, Contact Person, Address, Outlet Category, Business Type, Outlet Group and Credit Limit are optional. Every row is checked first; nothing is saved if a row is wrong.
        </p>
        <label className={cn("flex flex-col gap-1")}>
          <span className="text-xs font-medium text-ink-muted">Excel file (.xlsx)</span>
          <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className={cn(CONTROL, "h-auto py-1 text-[13px] file:mr-3 file:h-7 file:cursor-pointer file:rounded file:border file:border-line-strong file:bg-surface file:px-3 file:text-xs file:font-semibold file:text-ink-muted")} />
        </label>
        <div>
          <Button size="sm" variant="ghost" onClick={template} loading={templating}>
            {!templating && <FileSpreadsheet />} Download template
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
