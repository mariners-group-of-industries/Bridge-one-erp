"use client";

import { Check, Eye, Gift, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { apiRequest, errorMessage } from "@/lib/api/client";
import { resolveBreadcrumbs } from "@/lib/navigation/registry";
import { Checkbox, EmptyBlock, Field, FormGrid, Input, Notice, Select, TABLE } from "@/features/configuration/entity-master-data/employee/components/kit";
import { ApplicationStatusBadge, Grid } from "../../self-service/leave-movement/components/shared";
import { hrmPaths } from "../../paths";
import { FilterBar, FilterField, OfficeSelect, formatDate, formatMoney, useHrOptions } from "../../shared/hr-ui";
import type { PolicyRecordRow } from "../../governance/policy-fields";
import { APPROVAL_STATUSES, type BonusAdviceRow, type BonusRunRow } from "../types";

const td = TABLE.td;
const num = `${TABLE.td} text-right tabular-nums`;

export function BonusView() {
  const [status, setStatus] = useState("");
  const [applied, setApplied] = useState("");
  const [creating, setCreating] = useState(false);
  const query = applied ? `?status=${applied}` : "";
  const runs = useResource(`hrm-bonus-runs${query}`, () => apiRequest<BonusRunRow[]>(`/api/hrm/bonus${query}`));

  return (
    <PageContainer full>
      <PageHead
        title="Bonus"
        subtitle="Bonuses are a percentage of each eligible employee's gross or basic salary (HR Governance › Bonus policy), and are paid once approved."
        breadcrumbs={resolveBreadcrumbs(hrmPaths.bonus).slice(1)}
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" className="size-3.5" />
            Create
          </Button>
        }
      />
      <section className="rounded border border-line bg-surface shadow-xs">
        <div className="border-b border-line px-4 py-2.5 text-sm font-semibold text-ink">Bonus Generate</div>
        <div className="flex flex-col gap-3 p-4">
          <FilterBar onSubmit={() => setApplied(status)} busy={runs.loading}>
            <FilterField label="Status">{(id) => <Select id={id} value={status} onChange={(e) => setStatus(e.target.value)} placeholder="All statuses" options={APPROVAL_STATUSES} />}</FilterField>
          </FilterBar>
          {runs.error ? (
            <ErrorState message={runs.error.message} onRetry={runs.reload} />
          ) : !runs.data ? (
            <LoadingState label="Loading bonuses…" />
          ) : runs.data.length === 0 ? (
            <EmptyBlock icon={<Gift />} title="No bonuses yet">
              Use Create to generate a bonus.
            </EmptyBlock>
          ) : (
            <RunsTable rows={runs.data} loading={runs.loading} onChanged={runs.reload} />
          )}
        </div>
      </section>
      <CreateBonusDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={() => {
          setCreating(false);
          runs.reload();
        }}
      />
    </PageContainer>
  );
}

/** One bonus's employees: the bonus advice. */
function BonusLinesDialog({ run, onClose }: { run: BonusRunRow | null; onClose: () => void }) {
  const lines = useResource(run ? `hrm-bonus-lines-${run.id}` : null, () => apiRequest<BonusAdviceRow[]>(`/api/hrm/bonus/${run!.id}`));
  return (
    <Dialog open={run !== null} title={run ? run.name : "Bonus"} size="xl" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      {run && (
        <div className="flex flex-col gap-3">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-4">
            <div><dt className="text-ink-muted">Office</dt><dd className="font-medium text-ink">{run.officeName}</dd></div>
            <div><dt className="text-ink-muted">Bonus Date</dt><dd className="font-medium text-ink tabular-nums">{formatDate(run.bonusDate)}</dd></div>
            <div><dt className="text-ink-muted">Percent</dt><dd className="font-medium text-ink tabular-nums">{run.percentOfGross}% of {run.basis}{run.proRata ? " · pro-rata" : ""}</dd></div>
            <div><dt className="text-ink-muted">Status</dt><dd><ApplicationStatusBadge status={run.status} /></dd></div>
            <div><dt className="text-ink-muted">Employees</dt><dd className="font-medium text-ink tabular-nums">{run.employeeCount}</dd></div>
            <div><dt className="text-ink-muted">Total Amount</dt><dd className="font-semibold text-ink tabular-nums">{formatMoney(run.totalAmount)}</dd></div>
            <div><dt className="text-ink-muted">Min. Service</dt><dd className="font-medium text-ink tabular-nums">{run.minServiceMonths} months</dd></div>
            <div><dt className="text-ink-muted">Created By</dt><dd className="font-medium text-ink">{run.createdByName ?? "—"}</dd></div>
            {run.policyName && <div className="col-span-2"><dt className="text-ink-muted">Bonus Policy</dt><dd className="font-medium text-ink">{run.policyName}</dd></div>}
          </dl>
          {lines.error ? (
            <ErrorState message={lines.error.message} onRetry={lines.reload} />
          ) : !lines.data ? (
            <LoadingState label="Loading employees…" />
          ) : (
            <div className="max-h-[55vh] overflow-auto">
              <Grid headers={["SL", "Employee Code", "Employee Name", "Office", "Service (months)", "Gross Salary", ...(run.basis === "Basic" ? ["Basic Salary"] : []), "Bonus Amount"]} loading={lines.loading}>
                {lines.data.map((r, i) => (
                  <tr key={r.id} className={TABLE.row}>
                    <td className={`${num} text-ink-faint`}>{i + 1}</td>
                    <td className={`${td} tabular-nums`}>{r.employeeCode}</td>
                    <td className={`${td} whitespace-nowrap`}>{r.employeeName}</td>
                    <td className={td}>{r.officeName}</td>
                    <td className={num}>{r.serviceMonths}</td>
                    <td className={num}>{formatMoney(r.grossSalary)}</td>
                    {run.basis === "Basic" && <td className={num}>{formatMoney(r.baseSalary)}</td>}
                    <td className={`${num} font-semibold`}>{formatMoney(r.amount)}</td>
                  </tr>
                ))}
              </Grid>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

function RunsTable({ rows, loading, onChanged }: { rows: BonusRunRow[]; loading: boolean; onChanged: () => void }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState<{ row: BonusRunRow; action: "reject" | "delete" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [viewing, setViewing] = useState<BonusRunRow | null>(null);

  async function act(row: BonusRunRow, action: "approve" | "reject" | "delete") {
    setBusy(true);
    try {
      await apiRequest(action === "delete" ? `/api/hrm/bonus/${row.id}` : `/api/hrm/bonus/${row.id}/${action}`, { method: action === "delete" ? "DELETE" : "POST" });
      toast.success(action === "delete" ? "Bonus deleted." : action === "approve" ? "Bonus approved." : "Bonus rejected.");
      setConfirm(null);
      onChanged();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Grid headers={["SL", "Bonus", "Office", "Bonus Date", "Percent", "Min. Service (months)", "Employees", "Total Amount", "Status", "Created By", "Action"]} loading={loading}>
        {rows.map((r, i) => (
          <tr key={r.id} className={TABLE.row}>
            <td className={`${num} text-ink-faint`}>{i + 1}</td>
            <td className={`${td} whitespace-nowrap font-medium`}>{r.name}</td>
            <td className={td}>{r.officeName}</td>
            <td className={`${td} tabular-nums`}>{formatDate(r.bonusDate)}</td>
            <td className={`${num} whitespace-nowrap`}>
              {r.percentOfGross}% of {r.basis}
              {r.proRata && <span className="block text-[11px] text-ink-faint">pro-rata</span>}
            </td>
            <td className={num}>{r.minServiceMonths}</td>
            <td className={num}>{r.employeeCount}</td>
            <td className={`${num} font-semibold`}>{formatMoney(r.totalAmount)}</td>
            <td className={td} title={r.decidedByName ? `${r.status} by ${r.decidedByName}` : undefined}>
              <ApplicationStatusBadge status={r.status} />
            </td>
            <td className={td}>{r.createdByName ?? "—"}</td>
            <td className={`${td} px-1 py-1`}>
              <div className="flex items-center justify-center gap-0.5">
                <Button variant="ghost" size="icon" className="hover:text-primary" title="View" aria-label={`View ${r.name}`} onClick={() => setViewing(r)}>
                  <Eye />
                </Button>
                {r.status === "Pending" && (
                  <>
                    <Button variant="ghost" size="icon" className="hover:text-success" title="Approve" aria-label={`Approve ${r.name}`} disabled={busy} onClick={() => void act(r, "approve")}>
                      <Check />
                    </Button>
                    <Button variant="ghost" size="icon" className="hover:text-danger" title="Reject" aria-label={`Reject ${r.name}`} disabled={busy} onClick={() => setConfirm({ row: r, action: "reject" })}>
                      <X />
                    </Button>
                  </>
                )}
                <Button variant="ghost" size="icon" className="hover:text-danger" title="Delete" aria-label={`Delete ${r.name}`} disabled={busy} onClick={() => setConfirm({ row: r, action: "delete" })}>
                  <Trash2 />
                </Button>
              </div>
            </td>
          </tr>
        ))}
      </Grid>
      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.action === "reject" ? "Reject bonus" : "Delete bonus"}
        message={
          confirm &&
          `${confirm.action === "reject" ? "Reject" : "Delete"} “${confirm.row.name}” (${formatMoney(confirm.row.totalAmount)} for ${confirm.row.employeeCount} employees)?` +
            (confirm.action === "delete" && confirm.row.status === "Approved" ? " It is already approved; it will also leave the bonus reports." : "")
        }
        confirmLabel={confirm?.action === "reject" ? "Reject" : "Delete"}
        busy={busy}
        onConfirm={() => confirm && void act(confirm.row, confirm.action)}
        onClose={() => setConfirm(null)}
      />
      <BonusLinesDialog run={viewing} onClose={() => setViewing(null)} />
    </>
  );
}

const EMPTY = { policyId: "", name: "", officeId: "", bonusDate: "", percentOfGross: "", minServiceMonths: "0", basis: "Gross", proRata: false };
type BonusForm = typeof EMPTY;

const policyText = (p: PolicyRecordRow, key: string) => {
  const value = p.data[key];
  return value == null ? "" : String(value);
};

function CreateBonusDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const toast = useToast();
  const options = useHrOptions();
  const policies = useResource(open ? "hrm-bonus-policies" : null, () => apiRequest<PolicyRecordRow[]>("/api/hrm/governance/records?tab=bonus"));
  const [form, setForm] = useState<BonusForm>(EMPTY);
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof BonusForm>(key: K) => (value: BonusForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const fromPolicy = form.policyId !== "";
  // Policies of the picked office (or every office), in force by the bonus date.
  const usable = (policies.data ?? []).filter((p) => (!p.officeId || !form.officeId || p.officeId === form.officeId) && (!form.bonusDate || !p.effectiveFrom || p.effectiveFrom <= form.bonusDate));

  function pickPolicy(id: string) {
    const p = policies.data?.find((x) => x.id === id);
    if (!p) return setForm((f) => ({ ...f, policyId: "" }));
    setForm((f) => ({
      ...f,
      policyId: p.id,
      name: f.name || policyText(p, "name"),
      officeId: p.officeId || f.officeId,
      percentOfGross: policyText(p, "percent"),
      minServiceMonths: policyText(p, "minServiceMonths") || "0",
      basis: policyText(p, "basis") === "Basic" ? "Basic" : "Gross",
      proRata: p.data.proRata === true,
    }));
  }

  async function save() {
    if (!form.name.trim() || !form.bonusDate || !(Number(form.percentOfGross) > 0)) {
      setFailure("Enter the bonus name, bonus date and a percentage above 0 (or pick a bonus policy).");
      return;
    }
    setSaving(true);
    setFailure("");
    try {
      const result = await apiRequest<{ employeeCount: number }>("/api/hrm/bonus", { method: "POST", body: JSON.stringify(form) });
      toast.success(`Bonus generated for ${result.employeeCount} employees; waiting for approval.`);
      setForm(EMPTY);
      onCreated();
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      title="Create Bonus"
      onClose={saving ? () => undefined : onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void save()}>
            Generate
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {failure && <Notice tone="error">{failure}</Notice>}
        <FormGrid cols={2}>
          <Field
            label="Bonus Policy"
            span={2}
            hint={policies.data && policies.data.length === 0 ? "No bonus policy yet: add one in HR Governance › Settings › Bonus, or enter the figures below." : "Its percent, basis, service and pro-rata are used."}
          >
            {(id) => (
              <Select
                id={id}
                value={form.policyId}
                onChange={(e) => pickPolicy(e.target.value)}
                placeholder={policies.loading && !policies.data ? "Loading policies…" : "None: enter the figures below"}
                options={usable.map((p) => ({ value: p.id, label: `${policyText(p, "name")} · ${policyText(p, "percent")}% of ${policyText(p, "basis") || "Gross"}${p.officeName ? ` · ${p.officeName}` : ""}` }))}
              />
            )}
          </Field>
          <Field label="Bonus Name" required span={2}>
            {(id) => <Input id={id} value={form.name} maxLength={100} placeholder="e.g. Eid-ul-Fitr Bonus 2026" onChange={(e) => set("name")(e.target.value)} />}
          </Field>
          <Field label="Office" hint="Leave empty for all offices.">
            {(id) => <OfficeSelect id={id} options={options.data} value={form.officeId} onChange={(v) => setForm((f) => ({ ...f, officeId: v, policyId: "" }))} />}
          </Field>
          <Field label="Bonus Date" required>
            {(id) => <Input id={id} type="date" value={form.bonusDate} onChange={(e) => set("bonusDate")(e.target.value)} />}
          </Field>
          <Field label="Percent" required>
            {(id) => <Input id={id} type="number" min="0" step="0.01" value={form.percentOfGross} disabled={fromPolicy} onChange={(e) => set("percentOfGross")(e.target.value)} className="text-right" />}
          </Field>
          <Field label="Basis">
            {(id) => <Select id={id} value={form.basis} disabled={fromPolicy} placeholder={false} onChange={(e) => set("basis")(e.target.value)} options={[{ value: "Gross", label: "Gross salary" }, { value: "Basic", label: "Basic salary" }]} />}
          </Field>
          <Field label="Min. Service (months)" hint="Months served by the bonus date.">
            {(id) => <Input id={id} type="number" min="0" step="1" value={form.minServiceMonths} disabled={fromPolicy} onChange={(e) => set("minServiceMonths")(e.target.value)} className="text-right" />}
          </Field>
          <Field label="Pro-rata" hint="Under 12 months of service gets months ÷ 12 of the bonus.">
            <Checkbox label="Pro-rata for shorter service" checked={form.proRata} disabled={fromPolicy} onChange={(e) => set("proRata")(e.target.checked)} className="min-h-8" />
          </Field>
        </FormGrid>
      </div>
    </Dialog>
  );
}
