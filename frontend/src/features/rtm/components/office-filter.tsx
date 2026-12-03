"use client";

import { Building2 } from "lucide-react";
import { Fragment, useEffect, useId, type ReactNode } from "react";
import { LoadingState } from "@/components/ui/section";
import { CONTROL } from "@/components/ui/form-field";
import { useResource } from "@/hooks/use-resource";
import { apiRequest } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { setRtmOfficeId, useRtmOfficeChoice, useRtmOfficeId } from "../services/rtm-office";

interface OfficeOption {
  id: string;
  name: string;
  businessUnit: string;
  /** The sales office (the one with the Sales Setup): where the filter opens. */
  isDefault: boolean;
}

const useOffices = () => useResource("rtm-offices", () => apiRequest<OfficeOption[]>("/api/rtm/offices"));

/**
 * Around every RTM page (app/(erp)/rtm/layout.tsx): changing the office remounts
 * the page, so its lists, pickers and dashboards load again for that office.
 */
export function RtmOfficeBoundary({ children }: { children: ReactNode }) {
  const officeId = useRtmOfficeId();
  const offices = useOffices();
  const choice = useRtmOfficeChoice();
  // Nothing picked yet in this session: open on the sales office (HO-Sales and
  // Marketing) before showing the page, so it loads once, already for that office.
  useEffect(() => {
    if (choice === "pending" && offices.data) setRtmOfficeId(offices.data.find((o) => o.isDefault)?.id ?? "");
  }, [choice, offices.data]);
  if (choice === "server" || (choice === "pending" && !offices.error)) return <LoadingState />;
  return <Fragment key={officeId || "all"}>{children}</Fragment>;
}

/**
 * The Office filter in every RTM page header. Records follow their distributor's
 * office (field-force records their employee's office); setup lists narrow to
 * the office's business unit.
 */
export function OfficeFilter() {
  const id = useId();
  const officeId = useRtmOfficeId();
  const offices = useOffices();
  const list = offices.data ?? [];
  const units = new Set(list.map((o) => o.businessUnit));

  // An office that is no longer available (removed, or access changed) falls back to all offices.
  useEffect(() => {
    if (officeId && offices.data && !offices.data.some((o) => o.id === officeId)) setRtmOfficeId("");
  }, [officeId, offices.data]);

  return (
    <div className="flex items-center gap-1.5">
      <label htmlFor={id} className="flex items-center gap-1 text-xs font-medium text-ink-muted">
        <Building2 aria-hidden="true" className="size-3.5" />
        Office
      </label>
      <select
        id={id}
        value={officeId}
        onChange={(e) => setRtmOfficeId(e.target.value)}
        disabled={!offices.data}
        title="Show this page for one office (by distributor office; SR pages by employee office)"
        className={cn(CONTROL, "h-8 w-52", officeId && "border-accent-line bg-accent-soft font-medium text-accent-strong")}
      >
        <option value="">{offices.error ? "All offices (list failed to load)" : "All offices"}</option>
        {units.size > 1
          ? [...units].map((unit) => (
              <optgroup key={unit} label={unit}>
                {list
                  .filter((o) => o.businessUnit === unit)
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
              </optgroup>
            ))
          : list.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
      </select>
    </div>
  );
}
