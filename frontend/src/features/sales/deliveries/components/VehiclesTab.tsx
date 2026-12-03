"use client";

import { Eye, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { SelectField } from "@/components/ui/form-field";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { EmptyState } from "@/features/sales/components/EmptyState";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { fetchSalesLookups } from "../../masters/services/masters.api";
import { paths } from "../../paths";
import type { VehicleRow } from "../schemas/vehicle.schema";
import { deleteVehicle, fetchVehicleRows } from "../services/delivery.api";
import { VehicleDialog } from "./DeliveryVehicle";

const SALES_SETUP = "/configuration/sales-config/sales-setup";
const text = (value: string | null | undefined) => value || "—";
const day = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * Vehicles (Sales Delivery): every vehicle in use, who added it and when.
 * Adding needs Create, editing Edit and deleting Delete on Sales Delivery (or Sales Setup).
 */
export function VehiclesTab({ search }: { search: string }) {
  const toast = useToast();
  const delivery = useFeaturePermissions(paths.deliveries);
  const setup = useFeaturePermissions(SALES_SETUP);
  const canAdd = delivery.create || setup.create;
  const canEdit = delivery.edit || setup.edit;
  const canDelete = delivery.delete || setup.delete;
  const lookups = useResource("sales-lookups", fetchSalesLookups);
  const units = lookups.data?.businessUnits ?? [];
  const [unitId, setUnitId] = useState("");
  const list = useResource(`vehicles:list:${unitId}`, () => fetchVehicleRows(unitId || undefined));
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<VehicleRow | null>(null);
  const [editing, setEditing] = useState<VehicleRow | null>(null);
  const [deleting, setDeleting] = useState<VehicleRow | null>(null);
  const [busy, setBusy] = useState(false);
  // A new vehicle goes into the picked unit, or the only one.
  const addUnit = unitId || (units.length === 1 ? units[0].id : "");

  const q = search.toLowerCase();
  const rows = (list.data ?? []).filter(
    (v) => !q || [v.vehicleNumber, v.vehicleName, v.vehicleSize, v.chassisNumber, v.serviceProvider, v.driverEmployeeName, v.driverName, v.createdByName].some((s) => s?.toLowerCase().includes(q)),
  );

  async function remove() {
    if (!deleting) return;
    setBusy(true);
    try {
      await deleteVehicle(deleting.id);
      toast.success(`Vehicle ${deleting.vehicleNumber} deleted.`);
      setDeleting(null);
      list.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<VehicleRow>[] = [
    { id: "sl", header: "SL", cell: (_row, index) => <span className="tabular-nums text-ink-faint">{index + 1}</span>, className: "w-10" },
    { id: "number", header: "Vehicle Number", cell: (v) => <span className="font-semibold text-ink">{v.vehicleNumber}</span>, sortValue: (v) => v.vehicleNumber },
    { id: "name", header: "Vehicle Name", cell: (v) => text(v.vehicleName), sortValue: (v) => v.vehicleName ?? "" },
    { id: "size", header: "Size", cell: (v) => text(v.vehicleSize), hideBelow: "md" },
    { id: "provider", header: "Service Provider", cell: (v) => text(v.serviceProvider), hideBelow: "lg" },
    { id: "driver", header: "Driver", cell: (v) => text(v.driverEmployeeName ?? v.driverName), sortValue: (v) => v.driverEmployeeName ?? v.driverName ?? "" },
    {
      id: "type",
      header: "Type",
      cell: (v) => (
        <span className="flex gap-1">
          {v.isRent && <Badge variant="warning">Rent</Badge>}
          {v.isCargo && <Badge variant="primary">Cargo</Badge>}
          {!v.isRent && !v.isCargo && "—"}
        </span>
      ),
      hideBelow: "md",
    },
    { id: "deliveries", header: "Deliveries", cell: (v) => <span className="tabular-nums">{v.deliveryCount}</span>, sortValue: (v) => v.deliveryCount, className: "text-right" },
    { id: "createdBy", header: "Created By", cell: (v) => text(v.createdByName), sortValue: (v) => v.createdByName ?? "" },
    { id: "createdAt", header: "Created", cell: (v) => <span className="tabular-nums">{day(v.createdAt)}</span>, sortValue: (v) => v.createdAt, className: "whitespace-nowrap" },
    {
      id: "action",
      header: "Action",
      cell: (v) => (
        <span className="flex items-center gap-0.5">
          <Button variant="ghost" size="icon" aria-label={`View ${v.vehicleNumber}`} title="View" onClick={() => setViewing(v)}>
            <Eye />
          </Button>
          {canEdit && (
            <Button variant="ghost" size="icon" aria-label={`Edit ${v.vehicleNumber}`} title="Edit" onClick={() => setEditing(v)}>
              <Pencil />
            </Button>
          )}
          {canDelete && (
            <Button variant="ghost" size="icon" aria-label={`Delete ${v.vehicleNumber}`} title="Delete" className="hover:text-danger" onClick={() => setDeleting(v)}>
              <Trash2 />
            </Button>
          )}
        </span>
      ),
      className: "w-28",
    },
  ];

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex flex-wrap items-end gap-3">
        {units.length > 1 && (
          <SelectField label="Business unit" className="w-56" value={unitId} onChange={(e) => setUnitId(e.target.value)} options={[{ value: "", label: "All business units" }, ...units.map((u) => ({ value: u.id, label: u.name }))]} />
        )}
        <span className="text-xs text-ink-muted">{list.data ? `${rows.length} vehicle${rows.length === 1 ? "" : "s"}` : ""}</span>
        {canAdd && (
          <Button
            variant="primary"
            className="ml-auto"
            disabled={!addUnit}
            title={addUnit ? "Add a vehicle" : "Pick the business unit first"}
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden="true" /> Vehicle
          </Button>
        )}
      </div>
      {list.error ? (
        <ErrorState message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingState />
      ) : (
        <DataTable
          sheet
          rows={rows}
          columns={columns}
          getRowId={(v) => v.id}
          getRowLabel={(v) => v.vehicleNumber}
          emptyState={<EmptyState title="No vehicles">{search ? "No vehicle matches the search." : "Add one with + Vehicle."}</EmptyState>}
        />
      )}

      {adding && addUnit && (
        <VehicleDialog
          businessUnitId={addUnit}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            list.reload();
          }}
        />
      )}
      {editing && (
        <VehicleDialog
          businessUnitId={editing.businessUnitId}
          vehicle={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload();
          }}
        />
      )}
      {viewing && <VehicleDetail vehicle={viewing} onClose={() => setViewing(null)} />}
      <ConfirmDialog
        open={deleting !== null}
        title={`Delete vehicle ${deleting?.vehicleNumber ?? ""}?`}
        message={
          deleting?.deliveryCount
            ? `It leaves the vehicle list and pickers. Its ${deleting.deliveryCount} past deliver${deleting.deliveryCount === 1 ? "y keeps" : "ies keep"} it.`
            : "It leaves the vehicle list and pickers."
        }
        confirmLabel="Delete"
        busy={busy}
        onConfirm={remove}
        onClose={() => setDeleting(null)}
      />
    </div>
  );
}

function VehicleDetail({ vehicle: v, onClose }: { vehicle: VehicleRow; onClose: () => void }) {
  const info: [string, string | null][] = [
    ["Vehicle Number", v.vehicleNumber],
    ["Vehicle Name", v.vehicleName],
    ["Vehicle Size", v.vehicleSize],
    ["Chassis Number", v.chassisNumber],
    ["Service Provider", v.serviceProvider],
    ["Contact Number", v.contactNumber],
    ["Rent / Cargo", [v.isRent && "Rent", v.isCargo && "Cargo"].filter(Boolean).join(", ") || null],
    ["Driver", v.driverEmployeeName ?? v.driverName],
    ["Driver Contact", v.driverContact],
    ["Security Code", v.securityCode],
    ["Created By", v.createdByName],
    ["Created", day(v.createdAt)],
  ];
  return (
    <Dialog open size="lg" title={`Vehicle ${v.vehicleNumber}`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div className="flex flex-col gap-4">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] sm:grid-cols-3">
          {info.map(([label, value]) => (
            <div key={label} className="flex flex-col">
              <dt className="text-xs font-medium text-ink-muted">{label}</dt>
              <dd className="text-ink">{text(value)}</dd>
            </div>
          ))}
        </dl>
        {v.compartments.length > 0 && (
          <div className="overflow-x-auto rounded border border-line">
            <table className="w-full text-[13px]">
              <thead className="bg-canvas text-xs text-ink-muted">
                <tr>
                  <th className="px-2.5 py-2 text-left font-semibold">No</th>
                  <th className="px-2.5 py-2 text-left font-semibold">Type</th>
                  <th className="px-2.5 py-2 text-left font-semibold">Name</th>
                  <th className="px-2.5 py-2 text-right font-semibold">Capacity</th>
                </tr>
              </thead>
              <tbody>
                {v.compartments.map((c) => (
                  <tr key={c.compartmentNo} className="border-t border-line">
                    <td className="px-2.5 py-1.5 tabular-nums">{c.compartmentNo}</td>
                    <td className="px-2.5 py-1.5">{c.compartmentType}</td>
                    <td className="px-2.5 py-1.5">{c.compartmentName}</td>
                    <td className="px-2.5 py-1.5 text-right tabular-nums">
                      {c.capacity} {c.uom}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Dialog>
  );
}
