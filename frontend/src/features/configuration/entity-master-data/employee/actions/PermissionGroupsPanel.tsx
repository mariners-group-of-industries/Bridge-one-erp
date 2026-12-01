"use client";

import { Save } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Indicator } from "@/components/ui/indicator";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import type { UserAccessDto } from "@/features/configuration/security/access/schemas/access.schema";
import { userAccessApi } from "@/features/configuration/security/access/services/access.api";
import { entityMasterDataPaths } from "../../paths";
import { Notice, SaveState } from "../components/kit";
import { personalInfoApi } from "../services/personal-info.api";
import type { EmployeeActionPanelProps } from "./employee-actions";

/** Employee list › Permission Groups: the groups this employee's ERP login belongs to. */
export function PermissionGroupsPanel({ employee }: EmployeeActionPanelProps) {
  const creds = useResource(`credentials:${employee.employeeId}`, () => personalInfoApi.getCredentials(employee.employeeId));
  if (creds.error) return <ErrorState message={creds.error.message} onRetry={creds.reload} />;
  if (!creds.data) return <LoadingState label="Loading permission groups…" />;
  if (!creds.data.userId) {
    return (
      <Notice tone="error">
        This employee has no ERP login yet, so they cannot be in a permission group. Create their login in{" "}
        <Link className="font-semibold underline" href={`${entityMasterDataPaths.employeeProfile(employee.employeeId)}?tab=personal-info`}>
          Edit Profile › Personal Info › ERP Access
        </Link>
        .
      </Notice>
    );
  }
  return <GroupsLoader userId={creds.data.userId} />;
}

function GroupsLoader({ userId }: { userId: string }) {
  const access = useResource(`user-access:${userId}`, () => userAccessApi.get(userId));
  if (access.error) return <ErrorState message={access.error.message} onRetry={access.reload} />;
  if (!access.data) return <LoadingState label="Loading permission groups…" />;
  return <GroupsEditor key={access.data.groupIds.join(",")} saved={access.data} onSaved={access.reload} />;
}

function GroupsEditor({ saved, onSaved }: { saved: UserAccessDto; onSaved: () => void }) {
  const toast = useToast();
  const [groupIds, setGroupIds] = useState<string[]>(saved.groupIds);
  const [saving, setSaving] = useState(false);
  const editable = saved.editable.access;
  const dirty = groupIds.length !== saved.groupIds.length || groupIds.some((id) => !saved.groupIds.includes(id));

  async function save() {
    setSaving(true);
    try {
      // Only the groups change; everything else is sent back as it was.
      await userAccessApi.update(saved.user.id, {
        erpAccess: saved.user.erpAccess,
        status: saved.user.status,
        groupIds,
        overrides: saved.overrides.map((o) => ({ featureKey: o.featureKey, action: o.action, effect: o.effect })),
      });
      toast.success("Permission groups saved. They apply from the employee's next action.");
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {!editable && saved.editable.reason && <Notice tone="error">{saved.editable.reason}</Notice>}
      {saved.user.isMaster && <Notice tone="success">Master account: it has every permission; groups do not change that.</Notice>}
      {!saved.user.erpAccess && <Notice tone="error">ERP access is off for this employee, so their groups have no effect until it is turned on.</Notice>}
      {saved.groups.length === 0 ? (
        <p className="text-sm text-ink-muted">No permission groups exist yet. Create them in Identity & Security › Permission Group.</p>
      ) : (
        <>
          <p className="text-sm text-ink-muted">
            Assigned: <span className="font-semibold text-ink">{saved.groupIds.length}</span> of {saved.groups.length}
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {saved.groups.map((g) => {
              const checked = groupIds.includes(g.id);
              const locked = !editable || (!g.assignable && !checked);
              return (
                <li key={g.id}>
                  <label
                    className={cn(
                      "flex h-full min-h-11 items-start gap-2.5 rounded border px-3 py-2.5",
                      checked ? "border-accent-line bg-accent-soft/50" : "border-line bg-surface",
                      locked ? "cursor-not-allowed opacity-60" : "cursor-pointer",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 accent-(--accent-strong)"
                      checked={checked}
                      disabled={locked}
                      title={!g.assignable && !checked ? "You can only assign groups whose permissions you have yourself." : undefined}
                      onChange={(e) => setGroupIds(e.target.checked ? [...groupIds, g.id] : groupIds.filter((x) => x !== g.id))}
                    />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="break-words text-sm font-medium text-ink">{g.name}</span>
                      <span className="font-mono text-[12px] text-ink-faint">{g.code}</span>
                      <span className="flex flex-wrap gap-1">
                        {g.status === "INACTIVE" && <Indicator color="gray">Inactive — grants nothing</Indicator>}
                        {g.fullAccess ? (
                          <Indicator color="orange">Full access</Indicator>
                        ) : (
                          <span className="text-xs text-ink-muted">{Object.values(g.grants).reduce((n, a) => n + a.length, 0)} permissions</span>
                        )}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {editable && saved.groups.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
          <SaveState dirty={dirty} />
          <Button variant="secondary" disabled={!dirty || saving} onClick={() => setGroupIds(saved.groupIds)}>
            Reset
          </Button>
          <Button variant="accent" loading={saving} disabled={!dirty} onClick={() => void save()}>
            {!saving && <Save />} Save Groups
          </Button>
        </div>
      )}
    </div>
  );
}
