"use client";

import { ArrowLeft, Check, Lock } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { BusinessUnitField } from "@/components/ui/business-unit-field";
import { Button, buttonClasses } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/form-field";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/ui/section";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { useFeaturePermissions } from "@/lib/permissions/useFeaturePermissions";
import { salesConfigPaths } from "@/features/configuration/sales-config/paths";
import type { BranchConfig, BranchFeature, LayerRoleRow } from "../lib/branch-features";
import { configuration } from "../navigation";
import { rtmPaths } from "../paths";
import { rtmApi } from "../services/rtm.api";

type Tab = "territory" | "features";
type RoleFlag = "isCustomer" | "isLast" | "isSecondLast" | "isSrLevel" | "isManpower";
const ROLE_COLUMNS: { flag: RoleFlag; label: string; hint: string }[] = [
  { flag: "isCustomer", label: "Is Customer", hint: "Distributors / customers are attached to this layer's nodes." },
  { flag: "isLast", label: "Is Last", hint: "The deepest layer, where outlets sit (Market)." },
  { flag: "isSecondLast", label: "Is Second Last", hint: "The layer just above the last one (Route)." },
  { flag: "isSrLevel", label: "Is SR Level", hint: "Sales reps are assigned at this layer." },
  { flag: "isManpower", label: "Is Manpower", hint: "People (NSM, DSM, TSM, SR …) can be assigned at this layer." },
];

/**
 * RTM › Configuration › Branch Config (Managerium): Territory Config (what each
 * Sales Setup layer is for) and Branch Features (the business unit's switches).
 */
export function BranchConfigView() {
  const [unit, setUnit] = useState<string | undefined>();
  const [tab, setTab] = useState<Tab>("territory");
  const data = useResource(`rtm-branch-config:${unit ?? ""}`, () => rtmApi.get<BranchConfig>("configuration/branch", { businessUnitId: unit }));
  return (
    <PageContainer full>
      <PageHead
        title={
          <span className="flex items-center gap-2">
            <Link href={rtmPaths.configuration} aria-label="Back to Configuration" title="Back" className={buttonClasses("ghost", "icon")}>
              <ArrowLeft />
            </Link>
            Branch Config
          </span>
        }
        subtitle="What each sales layer is for, and the branch's RTM switches."
        breadcrumbs={[{ label: configuration.label, href: rtmPaths.configuration }]}
      />
      {data.error ? (
        <ErrorState message={data.error.message} onRetry={data.reload} />
      ) : !data.data ? (
        <LoadingState />
      ) : (
        <div className="flex flex-col gap-3">
          {data.data.businessUnits.length > 1 && <BusinessUnitField units={data.data.businessUnits} value={data.data.businessUnitId} onChange={setUnit} className="w-full max-w-sm" />}
          <Tabs
            label="Branch config"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: "territory", label: "Territory Config" },
              { id: "features", label: "Branch Features" },
            ]}
          >
            {/* Keyed by unit, so another unit starts from its own saved values. */}
            {tab === "territory" ? (
              <TerritoryConfig key={data.data.businessUnitId} data={data.data} onSaved={data.reload} />
            ) : (
              <BranchFeatures key={data.data.businessUnitId} data={data.data} onSaved={data.reload} />
            )}
          </Tabs>
        </div>
      )}
    </PageContainer>
  );
}

function TerritoryConfig({ data, onSaved }: { data: BranchConfig; onSaved: () => void }) {
  const can = useFeaturePermissions(rtmPaths.configuration);
  const toast = useToast();
  const [rows, setRows] = useState<LayerRoleRow[]>(data.layers);
  const [saving, setSaving] = useState(false);
  const editable = !data.locked && can.edit;
  const changed = rows.some((r, i) => ROLE_COLUMNS.some(({ flag }) => r[flag] !== data.layers[i][flag]));

  if (!data.layers.length)
    return (
      <Card>
        <EmptyState title="No sales layers yet">
          Create the layers (National, Region … Market) in{" "}
          <Link href={salesConfigPaths.salesSetup} className="font-medium text-accent-strong hover:underline">
            Configuration › Sales Setup
          </Link>{" "}
          first; then mark what each is for here.
        </EmptyState>
      </Card>
    );

  const toggle = (index: number, flag: RoleFlag) =>
    setRows((rs) =>
      rs.map((r, i) => {
        // One layer each for Customer, Last, Second Last and SR Level; Manpower can be many.
        if (flag === "isManpower") return i === index ? { ...r, isManpower: !r.isManpower } : r;
        return { ...r, [flag]: i === index };
      }),
    );

  const save = async () => {
    setSaving(true);
    try {
      await rtmApi.put("configuration/branch/layers", { businessUnitId: data.businessUnitId, layers: rows.map(({ id, isCustomer, isLast, isSecondLast, isSrLevel, isManpower }) => ({ id, isCustomer, isLast, isSecondLast, isSrLevel, isManpower })) });
      toast.success("Territory config saved.");
      onSaved();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const th = "px-3 py-2 text-xs font-semibold whitespace-nowrap text-ink-muted";
  return (
    <div className="flex flex-col gap-3">
      {data.locked && (
        <p className="flex items-center gap-2 rounded border border-warning/40 bg-warning/10 px-4 py-3 text-[13px] text-ink">
          <Lock aria-hidden="true" className="size-4 shrink-0 text-warning" />
          Layer setup is locked because sales territories already exist for this branch.
        </p>
      )}
      {data.layers.some((l) => l.derived) && (
        <p className="text-xs text-ink-muted">Not saved yet: the roles below are worked out from the layers (deepest = Last, the one above = Second Last, Base Point = SR Level, layers down to it = Manpower).</p>
      )}
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[860px] border-collapse">
          <thead className="bg-canvas">
            <tr className="border-b border-line">
              <th className={cn(th, "w-14 text-center")}>SL</th>
              <th className={cn(th, "text-left")}>Territory Level</th>
              <th className={cn(th, "text-left")}>Short Code</th>
              {ROLE_COLUMNS.map((c) => (
                <th key={c.flag} className={cn(th, "text-center")} title={c.hint}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} className="border-b border-line last:border-b-0">
                <td className="px-3 py-1.5 text-center text-[13px] tabular-nums text-ink-muted">{i + 1}</td>
                <td className="px-3 py-1.5 text-[13px] font-medium text-ink">{r.name}</td>
                <td className="px-3 py-1.5 font-mono text-xs font-semibold">{r.code}</td>
                {ROLE_COLUMNS.map(({ flag, label }) => (
                  <td key={flag} className="px-3 py-1 text-center text-[13px]">
                    {editable ? (
                      <label className="inline-flex size-8 cursor-pointer items-center justify-center">
                        <Checkbox tone="accent" aria-label={`${r.name}: ${label}`} checked={r[flag]} onChange={() => toggle(i, flag)} />
                      </label>
                    ) : (
                      <span className={r[flag] ? "font-semibold text-ink" : "text-ink-muted"}>{r[flag] ? "Yes" : "No"}</span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {editable && (
        <div className="flex justify-end">
          <Button variant="primary" loading={saving} disabled={!changed && !data.layers.some((l) => l.derived)} onClick={save}>
            {!saving && <Check />} Save
          </Button>
        </div>
      )}
    </div>
  );
}

function BranchFeatures({ data, onSaved }: { data: BranchConfig; onSaved: () => void }) {
  const can = useFeaturePermissions(rtmPaths.configuration);
  const toast = useToast();
  const [on, setOn] = useState<Record<BranchFeature, boolean>>(() => Object.fromEntries(data.features.map((f) => [f.feature, f.on])) as Record<BranchFeature, boolean>);
  const [saving, setSaving] = useState(false);
  const changed = data.features.filter((f) => on[f.feature] !== f.on);

  const save = async () => {
    setSaving(true);
    try {
      await rtmApi.put("configuration/branch/features", { businessUnitId: data.businessUnitId, features: on });
      toast.success("Branch features saved.");
      onSaved();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <ul className="divide-y divide-line">
          {data.features.map((f, i) => (
            <li key={f.feature}>
              <label className={cn("flex items-start gap-3 px-4 py-3", can.edit && "cursor-pointer hover:bg-hover")}>
                <span className="w-6 pt-0.5 text-right text-xs tabular-nums text-ink-muted">{i + 1}</span>
                <span className="flex size-6 shrink-0 items-center justify-center">
                  <Checkbox tone="accent" checked={on[f.feature]} disabled={!can.edit} onChange={(e) => setOn((o) => ({ ...o, [f.feature]: e.target.checked }))} />
                </span>
                <Feature label={f.label} code={f.key}>
                  {f.description}
                </Feature>
              </label>
            </li>
          ))}
        </ul>
      </Card>
      <div className="flex items-center justify-end gap-3">
        {changed.length > 0 && <span className="text-xs text-warning">{changed.length} change{changed.length === 1 ? "" : "s"} not saved</span>}
        {can.edit && (
          <Button variant="primary" loading={saving} disabled={!changed.length} onClick={save}>
            {!saving && <Check />} Save
          </Button>
        )}
      </div>
    </div>
  );
}

function Feature({ label, code, children }: { label: string; code: string; children: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-sm font-semibold text-ink">{label}</span>
        <span className="font-mono text-[11px] text-ink-faint">{code}</span>
      </span>
      <span className="text-[13px] text-ink-muted">{children}</span>
    </span>
  );
}
