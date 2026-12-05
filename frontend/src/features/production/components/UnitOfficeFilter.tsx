"use client";

import { BusinessUnitField } from "@/components/ui/business-unit-field";
import { SelectField } from "@/components/ui/form-field";

export { BusinessUnitField };
import { useResource } from "@/hooks/use-resource";
import { apiRequest } from "@/lib/api/client";

interface UnitsAndOffices {
  businessUnits: { id: string; name: string }[];
  offices: { id: string; name: string; businessUnitId: string }[];
}

export interface UnitOffice {
  businessUnitId: string;
  officeId: string;
}

export const useUnitsAndOffices = () => useResource("production-units-offices", () => apiRequest<UnitsAndOffices>("/api/production/offices"));

/** Business Unit and Office filters of the Production lists; the office list follows the business unit. */
export function UnitOfficeFilter({ value, onChange }: { value: UnitOffice; onChange: (next: UnitOffice) => void }) {
  const data = useUnitsAndOffices().data;
  const units = data?.businessUnits ?? [];
  const offices = (data?.offices ?? []).filter((office) => !value.businessUnitId || office.businessUnitId === value.businessUnitId);
  return (
    <>
      <BusinessUnitField
        units={units}
        value={value.businessUnitId}
        emptyLabel="All business units"
        onChange={(businessUnitId) => {
          const keep = (data?.offices ?? []).some((office) => office.id === value.officeId && (!businessUnitId || office.businessUnitId === businessUnitId));
          onChange({ businessUnitId, officeId: keep ? value.officeId : "" });
        }}
      />
      <SelectField
        label="Office"
        value={value.officeId}
        options={[{ value: "", label: "All offices" }, ...offices.map((office) => ({ value: office.id, label: office.name }))]}
        onChange={(event) => onChange({ ...value, officeId: event.target.value })}
      />
    </>
  );
}
