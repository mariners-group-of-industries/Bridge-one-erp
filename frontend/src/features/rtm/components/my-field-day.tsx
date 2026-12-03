"use client";

import { LogIn, LogOut, MapPin } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/form-field";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { apiRequest, errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { readPosition } from "../lib/position";

interface FieldDay {
  employee: { id: string; code: string; name: string; designation: string | null } | null;
  inSalesForce: boolean;
  date: string;
  checkIn: string | null;
  checkOut: string | null;
  visits: { id: string; at: string; outlet: string | null; remarks: string | null }[];
  outlets: { id: string; code: string; name: string }[];
}

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit", hour12: true });
const API = "/api/ess/field-day";

/**
 * My Field Day: the signed-in sales person's Check In, Outlet Visits and Check Out,
 * each saved with the phone's GPS position (what Employee Tracking shows).
 * Shown only to someone assigned in Sales Setup.
 */
export function MyFieldDay({ className }: { className?: string }) {
  const toast = useToast();
  const day = useResource("rtm-my-field-day", () => apiRequest<FieldDay>(API), { refreshOnFocus: true });
  const [outletId, setOutletId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const d = day.data;
  if (!d?.employee || !d.inSalesForce) return null;

  const record = async (kind: "CHECK_IN" | "VISIT" | "CHECK_OUT") => {
    if (kind === "VISIT" && !outletId) {
      toast.error("Choose the outlet you are visiting.");
      return;
    }
    setBusy(kind);
    try {
      const position = await readPosition();
      const next = await apiRequest<FieldDay>(API, { method: "POST", body: JSON.stringify({ kind, outletId: kind === "VISIT" ? outletId : undefined, latitude: position.latitude, longitude: position.longitude }) });
      day.mutate(() => next);
      if (kind === "VISIT") setOutletId("");
      toast.success(kind === "CHECK_IN" ? "Checked in. Have a good day." : kind === "CHECK_OUT" ? "Checked out." : "Visit recorded.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const open = !!d.checkIn && !d.checkOut;
  return (
    <section aria-labelledby="my-field-day" className={cn("rounded-lg border border-line bg-surface p-4 shadow-xs", className)}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="my-field-day" className="flex items-center gap-1.5 text-sm font-semibold text-ink">
          <MapPin aria-hidden="true" className="size-4 text-accent-strong" /> My Field Day
        </h2>
        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
          <div className="flex gap-1">
            <dt className="text-ink-muted">Check In:</dt>
            <dd className="tabular-nums text-ink">{d.checkIn ? clock.format(new Date(d.checkIn)) : "—"}</dd>
          </div>
          <div className="flex gap-1">
            <dt className="text-ink-muted">Visits:</dt>
            <dd className="tabular-nums text-ink">{d.visits.length}</dd>
          </div>
          <div className="flex gap-1">
            <dt className="text-ink-muted">Check Out:</dt>
            <dd className="tabular-nums text-ink">{d.checkOut ? clock.format(new Date(d.checkOut)) : "—"}</dd>
          </div>
        </dl>
        <div className="ml-auto flex flex-wrap items-end gap-2">
          {!d.checkIn && (
            <Button variant="primary" loading={busy === "CHECK_IN"} onClick={() => record("CHECK_IN")}>
              {busy !== "CHECK_IN" && <LogIn aria-hidden="true" />} Check In
            </Button>
          )}
          {open && (
            <>
              <SelectField
                label="Outlet"
                className="w-64"
                value={outletId}
                onChange={(e) => setOutletId(e.target.value)}
                options={[{ value: "", label: d.outlets.length ? "Select outlet" : "No outlet in your area" }, ...d.outlets.map((o) => ({ value: o.id, label: `${o.code} · ${o.name}` }))]}
              />
              <Button variant="primary" loading={busy === "VISIT"} disabled={!d.outlets.length} onClick={() => record("VISIT")}>
                {busy !== "VISIT" && <MapPin aria-hidden="true" />} Visit Outlet
              </Button>
              <Button loading={busy === "CHECK_OUT"} onClick={() => record("CHECK_OUT")}>
                {busy !== "CHECK_OUT" && <LogOut aria-hidden="true" />} Check Out
              </Button>
            </>
          )}
          {d.checkOut && <span className="text-xs text-ink-muted">Day closed. See you tomorrow.</span>}
        </div>
      </div>
      <p className="mt-2 text-xs text-ink-faint">Your phone&apos;s location is saved with each step. Retail orders and No Order you save also count as visits.</p>
    </section>
  );
}
