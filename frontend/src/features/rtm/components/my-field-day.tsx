"use client";

import { Camera, LogIn, LogOut, MapPin } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { SelectField } from "@/components/ui/form-field";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { apiRequest, errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { readPosition } from "../lib/position";

type Kind = "CHECK_IN" | "VISIT" | "CHECK_OUT";

interface FieldDayRules {
  inTime: string;
  outTime: string;
  checkInPlace: "ANYWHERE" | "FIXED_POINT" | "NEAR_OUTLET";
  radiusM: number | null;
  outsideAction: "BLOCK" | "FLAG";
  maxAccuracyM: number | null;
  selfieOnCheckIn: boolean;
  selfieOnCheckOut: boolean;
}

interface FieldDay {
  employee: { id: string; code: string; name: string; designation: string | null } | null;
  inSalesForce: boolean;
  date: string;
  checkIn: string | null;
  checkOut: string | null;
  checkInProof: { distanceM: number | null; outOfArea: boolean } | null;
  visits: { id: string; at: string; outlet: string | null; remarks: string | null }[];
  outlets: { id: string; code: string; name: string }[];
  rules: FieldDayRules | null;
}

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit", hour12: true });
const API = "/api/ess/field-day";

/** "09:00" → "9:00 AM". */
const hhmm = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

/**
 * The selfie as a JPEG of at most 1280 px: phone photos are large (and HEIC on
 * iPhones), and the server accepts JPEG / PNG / WebP up to 5 MB.
 */
async function shrinkPhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("The photo could not be read. Take it again."));
      img.src = url;
    });
    const scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The photo could not be prepared. Take it again."))), "image/jpeg", 0.8));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** One line per rule of the SR Attendance Config that applies. */
function ruleNotes(r: FieldDayRules) {
  const notes = [`Working hours ${hhmm(r.inTime)} – ${hhmm(r.outTime)}`];
  if (r.checkInPlace !== "ANYWHERE" && r.radiusM !== null)
    notes.push(`Check in within ${r.radiusM} m of ${r.checkInPlace === "FIXED_POINT" ? "the check-in point" : "an outlet of your area"}${r.outsideAction === "FLAG" ? " (outside is marked)" : ""}`);
  if (r.maxAccuracyM !== null) notes.push(`GPS accurate to ${r.maxAccuracyM} m`);
  if (r.selfieOnCheckIn || r.selfieOnCheckOut) notes.push(`Selfie at ${[r.selfieOnCheckIn && "check-in", r.selfieOnCheckOut && "check-out"].filter(Boolean).join(" and ")}`);
  return notes;
}

/**
 * My Field Day: the signed-in sales person's Check In, Outlet Visits and Check Out,
 * each saved with the phone's GPS position (what Employee Tracking shows).
 * The SR Attendance Config that applies may ask for a selfie, an accurate position
 * and a check-in place. Shown only to someone assigned in Sales Setup.
 */
export function MyFieldDay({ className }: { className?: string }) {
  const toast = useToast();
  const day = useResource("rtm-my-field-day", () => apiRequest<FieldDay>(API), { refreshOnFocus: true });
  const [outletId, setOutletId] = useState("");
  const [busy, setBusy] = useState<Kind | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  // The check-in / check-out waiting for its selfie.
  const pending = useRef<Kind | null>(null);
  const d = day.data;
  if (!d?.employee || !d.inSalesForce) return null;
  const rules = d.rules;

  const send = async (kind: Kind, photo?: File) => {
    if (kind === "VISIT" && !outletId) {
      toast.error("Choose the outlet you are visiting.");
      return;
    }
    setBusy(kind);
    try {
      const position = await readPosition();
      const fields: Record<string, string> = { kind, latitude: String(position.latitude), longitude: String(position.longitude), accuracy: String(Math.round(position.accuracy)) };
      if (kind === "VISIT") fields.outletId = outletId;
      let init: RequestInit;
      if (photo) {
        const body = new FormData();
        for (const [k, v] of Object.entries(fields)) body.set(k, v);
        body.set("photo", await shrinkPhoto(photo), "selfie.jpg");
        init = { method: "POST", body };
      } else init = { method: "POST", body: JSON.stringify(fields) };
      const next = await apiRequest<FieldDay>(API, init);
      day.mutate(() => next);
      if (kind === "VISIT") setOutletId("");
      if (kind === "CHECK_IN" && next.checkInProof?.outOfArea) toast.error(`Checked in, but marked Out of area${next.checkInProof.distanceM !== null ? ` (${next.checkInProof.distanceM.toLocaleString("en-US")} m away)` : ""}.`);
      else toast.success(kind === "CHECK_IN" ? "Checked in. Have a good day." : kind === "CHECK_OUT" ? "Checked out." : "Visit recorded.");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const record = (kind: Kind) => {
    const selfie = kind === "CHECK_IN" ? rules?.selfieOnCheckIn : kind === "CHECK_OUT" ? rules?.selfieOnCheckOut : false;
    if (!selfie) return void send(kind);
    pending.current = kind;
    camera.current?.click();
  };

  const open = !!d.checkIn && !d.checkOut;
  const selfieIn = !!rules?.selfieOnCheckIn;
  const selfieOut = !!rules?.selfieOnCheckOut;
  return (
    <section aria-labelledby="my-field-day" className={cn("rounded-lg border border-line bg-surface p-4 shadow-xs", className)}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="my-field-day" className="flex items-center gap-1.5 text-sm font-semibold text-ink">
          <MapPin aria-hidden="true" className="size-4 text-accent-strong" /> My Field Day
        </h2>
        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
          <div className="flex gap-1">
            <dt className="text-ink-muted">Check In:</dt>
            <dd className="tabular-nums text-ink">
              {d.checkIn ? clock.format(new Date(d.checkIn)) : "—"}
              {d.checkInProof?.outOfArea && <span className="text-danger"> · Out of area</span>}
            </dd>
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
            <Button variant="primary" loading={busy === "CHECK_IN"} disabled={busy !== null} onClick={() => record("CHECK_IN")}>
              {busy !== "CHECK_IN" && (selfieIn ? <Camera aria-hidden="true" /> : <LogIn aria-hidden="true" />)} Check In{selfieIn ? " with selfie" : ""}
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
              <Button variant="primary" loading={busy === "VISIT"} disabled={!d.outlets.length || busy !== null} onClick={() => record("VISIT")}>
                {busy !== "VISIT" && <MapPin aria-hidden="true" />} Visit Outlet
              </Button>
              <Button loading={busy === "CHECK_OUT"} disabled={busy !== null} onClick={() => record("CHECK_OUT")}>
                {busy !== "CHECK_OUT" && (selfieOut ? <Camera aria-hidden="true" /> : <LogOut aria-hidden="true" />)} Check Out{selfieOut ? " with selfie" : ""}
              </Button>
            </>
          )}
          {d.checkOut && <span className="text-xs text-ink-muted">Day closed. See you tomorrow.</span>}
        </div>
      </div>
      {/* The front camera on a phone; a file picker on a computer. */}
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="user"
        className="hidden"
        aria-label="Selfie"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const kind = pending.current;
          e.target.value = "";
          pending.current = null;
          if (file && kind) void send(kind, file);
        }}
      />
      <p className="mt-2 text-xs text-ink-faint">
        {rules ? `${ruleNotes(rules).join(" · ")}. ` : ""}Your phone&apos;s location is saved with each step. Retail orders and No Order you save also count as visits.
      </p>
    </section>
  );
}
