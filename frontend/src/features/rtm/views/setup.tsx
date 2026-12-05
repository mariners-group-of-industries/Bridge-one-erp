"use client";

import { Save } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SelectField, TextField } from "@/components/ui/form-field";
import { Card, ErrorState, LoadingState } from "@/components/ui/section";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { configuration } from "../navigation";
import { rtmApi } from "../services/rtm.api";
import { RtmPage } from "../components/kit";

export { RtmSalesTargetView as SalesTargetView } from "./sales-target";

// ── Configuration ────────────────────────────────────────────────────────────

interface Settings {
  businessUnitId: string;
  businessUnits: { id: string; name: string }[];
  settings: Record<string, string>;
  definitions: { key: string; label: string; hint: string; default: string }[];
}

export function RtmConfigurationView() {
  const [unit, setUnit] = useState<string | undefined>();
  const data = useResource(`rtm-settings-${unit ?? ""}`, () => rtmApi.get<Settings>("configuration", { businessUnitId: unit }));
  return (
    <RtmPage page={configuration}>
      {data.error ? <ErrorState message={data.error.message} onRetry={data.reload} /> : !data.data ? <LoadingState /> : (
        <SettingsForm key={`${data.data.businessUnitId}-${JSON.stringify(data.data.settings)}`} data={data.data} onUnit={setUnit} onSaved={data.reload} />
      )}
    </RtmPage>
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
        {data.businessUnits.length > 1 && (
          <SelectField label="Business unit" className="max-w-sm" value={data.businessUnitId} onChange={(e) => onUnit(e.target.value)} options={data.businessUnits.map((u) => ({ value: u.id, label: u.name }))} />
        )}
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
