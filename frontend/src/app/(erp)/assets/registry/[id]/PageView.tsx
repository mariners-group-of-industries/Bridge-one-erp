"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArchiveX, ArrowLeft, ArrowLeftRight, Printer, QrCode, ShieldCheck, UserCheck, Wrench } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/purchase/Toast";
import { useResource } from "@/hooks/use-resource";
import { assetPaths } from "@/features/assets/paths";
import { assetsApi } from "@/features/assets/services/assets.api";
import { LIFECYCLE_STATUSES, PHYSICAL_CONDITIONS, fmtBdt } from "@/features/assets/types";
import { AllocationBadge, ConditionBadge } from "../PageView";
import { AssetAttachments } from "@/features/assets/components/AssetAttachments";

type Tab = "overview" | "financials" | "assignments" | "transfers" | "maintenance" | "warranty" | "attachments" | "timeline";

export default function AssetDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id ?? "";
  const [tab, setTab] = useState<Tab>("overview");
  const [updating, setUpdating] = useState(false);

  const assetRes = useResource(id ? `asset-detail-${id}` : null, () => assetsApi.getAsset(id));
  const asset = assetRes.data;

  const updateField = async (patch: Record<string, unknown>) => {
    if (!asset) return;
    setUpdating(true);
    try {
      await assetsApi.updateAsset(asset.id, patch);
      toast.success("Asset updated");
      assetRes.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setUpdating(false);
    }
  };

  if (assetRes.loading) {
    return (
      <div className="p-8 text-center">
        <Spinner label="Loading asset profile..." />
      </div>
    );
  }

  if (!asset) {
    return (
      <div className="p-8 text-center space-y-3">
        <p className="text-sm text-ink-muted">Asset not found.</p>
        <Link href={assetPaths.registry} className="text-xs font-semibold text-blue-600 hover:underline">
          ← Back to Asset Registry
        </Link>
      </div>
    );
  }

  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(
    `${typeof window !== "undefined" ? window.location.origin : ""}${assetPaths.assetDetail(asset.id)}`
  )}`;

  return (
    <div className="bg-[#eff4fa] dark:bg-canvas min-h-[calc(100dvh-3.5rem)] p-4 space-y-4 text-ink">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-3">
          <Link
            href={assetPaths.registry}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink hover:bg-control"
          >
            <ArrowLeft className="size-3.5" /> Registry
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-ink">{asset.assetName}</h1>
              <AllocationBadge status={asset.allocationStatus} />
              <ConditionBadge condition={asset.physicalCondition} />
            </div>
            <p className="font-mono text-xs text-blue-700 dark:text-blue-400">
              {asset.assetTag} · {asset.categoryName}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            disabled={updating}
            value={asset.physicalCondition}
            onChange={(e) => updateField({ physicalCondition: e.target.value })}
            className="h-8 rounded-md border border-line bg-surface px-2.5 text-xs text-ink"
            title="Update Condition"
          >
            {PHYSICAL_CONDITIONS.map((c) => (
              <option key={c} value={c}>Condition: {c}</option>
            ))}
          </select>
          <select
            // Disposal / write-off go through Asset Disposal (approval); a retired asset stays retired.
            disabled={updating || !["DRAFT", "REGISTERED", "ACTIVE"].includes(asset.lifecycleStatus)}
            value={asset.lifecycleStatus}
            onChange={(e) => updateField({ lifecycleStatus: e.target.value })}
            className="h-8 rounded-md border border-line bg-surface px-2.5 text-xs text-ink"
            title="Update Lifecycle Status"
          >
            {LIFECYCLE_STATUSES.filter((s) => ["DRAFT", "REGISTERED", "ACTIVE", asset.lifecycleStatus].includes(s)).map((s) => (
              <option key={s} value={s}>Lifecycle: {s.replace(/_/g, " ")}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-control"
          >
            <Printer className="size-3.5" /> Print Profile
          </button>
        </div>
      </div>

      {/* Connected Quick Lifecycle Actions */}
      {asset.lifecycleStatus !== "DISPOSED" && asset.lifecycleStatus !== "WRITTEN_OFF" && (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {asset.allocationStatus !== "ALLOCATED" && asset.allocationStatus !== "IN_TRANSIT" && (
            <Link
              href={`${assetPaths.allocations}?create=1&assetId=${encodeURIComponent(asset.id)}`}
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <UserCheck className="size-3.5" /> Allocate
            </Link>
          )}
          {asset.allocationStatus !== "IN_TRANSIT" && (
            <Link
              href={`${assetPaths.transfers}?create=1&assetId=${encodeURIComponent(asset.id)}`}
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-control"
            >
              <ArrowLeftRight className="size-3.5 text-amber-600" /> Transfer
            </Link>
          )}
          <Link
            href={`${assetPaths.maintenance}?create=1&assetId=${encodeURIComponent(asset.id)}`}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-control"
          >
            <Wrench className="size-3.5 text-blue-600" /> Maintenance
          </Link>
          <Link
            href={`${assetPaths.warrantyInsurance}?create=1&assetId=${encodeURIComponent(asset.id)}`}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-control"
          >
            <ShieldCheck className="size-3.5 text-teal-600" /> Warranty / Insurance
          </Link>
          <Link
            href={`${assetPaths.disposal}?create=1&assetId=${encodeURIComponent(asset.id)}`}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-rose-200 bg-surface px-3 text-xs font-semibold text-rose-600 hover:bg-rose-50"
          >
            <ArchiveX className="size-3.5" /> Dispose
          </Link>
        </div>
      )}

      {/* Quick Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Purchase Cost", value: fmtBdt(asset.purchaseCost) },
          { label: "Net Book Value", value: fmtBdt(asset.netBookValue) },
          { label: "Custodian", value: asset.custodianName || "Unassigned" },
          { label: "Department", value: asset.department || "—" },
          { label: "Location", value: asset.locationName || asset.officeName || "—" },
          { label: "Useful Life", value: `${asset.usefulLifeYears} Years` },
        ].map((item) => (
          <div key={item.label} className="rounded-lg border border-line/80 bg-surface p-3 shadow-2xs">
            <div className="text-[11px] text-ink-muted">{item.label}</div>
            <div className="mt-0.5 text-xs font-bold text-ink truncate">{item.value}</div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="rounded-lg border border-line/80 bg-surface shadow-2xs overflow-hidden">
        <div className="flex flex-wrap border-b border-line px-3 print:hidden">
          {(
            [
              { id: "overview", label: "Overview & QR Tag" },
              { id: "financials", label: "Financials & Depreciation" },
              { id: "assignments", label: `Assignments (${asset.assignments.length})` },
              { id: "transfers", label: `Transfers (${asset.transfers.length})` },
              { id: "maintenance", label: `Maintenance (${(asset.maintenances ?? []).length})` },
              { id: "warranty", label: `Warranty & Insurance (${(asset.warranties ?? []).length})` },
              { id: "attachments", label: "Attachments" },
              { id: "timeline", label: `Activity Timeline (${asset.activityLogs.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
                tab === t.id
                  ? "border-blue-600 text-blue-600 dark:text-blue-400"
                  : "border-transparent text-ink-muted hover:text-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-4">
          {tab === "overview" && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="lg:col-span-2 grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                <InfoRow label="Asset Tag" value={asset.assetTag} mono />
                <InfoRow label="Category" value={`${asset.categoryName ?? "—"} (${asset.categoryCode ?? ""})`} />
                <InfoRow label="Brand / Model" value={[asset.brand, asset.model].filter(Boolean).join(" ") || "—"} />
                <InfoRow label="Serial Number" value={asset.serialNumber || "—"} mono />
                <InfoRow label="Branch / Office" value={asset.officeName || "—"} />
                <InfoRow label="Physical Location" value={asset.locationName || "—"} />
                <InfoRow label="Department" value={asset.department || "—"} />
                <InfoRow label="Current Custodian" value={asset.custodianName || "Unassigned"} />
                <InfoRow label="Acquisition Type" value={asset.acquisitionType.replace(/_/g, " ")} />
                <InfoRow label="Invoice / PO / GRN" value={[asset.invoiceNumber, asset.poNumber, asset.grnNumber].filter(Boolean).join(" / ") || "—"} />
                <InfoRow label="Warranty Expiry" value={asset.warrantyExpiryDate || "—"} />
                <InfoRow label="Insurance Expiry" value={asset.insuranceExpiryDate || "—"} />
                <div className="sm:col-span-2">
                  <InfoRow label="Remarks" value={asset.remarks || "No remarks"} />
                </div>
              </div>

              {/* Property Identification QR Card */}
              <div className="rounded-xl border-2 border-slate-800 bg-white p-4 text-slate-900 shadow-sm flex flex-col items-center text-center self-start">
                <div className="text-[10px] font-extrabold tracking-widest uppercase text-slate-500">
                  Mariners Group · BridgeOne ERP
                </div>
                <div className="text-xs font-bold tracking-wider uppercase text-blue-700 mt-0.5">
                  Property Identification
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qrUrl} alt={`QR ${asset.assetTag}`} className="my-3 size-32 rounded border border-slate-200 p-1" />
                <div className="font-mono text-sm font-extrabold tracking-wide">{asset.assetTag}</div>
                <div className="text-xs font-semibold mt-0.5">{asset.assetName}</div>
                <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1">
                  <QrCode className="size-3" /> Scan for asset profile
                </div>
              </div>
            </div>
          )}

          {tab === "financials" && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 text-xs">
              <InfoRow label="Purchase Date" value={asset.purchaseDate || "—"} />
              <InfoRow label="Capitalization Date" value={asset.capitalizationDate || "—"} />
              <InfoRow label="Purchase Cost" value={fmtBdt(asset.purchaseCost)} />
              <InfoRow label="Capitalized Cost" value={fmtBdt(asset.capitalizedCost)} />
              <InfoRow label="Salvage Value" value={fmtBdt(asset.salvageValue)} />
              <InfoRow label="Depreciation Method" value={asset.depreciationMethod.replace(/_/g, " ")} />
              <InfoRow label="Useful Life" value={`${asset.usefulLifeYears} Years`} />
              <InfoRow label="Depreciation Rate" value={`${asset.depreciationRate}% / yr`} />
              <InfoRow label="Accumulated Depreciation" value={fmtBdt(asset.accumulatedDepreciation)} />
              <InfoRow label="Net Book Value (NBV)" value={fmtBdt(asset.netBookValue)} />
            </div>
          )}

          {tab === "assignments" && (
            <div className="overflow-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left">
                    <th className="px-3 py-2">Employee / Custodian</th>
                    <th className="px-3 py-2">Department</th>
                    <th className="px-3 py-2">Assigned Date</th>
                    <th className="px-3 py-2">Expected Return</th>
                    <th className="px-3 py-2">Returned Date</th>
                    <th className="px-3 py-2">Condition (Out / In)</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {!asset.assignments.length ? (
                    <tr><td colSpan={7} className="py-8 text-center text-ink-faint">No assignment history yet.</td></tr>
                  ) : (
                    asset.assignments.map((a) => (
                      <tr key={a.id} className="border-b border-line/60">
                        <td className="px-3 py-2 font-semibold">{a.employeeName}</td>
                        <td className="px-3 py-2">{a.department || "—"}</td>
                        <td className="px-3 py-2">{a.assignedDate}</td>
                        <td className="px-3 py-2">{a.expectedReturnDate || "—"}</td>
                        <td className="px-3 py-2">{a.returnedDate || "—"}</td>
                        <td className="px-3 py-2">{a.handoverCondition} / {a.returnCondition || "—"}</td>
                        <td className="px-3 py-2 font-semibold">{a.status}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {tab === "transfers" && (
            <div className="overflow-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left">
                    <th className="px-3 py-2">Transfer No</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">From</th>
                    <th className="px-3 py-2">To</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {!asset.transfers.length ? (
                    <tr><td colSpan={6} className="py-8 text-center text-ink-faint">No transfer records yet.</td></tr>
                  ) : (
                    asset.transfers.map((t) => (
                      <tr key={t.id} className="border-b border-line/60">
                        <td className="px-3 py-2 font-mono font-semibold">{t.transferNo}</td>
                        <td className="px-3 py-2">{t.transferType.replace(/_/g, " ")}</td>
                        <td className="px-3 py-2">{t.fromEmployeeName || t.fromLocationName || t.fromDepartment || "—"}</td>
                        <td className="px-3 py-2">{t.toEmployeeName || t.toLocationName || t.toDepartment || "—"}</td>
                        <td className="px-3 py-2">{t.transferDate}</td>
                        <td className="px-3 py-2 font-semibold">{t.status}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {tab === "maintenance" && (
            <div className="overflow-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left">
                    <th className="px-3 py-2">Work Order</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Problem / Service</th>
                    <th className="px-3 py-2">Technician / Vendor</th>
                    <th className="px-3 py-2">Scheduled</th>
                    <th className="px-3 py-2 text-right">Total Cost</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {!(asset.maintenances ?? []).length ? (
                    <tr><td colSpan={7} className="py-8 text-center text-ink-faint">No maintenance work orders yet.</td></tr>
                  ) : (
                    (asset.maintenances ?? []).map((m) => (
                      <tr key={m.id} className="border-b border-line/60">
                        <td className="px-3 py-2 font-mono font-semibold">{m.workOrderNo}</td>
                        <td className="px-3 py-2">{m.maintenanceType.replace(/_/g, " ")}</td>
                        <td className="px-3 py-2">{m.problemDescription}</td>
                        <td className="px-3 py-2">{m.assignedTechnician || m.serviceVendor || "—"}</td>
                        <td className="px-3 py-2">{m.scheduledDate}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmtBdt(m.totalCost)}</td>
                        <td className="px-3 py-2 font-semibold">{m.status.replace(/_/g, " ")}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {tab === "warranty" && (
            <div className="overflow-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-[#edf3fb] dark:bg-blue-950/40 border-b border-line text-left">
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Provider</th>
                    <th className="px-3 py-2">Policy No</th>
                    <th className="px-3 py-2 text-right">Coverage</th>
                    <th className="px-3 py-2">Start – Expiry</th>
                    <th className="px-3 py-2">Claim Status</th>
                  </tr>
                </thead>
                <tbody>
                  {!(asset.warranties ?? []).length ? (
                    <tr><td colSpan={6} className="py-8 text-center text-ink-faint">No warranty or insurance records yet.</td></tr>
                  ) : (
                    (asset.warranties ?? []).map((w) => (
                      <tr key={w.id} className="border-b border-line/60">
                        <td className="px-3 py-2 font-semibold">{w.recordType}</td>
                        <td className="px-3 py-2">{w.provider}</td>
                        <td className="px-3 py-2 font-mono">{w.policyNumber || "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtBdt(w.coverageAmount)}</td>
                        <td className="px-3 py-2">{w.startDate} → {w.expiryDate}</td>
                        <td className="px-3 py-2 font-semibold">{w.claimStatus}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {tab === "attachments" && (
            // Purchase invoice, warranty card, photos …
            <div className="p-4">
              <AssetAttachments entityType="ASSET" entityId={asset.id} readOnly={asset.lifecycleStatus === "DISPOSED" || asset.lifecycleStatus === "WRITTEN_OFF"} />
            </div>
          )}

          {tab === "timeline" && (
            <div className="space-y-3">
              {asset.activityLogs.map((log) => (
                <div key={log.id} className="flex items-start justify-between gap-3 rounded-lg border border-line/60 p-3 text-xs">
                  <div>
                    <span className="rounded bg-blue-50 dark:bg-blue-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                      {log.action}
                    </span>
                    <p className="mt-1 text-ink">{log.description}</p>
                  </div>
                  <div className="text-right text-[11px] text-ink-muted shrink-0">
                    <div>{log.actorName || "System"}</div>
                    <div>{new Date(log.createdAt).toLocaleString()}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-md border border-line/60 bg-canvas/40 px-3 py-2">
      <div className="text-[11px] text-ink-muted">{label}</div>
      <div className={`mt-0.5 font-semibold text-ink ${mono ? "font-mono" : ""}`}>{value}</div>
    </div>
  );
}
