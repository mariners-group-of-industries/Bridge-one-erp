"use client";

import { useSearchParams } from "next/navigation";

import { Check, ClipboardCheck, X } from "lucide-react";
import { useState } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { apiRequest, errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { resolveBreadcrumbs } from "@/lib/navigation/registry";
import { EmptyBlock, Input, Select, TABLE } from "@/features/configuration/entity-master-data/employee/components/kit";
import type { EmployeeOption } from "../../self-service/leave-movement/schemas/leave-movement.schema";
import { EmployeeField, Grid } from "../../self-service/leave-movement/components/shared";
import { hrmPaths } from "../../paths";
import { FilterBar, FilterField, OfficeSelect, useHrOptions } from "../../shared/hr-ui";
import { PolicyRecordsPanel } from "./PolicyRecordsPanel";
import { PENDING_KINDS, POLICY_TABS, type PendingKind, type PendingList, type PolicyTab } from "../types";

// ─── Settings / Policies ──────────────────────────────────────────────────────

/**
 * Employee Assign is not edited here. Its saved records stay in force (payroll
 * still reads an employee's assigned calendar and holiday group from them).
 */
const TABS = POLICY_TABS.filter((t) => t.id !== "employee-assign");

const EMPTY_FILTER = { officeId: "", fromDate: "", toDate: "" };

/** First and last day of the current month, as yyyy-mm-dd. */
function currentMonth() {
  const now = new Date();
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { fromDate: iso(new Date(now.getFullYear(), now.getMonth(), 1)), toDate: iso(new Date(now.getFullYear(), now.getMonth() + 1, 0)) };
}

export function PolicySettingsView() {
  const options = useHrOptions();
  const [tab, setTab] = useState<PolicyTab>("attendance-process");
  const [filter, setFilter] = useState(() => ({ ...EMPTY_FILTER, ...currentMonth() }));
  const [employee, setEmployee] = useState<EmployeeOption | null>(null);
  const [applied, setApplied] = useState<Record<string, string>>(() => currentMonth());
  const set = (key: keyof typeof EMPTY_FILTER) => (value: string) => setFilter((f) => ({ ...f, [key]: value }));

  return (
    <PageContainer full>
      <h1 className="sr-only">Settings / Policies</h1>
      <Tabs tabs={TABS} value={tab} onChange={setTab} label="HR settings and policies" variant="folder">
        <div className="mt-2.5 flex flex-col gap-3">
          <FilterBar
            buttonLabel="Apply"
            icon={false}
            className="flex flex-wrap items-end gap-3 rounded-md border border-line bg-surface px-5 pt-5 pb-7 shadow-xs sm:px-9"
            onSubmit={() => setApplied(Object.fromEntries(Object.entries({ ...filter, employeeId: employee?.id ?? "" }).filter(([, v]) => v)))}
          >
            <FilterField label="Office" width="w-60" required>
              {(id) => <OfficeSelect id={id} options={options.data} value={filter.officeId} onChange={set("officeId")} allLabel="Office" />}
            </FilterField>
            <FilterField label="From Date" width="w-60" required>
              {(id) => <Input id={id} type="date" required value={filter.fromDate} onChange={(e) => set("fromDate")(e.target.value)} />}
            </FilterField>
            <FilterField label="To Date" width="w-60" required>
              {(id) => <Input id={id} type="date" required value={filter.toDate} min={filter.fromDate || undefined} onChange={(e) => set("toDate")(e.target.value)} />}
            </FilterField>
            <FilterField label="Employee" width="w-60" required>
              {(id) => <EmployeeField id={id} options={{ canManage: true, self: null }} value={employee} onChange={setEmployee} placeholder="All" />}
            </FilterField>
          </FilterBar>

          <PolicyRecordsPanel key={tab} tab={tab} label={TABS.find((t) => t.id === tab)!.label} filter={applied} options={options.data} />
        </div>
      </Tabs>
    </PageContainer>
  );
}

// ─── Pending approval ─────────────────────────────────────────────────────────

export function PendingApprovalView() {
  const toast = useToast();
  // ?kind=attendance (from Multilayer Approval) opens that list.
  const requested = useSearchParams().get("kind");
  const initialKind: PendingKind = PENDING_KINDS.find((k) => k.id === requested)?.id ?? "leave";
  const [kind, setKind] = useState<PendingKind>(initialKind);
  const [applied, setApplied] = useState<PendingKind>(initialKind);
  const list = useResource(`hrm-pending?${applied}`, () => apiRequest<PendingList>(`/api/hrm/governance/pending?kind=${applied}`));
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const label = PENDING_KINDS.find((k) => k.id === applied)!.label.toLowerCase();

  async function decide(id: string, decision: "approve" | "reject") {
    setBusy(true);
    try {
      await apiRequest(`/api/hrm/governance/pending/${applied}/${id}/${decision}`, { method: "POST" });
      toast.success(decision === "approve" ? "Approved." : "Rejected.");
      setRejecting(null);
      list.reload();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageContainer full>
      <PageHead title="Pending Approval" subtitle="Applications waiting for HR's decision." breadcrumbs={resolveBreadcrumbs(hrmPaths.pendingApproval).slice(1)} />
      <div className="flex flex-col gap-3">
        <FilterBar onSubmit={() => setApplied(kind)} busy={list.loading}>
          <FilterField label="View By">
            {(id) => <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as PendingKind)} placeholder={false} options={PENDING_KINDS.map((k) => ({ value: k.id, label: k.label }))} />}
          </FilterField>
        </FilterBar>
        <section className="rounded border border-line bg-surface p-4 shadow-xs">
          {list.error ? (
            <ErrorState message={list.error.message} onRetry={list.reload} />
          ) : !list.data ? (
            <LoadingState />
          ) : list.data.rows.length === 0 ? (
            <EmptyBlock icon={<ClipboardCheck />} title={`No pending ${label} applications`} />
          ) : (
            <Grid headers={["SL", ...list.data.columns.map((c) => c.label), "Action"]} loading={list.loading}>
              {list.data.rows.map((row, i) => (
                <tr key={row.id} className={TABLE.row}>
                  <td className={`${TABLE.td} text-right text-ink-faint tabular-nums`}>{i + 1}</td>
                  {list.data!.columns.map((c) => (
                    <td key={c.key} className={cn(TABLE.td, c.align === "right" ? "text-right tabular-nums" : c.key === "reason" ? "max-w-72 whitespace-normal" : "whitespace-nowrap")}>
                      {row[c.key]}
                    </td>
                  ))}
                  <td className={`${TABLE.td} px-1 py-1`}>
                    <div className="flex items-center justify-center gap-0.5">
                      <Button variant="ghost" size="icon" className="hover:text-success" title="Approve" aria-label="Approve" disabled={busy} onClick={() => void decide(row.id, "approve")}>
                        <Check />
                      </Button>
                      <Button variant="ghost" size="icon" className="hover:text-danger" title="Reject" aria-label="Reject" disabled={busy} onClick={() => setRejecting(row.id)}>
                        <X />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </Grid>
          )}
        </section>
      </div>
      <ConfirmDialog
        open={rejecting !== null}
        title="Reject application"
        message={`Reject this ${label} application?`}
        confirmLabel="Reject"
        busy={busy}
        onConfirm={() => rejecting && void decide(rejecting, "reject")}
        onClose={() => setRejecting(null)}
      />
    </PageContainer>
  );
}
