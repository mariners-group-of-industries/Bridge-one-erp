"use client";

import { BusinessUnitField } from "@/components/ui/business-unit-field";
import { fetchSalesLookups } from "@/features/sales/masters/services/masters.api";
import { useResource } from "@/hooks/use-resource";

/**
 * The Business Unit of a Sales page, shown next to its Office field. A sales record's
 * unit is its office's, so the field is locked: it shows the office's unit, or (no
 * office yet) the unit picked in the top bar.
 */
export function SalesUnitField({ officeId, emptyLabel = "All business units", className }: { officeId?: string | null; emptyLabel?: string; className?: string }) {
  const lookups = useResource("sales-lookups", fetchSalesLookups).data;
  const fromOffice = officeId ? lookups?.offices.find((office) => office.id === officeId)?.businessUnitId : undefined;
  return <BusinessUnitField units={lookups?.businessUnits ?? []} value={fromOffice ?? ""} emptyLabel={emptyLabel} className={className} />;
}
