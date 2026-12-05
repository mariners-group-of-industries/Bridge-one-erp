"use client";

import { Plus, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import type { OrgAccessDto, OrgOptionsDto } from "../schemas/personal-info.schema";
import { personalInfoApi } from "../services/personal-info.api";
import { Field, Panel, SaveState, Select, TABLE } from "./kit";

/**
 * Edit Profile › Personal Info › User Permission: the business units, offices
 * and warehouses this user may work with. Pick a business unit, then optionally
 * an office and a warehouse in it (each field has "All"), and add the row;
 * nothing is stored until Save.
 */

const unique = (ids: string[]) => [...new Set(ids)];
const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));
const FLAGS = [
  ["businessUnitIds", "allBusinessUnits"],
  ["officeIds", "allOffices"],
  ["warehouseIds", "allWarehouses"],
] as const;

function AllToggle({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void; label: string }) {
  return (
    <label className={cn("flex h-8 shrink-0 items-center gap-1.5 px-1 text-[13px]", disabled ? "cursor-not-allowed text-ink-faint" : "cursor-pointer text-ink")}>
      <input type="checkbox" className="size-4 accent-(--accent-strong)" checked={checked} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      All
    </label>
  );
}

interface Row {
  key: string;
  unit: string;
  office: string;
  warehouses: string;
  remove: (v: OrgAccessDto) => OrgAccessDto;
}

export function UserPermissionSection({
  employeeId,
  saved,
  options,
  onSaved,
}: {
  employeeId: string;
  saved: OrgAccessDto;
  options: OrgOptionsDto;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [value, setValue] = useState<OrgAccessDto>(saved);
  const [saving, setSaving] = useState(false);
  const dirty = FLAGS.some(([ids, all]) => value[all] !== saved[all] || (!value[all] && !sameIds(value[ids], saved[ids])));

  // ── Picker ──────────────────────────────────────────────────────────────────
  const [unit, setUnit] = useState("");
  const [unitAll, setUnitAll] = useState(false);
  const [office, setOffice] = useState("");
  const [officeAll, setOfficeAll] = useState(false);
  const [warehouse, setWarehouse] = useState("");
  const [warehouseAll, setWarehouseAll] = useState(false);

  const hasUnit = unitAll || !!unit;
  const officeChoices = unitAll ? options.offices : options.offices.filter((o) => o.businessUnitId === unit);
  const hasOffice = officeAll ? officeChoices.length > 0 : !!office;
  const officeScope = officeAll ? officeChoices.map((o) => o.id) : office ? [office] : [];
  const warehouseChoices = options.warehouses.filter((w) => officeScope.includes(w.officeId));
  const officeName = new Map(options.offices.map((o) => [o.id, o.name]));
  const unitName = new Map(options.businessUnits.map((u) => [u.id, u.name]));

  function resetPicker() {
    setUnit(""); setUnitAll(false);
    setOffice(""); setOfficeAll(false);
    setWarehouse(""); setWarehouseAll(false);
  }
  const pickUnit = (id: string) => { setUnit(id); setOffice(""); setOfficeAll(false); setWarehouse(""); setWarehouseAll(false); };
  const pickUnitAll = (on: boolean) => { setUnitAll(on); setUnit(""); setOffice(""); setOfficeAll(false); setWarehouse(""); setWarehouseAll(false); };
  const pickOffice = (id: string) => { setOffice(id); setWarehouse(""); setWarehouseAll(false); };
  const pickOfficeAll = (on: boolean) => { setOfficeAll(on); setOffice(""); setWarehouse(""); setWarehouseAll(false); };
  const pickWarehouseAll = (on: boolean) => { setWarehouseAll(on); setWarehouse(""); };

  function add() {
    if (!hasUnit) return;
    const next = { ...value };
    // "All" in every field above (and this one) is the open-ended grant that also covers new ones.
    if (unitAll) next.allBusinessUnits = true;
    next.businessUnitIds = unique([...next.businessUnitIds, ...(unitAll ? options.businessUnits.map((u) => u.id) : [unit])]);
    if (hasOffice) {
      if (unitAll && officeAll) next.allOffices = true;
      next.officeIds = unique([...next.officeIds, ...officeScope]);
    }
    if (warehouseAll || warehouse) {
      if (unitAll && officeAll && warehouseAll) next.allWarehouses = true;
      next.warehouseIds = unique([...next.warehouseIds, ...(warehouseAll ? warehouseChoices.map((w) => w.id) : [warehouse])]);
    }
    setValue(next);
    resetPicker();
  }

  async function save() {
    setSaving(true);
    try {
      await personalInfoApi.updateOrgAccess(employeeId, value);
      toast.success("User permissions saved.");
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  // ── Table: one row per office (with its warehouses), or per unit without offices ──
  const grantedUnits = value.allBusinessUnits ? options.businessUnits.map((u) => u.id) : value.businessUnitIds;
  const grantedOffices = value.allOffices ? options.offices.map((o) => o.id) : value.officeIds;
  const grantedWarehouses = value.allWarehouses ? options.warehouses.map((w) => w.id) : value.warehouseIds;
  const warehouseOffice = new Map(options.warehouses.map((w) => [w.id, w.officeId]));
  const officeUnit = new Map(options.offices.map((o) => [o.id, o.businessUnitId]));
  const officeSet = new Set([...grantedOffices, ...grantedWarehouses.flatMap((id) => warehouseOffice.get(id) ?? [])]);
  const unitSet = new Set([...grantedUnits, ...[...officeSet].flatMap((id) => officeUnit.get(id) ?? [])]);

  const rows: Row[] = [];
  const everything = value.allBusinessUnits && value.allOffices && value.allWarehouses;
  if (everything) {
    rows.push({
      key: "all",
      unit: `All Business Units (${options.businessUnits.length})`,
      office: `All Offices (${options.offices.length})`,
      warehouses: `All Warehouses (${options.warehouses.length})`,
      remove: () => ({ businessUnitIds: [], officeIds: [], warehouseIds: [], allBusinessUnits: false, allOffices: false, allWarehouses: false }),
    });
  } else {
    for (const u of options.businessUnits.filter((bu) => unitSet.has(bu.id))) {
      const unitOffices = options.offices.filter((o) => o.businessUnitId === u.id && officeSet.has(o.id));
      if (unitOffices.length === 0) {
        rows.push({
          key: u.id, unit: u.name, office: "—", warehouses: "—",
          remove: (v) => ({ ...v, allBusinessUnits: false, businessUnitIds: v.businessUnitIds.filter((id) => id !== u.id) }),
        });
        continue;
      }
      for (const o of unitOffices) {
        const all = options.warehouses.filter((w) => w.officeId === o.id);
        const granted = all.filter((w) => grantedWarehouses.includes(w.id));
        const ids = new Set(all.map((w) => w.id));
        rows.push({
          key: o.id,
          unit: u.name,
          office: o.name,
          warehouses: granted.length === 0 ? "—" : granted.length === all.length && all.length > 1 ? `All (${granted.map((w) => w.name).join(", ")})` : granted.map((w) => w.name).join(", "),
          remove: (v) => {
            const officeIds = v.officeIds.filter((id) => id !== o.id);
            // The unit goes too once none of its offices is left.
            const unitStays = officeIds.some((id) => officeUnit.get(id) === u.id);
            return {
              ...v,
              officeIds,
              warehouseIds: v.warehouseIds.filter((id) => !ids.has(id)),
              businessUnitIds: unitStays ? v.businessUnitIds : v.businessUnitIds.filter((id) => id !== u.id),
              allBusinessUnits: unitStays && v.allBusinessUnits,
              allOffices: false,
              allWarehouses: v.allWarehouses && granted.length === 0,
            };
          },
        });
      }
    }
  }

  const allNotes = [
    value.allBusinessUnits && "business units",
    value.allOffices && "offices",
    value.allWarehouses && "warehouses",
  ].filter(Boolean);

  return (
    <Panel
      title="User Permission"
      description="Business units, offices and warehouses this user may work with. Choose them (or All), click Add, then save."
      footer={
        <>
          <SaveState dirty={dirty} />
          <Button variant="secondary" disabled={!dirty} onClick={() => setValue(saved)}>
            Cancel
          </Button>
          <Button variant="accent" loading={saving} disabled={!dirty} onClick={() => void save()}>
            {!saving && <Save />} Save User Permission
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 lg:grid-cols-[1fr_1fr_1fr_auto] lg:items-end">
          <Field label="Business Unit">
            {(id) => (
              <div className="flex items-center gap-2">
                <Select
                  id={id}
                  value={unit}
                  disabled={unitAll || options.businessUnits.length === 0}
                  placeholder={unitAll ? "All business units" : "Select business unit…"}
                  options={options.businessUnits.map((u) => ({ value: u.id, label: u.name }))}
                  onChange={(e) => pickUnit(e.target.value)}
                />
                <AllToggle label="All business units" checked={unitAll} disabled={options.businessUnits.length === 0} onChange={pickUnitAll} />
              </div>
            )}
          </Field>
          <Field label="Office">
            {(id) => (
              <div className="flex items-center gap-2">
                <Select
                  id={id}
                  value={office}
                  disabled={!hasUnit || officeAll || officeChoices.length === 0}
                  placeholder={officeAll ? "All offices" : !hasUnit ? "Choose a business unit first" : officeChoices.length === 0 ? "No offices" : "Select office…"}
                  options={officeChoices.map((o) => ({ value: o.id, label: unitAll ? `${o.name} (${unitName.get(o.businessUnitId) ?? "—"})` : o.name }))}
                  onChange={(e) => pickOffice(e.target.value)}
                />
                <AllToggle label="All offices" checked={officeAll} disabled={!hasUnit || officeChoices.length === 0} onChange={pickOfficeAll} />
              </div>
            )}
          </Field>
          <Field label="Warehouse">
            {(id) => (
              <div className="flex items-center gap-2">
                <Select
                  id={id}
                  value={warehouse}
                  disabled={!hasOffice || warehouseAll || warehouseChoices.length === 0}
                  placeholder={warehouseAll ? "All warehouses" : !hasOffice ? "Choose an office first" : warehouseChoices.length === 0 ? "No warehouses" : "Select warehouse…"}
                  options={warehouseChoices.map((w) => ({ value: w.id, label: officeAll ? `${w.name} (${officeName.get(w.officeId) ?? "—"})` : w.name }))}
                  onChange={(e) => setWarehouse(e.target.value)}
                />
                <AllToggle label="All warehouses" checked={warehouseAll} disabled={!hasOffice || warehouseChoices.length === 0} onChange={pickWarehouseAll} />
              </div>
            )}
          </Field>
          <Button variant="accent-soft" disabled={!hasUnit} onClick={add}>
            <Plus /> Add
          </Button>
        </div>

        {allNotes.length > 0 && (
          <p className="text-xs text-ink-muted">
            All {allNotes.join(", ")}: new ones created later are included automatically.
          </p>
        )}

        <div className={TABLE.wrap}>
          <table className={TABLE.table}>
            <thead className={TABLE.head}>
              <tr>
                <th scope="col" className={`${TABLE.th} w-12 text-right`}>SL</th>
                <th scope="col" className={TABLE.th}>Business Unit</th>
                <th scope="col" className={TABLE.th}>Office</th>
                <th scope="col" className={TABLE.th}>Warehouse</th>
                <th scope="col" className={`${TABLE.th} w-16 text-center`}>Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-sm text-ink-faint">
                    No user permissions yet. Choose a business unit (and office, warehouse), then click Add.
                  </td>
                </tr>
              )}
              {rows.map((r, i) => (
                <tr key={r.key} className={TABLE.row}>
                  <td className={`${TABLE.td} text-right text-ink-faint tabular-nums`}>{i + 1}</td>
                  <td className={`${TABLE.td} font-medium`}>{r.unit}</td>
                  <td className={TABLE.td}>{r.office}</td>
                  <td className={`${TABLE.td} text-ink-muted`}>{r.warehouses}</td>
                  <td className={`${TABLE.td} text-center`}>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-7 hover:text-danger"
                      aria-label={`Remove ${r.unit}${r.office !== "—" ? ` / ${r.office}` : ""}`}
                      title="Remove"
                      onClick={() => setValue(r.remove(value))}
                    >
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  );
}
