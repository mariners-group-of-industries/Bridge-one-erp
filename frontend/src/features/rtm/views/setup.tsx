"use client";

import { ArrowLeft, Save } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { BusinessUnitField } from "@/components/ui/business-unit-field";
import { Button, buttonClasses } from "@/components/ui/button";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Card, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { configuration } from "../navigation";
import { rtmApi } from "../services/rtm.api";
import { rtmPaths } from "../paths";

export { RtmSalesTargetView as SalesTargetView } from "./sales-target";

// ── Configuration ────────────────────────────────────────────────────────────

interface Settings {
  businessUnitId: string;
  businessUnits: { id: string; name: string }[];
  settings: Record<string, string>;
  definitions: { key: string; label: string; hint: string; default: string }[];
}

/** Configuration › RTM Settings: numbering, direct delivery, credit limit, holiday and work start time. */
export function RtmSettingsView() {
  const [unit, setUnit] = useState<string | undefined>();
  const data = useResource(`rtm-settings-${unit ?? ""}`, () => rtmApi.get<Settings>("configuration", { businessUnitId: unit }));
  return (
    <PageContainer full>
      <PageHead
        title="RTM Settings"
        subtitle="Outlet numbering, direct delivery, credit limit, weekly holiday and work start time."
        breadcrumbs={[{ label: configuration.label, href: rtmPaths.configuration }]}
        actions={
          <Link href={rtmPaths.configuration} className={buttonClasses()}>
            <ArrowLeft /> Back
          </Link>
        }
      />
      {data.error ? <ErrorState message={data.error.message} onRetry={data.reload} /> : !data.data ? <LoadingState /> : (
        <SettingsForm key={`${data.data.businessUnitId}-${JSON.stringify(data.data.settings)}`} data={data.data} onUnit={setUnit} onSaved={data.reload} />
      )}
    </PageContainer>
  );
}

function SettingsForm({ data, onUnit, onSaved }: { data: Settings; onUnit: (id: string) => void; onSaved: () => void }) {
  const toast = useToast();
  const [values, setValues] = useState(data.settings);
  const [saving, setSaving] = useState(false);
  const changed = data.definitions.some((d) => values[d.key] !== data.settings[d.key]);
  const save = async () => {
    setSaving(true);
    try {
      await rtmApi.put("configuration", { businessUnitId: data.businessUnitId, settings: values });
      toast.success("RTM settings saved.");
      onSaved();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card>
      <div className="flex flex-col gap-4 p-4">
        <BusinessUnitField units={data.businessUnits} value={data.businessUnitId} onChange={onUnit} className="max-w-sm" />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {data.definitions.map((d) =>
            d.default === "true" || d.default === "false" ? (
              <SelectField key={d.key} label={d.label} hint={d.hint} value={values[d.key]} onChange={(e) => setValues({ ...values, [d.key]: e.target.value })} options={[{ value: "true", label: "Yes" }, { value: "false", label: "No" }]} />
            ) : d.key === "weeklyHoliday" ? (
              <SelectField key={d.key} label={d.label} hint={d.hint} value={values[d.key]} onChange={(e) => setValues({ ...values, [d.key]: e.target.value })} options={["SATURDAY", "SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"].map((v) => ({ value: v, label: v[0] + v.slice(1).toLowerCase() }))} />
            ) : (
              <TextField key={d.key} label={d.label} hint={d.hint} type={d.key === "workStartTime" ? "time" : "text"} value={values[d.key]} onChange={(e) => setValues({ ...values, [d.key]: e.target.value })} />
            ),
          )}
        </div>
        <div>
          <Button variant="primary" loading={saving} disabled={!changed} onClick={save}>
            <Save /> Save settings
          </Button>
        </div>
      </div>
    </Card>
  );
}
