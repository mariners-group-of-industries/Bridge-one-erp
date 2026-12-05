"use client";

import { SelectField } from "@/components/ui/form-field";

/**
 * Business Unit field. Always shown: with one unit (the one picked in the top bar, or
 * the user's only unit) it is selected and locked; with several, `emptyLabel` is the
 * "no unit" choice ("All business units" on lists). Without `onChange` it only shows
 * `value` (a unit that follows from another field, such as the office).
 */
export function BusinessUnitField({
  units,
  value,
  onChange,
  emptyLabel = "Business Unit",
  required,
  error,
  className,
}: {
  units: readonly { id: string; name: string }[];
  value: string;
  onChange?: (businessUnitId: string) => void;
  emptyLabel?: string;
  required?: boolean;
  error?: string;
  className?: string;
}) {
  const only = units.length === 1 ? units[0] : null;
  return (
    <SelectField
      label="Business Unit"
      required={required}
      error={error}
      className={className}
      value={only ? only.id : value}
      disabled={!onChange || !!only}
      options={only ? [{ value: only.id, label: only.name }] : [{ value: "", label: emptyLabel }, ...units.map((unit) => ({ value: unit.id, label: unit.name }))]}
      onChange={(event) => onChange?.(event.target.value)}
    />
  );
}
