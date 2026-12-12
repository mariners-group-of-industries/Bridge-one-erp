"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeDateInput } from "@/components/ui/date-input";
import { Dialog } from "@/components/ui/dialog";
import { SelectField, TextField } from "@/components/ui/form-field";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { dhakaToday } from "@/features/pos/lib/dhaka-date";
import { posOrdersApi } from "@/features/pos/services/pos-orders.api";
import type { PosBookingCounter, PosReservationDto } from "@/features/pos/schemas/pos-orders.schema";

type Status = PosReservationDto["status"];

const STATUS_META: Record<Status, { label: string; tone: string }> = {
  BOOKED: { label: "Booked", tone: "bg-blue-500/10 text-blue-700 dark:text-blue-300" },
  SEATED: { label: "Seated", tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  CANCELLED: { label: "Cancelled", tone: "bg-slate-500/10 text-slate-600 dark:text-slate-300" },
  NO_SHOW: { label: "No-show", tone: "bg-rose-500/10 text-rose-700 dark:text-rose-300" },
};
const STATUSES = Object.keys(STATUS_META) as Status[];

const controlCls = "h-9 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20";
const labelCls = "mb-1 block text-xs font-medium text-ink-muted";

/** Booking time in Bangladesh, e.g. "Sat 12 Dec, 07:30 pm". */
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true });

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export default function TableBookingsPage() {
  const toast = useToast();
  const [from, setFrom] = useState(dhakaToday());
  const [to, setTo] = useState(addDays(dhakaToday(), 7));
  const [status, setStatus] = useState("");
  const [counterId, setCounterId] = useState("");
  const [rows, setRows] = useState<PosReservationDto[] | null>(null);
  const [counters, setCounters] = useState<PosBookingCounter[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const fetchRows = useCallback(() => posOrdersApi.bookings({ from, to, status: status || undefined, counterId: counterId || undefined }), [from, to, status, counterId]);

  useEffect(() => {
    let active = true;
    fetchRows()
      .then((r) => {
        if (!active) return;
        setRows(r.bookings);
        setCounters(r.counters);
      })
      .catch((error) => active && toast.error(errorMessage(error)));
    return () => {
      active = false;
    };
    // Only on first load; later searches go through the View button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run() {
    if (!from || !to || from > to) {
      toast.error("Choose a valid date range.");
      return;
    }
    setLoading(true);
    try {
      const r = await fetchRows();
      setRows(r.bookings);
      setCounters(r.counters);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  async function changeStatus(b: PosReservationDto, next: Status) {
    setBusyId(`${b.id}:${next}`);
    try {
      const updated = await posOrdersApi.setBookingStatus(b.id, next);
      setRows((list) => list?.map((x) => (x.id === b.id ? updated : x)) ?? null);
      toast.success(`${b.guestName}: ${STATUS_META[next].label.toLowerCase()}.`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusyId(null);
    }
  }

  const counts = useMemo(() => {
    const c: Record<Status, number> = { BOOKED: 0, SEATED: 0, CANCELLED: 0, NO_SHOW: 0 };
    for (const r of rows ?? []) c[r.status] += 1;
    return c;
  }, [rows]);
  const guestsExpected = useMemo(() => (rows ?? []).filter((r) => r.status === "BOOKED").reduce((t, r) => t + r.guests, 0), [rows]);
  const counterName = useMemo(() => new Map(counters.map((c) => [c.id, c.name])), [counters]);

  return (
    <div className="min-h-[calc(100vh-3.5rem)] space-y-4 bg-canvas p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg border border-blue-500/15 bg-blue-500/10 text-blue-600 dark:text-blue-400" aria-hidden="true">
            <CalendarClock className="size-4" />
          </span>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">Table Bookings</h1>
            <p className="text-sm text-ink-muted">Reservations from every counter. A booked table shows as Reserved on the floor an hour before.</p>
          </div>
        </div>
        <Button variant="primary" onClick={() => setCreating(true)} disabled={counters.length === 0} title={counters.length === 0 ? "No active counter" : undefined}>
          <Plus /> New Booking
        </Button>
      </div>

      <form
        className="grid grid-cols-1 items-end gap-3 rounded-lg border border-line bg-surface p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-5"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label>
          <span className={labelCls}>Counter</span>
          <select value={counterId} onChange={(e) => setCounterId(e.target.value)} className={controlCls}>
            <option value="">All counters</option>
            {counters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={controlCls}>
            <option value="">All</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_META[s].label}
              </option>
            ))}
          </select>
        </label>
        <div>
          <span className={labelCls}>From Date</span>
          <NativeDateInput value={from} onChange={(e) => setFrom(e.target.value)} className={controlCls} aria-label="From date" />
        </div>
        <div>
          <span className={labelCls}>To Date</span>
          <NativeDateInput value={to} onChange={(e) => setTo(e.target.value)} className={controlCls} aria-label="To date" />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-blue-600 px-4 text-xs font-semibold text-white transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:opacity-60"
        >
          {loading && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
          View
        </button>
      </form>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {STATUSES.map((s) => (
          <div key={s} className="rounded-lg border border-line bg-surface p-3 shadow-2xs">
            <p className="text-xs font-medium text-ink-muted">{STATUS_META[s].label}</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-ink">{counts[s]}</p>
          </div>
        ))}
        <div className="rounded-lg border border-line bg-surface p-3 shadow-2xs max-sm:col-span-2">
          <p className="text-xs font-medium text-ink-muted">Guests expected</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-ink">{guestsExpected}</p>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-line bg-surface shadow-2xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-grid-head text-[13px] text-grid-head-ink">
            <tr>
              <th className="p-2.5 font-semibold">Time</th>
              <th className="p-2.5 font-semibold">Guest</th>
              <th className="p-2.5 text-right font-semibold">Guests</th>
              <th className="p-2.5 font-semibold">Table</th>
              <th className="p-2.5 font-semibold">Counter</th>
              <th className="p-2.5 text-right font-semibold">Duration</th>
              <th className="p-2.5 font-semibold">Note</th>
              <th className="p-2.5 font-semibold">Status</th>
              <th className="p-2.5 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows === null ? (
              <tr>
                <td colSpan={9} className="p-8 text-center text-ink-muted">
                  <Loader2 className="mr-2 inline size-4 animate-spin" aria-hidden="true" />
                  Loading bookings…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={9} className="p-8 text-center text-ink-faint">
                  No booking in this period.
                </td>
              </tr>
            ) : (
              rows.map((b) => {
                const meta = STATUS_META[b.status];
                const action = (next: Status, label: string, variant: "secondary" | "ghost" = "secondary") => (
                  <Button size="sm" variant={variant} loading={busyId === `${b.id}:${next}`} disabled={busyId !== null} onClick={() => void changeStatus(b, next)}>
                    {label}
                  </Button>
                );
                return (
                  <tr key={b.id} className="hover:bg-control/50">
                    <td className="whitespace-nowrap p-2.5 font-medium text-ink">{when(b.reservedFor)}</td>
                    <td className="p-2.5">
                      <span className="font-semibold text-ink">{b.guestName}</span>
                      {b.mobile && <span className="block text-ink-faint">{b.mobile}</span>}
                    </td>
                    <td className="p-2.5 text-right tabular-nums">{b.guests}</td>
                    <td className="p-2.5">{b.tableName ?? <span className="text-ink-faint">Any table</span>}</td>
                    <td className="p-2.5">{(b.counterId && counterName.get(b.counterId)) || "—"}</td>
                    <td className="p-2.5 text-right tabular-nums">{b.durationMin} min</td>
                    <td className="max-w-56 truncate p-2.5 text-ink-muted" title={b.note ?? undefined}>
                      {b.note || "—"}
                    </td>
                    <td className="p-2.5">
                      <span className={cn("inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-wide", meta.tone)}>{meta.label}</span>
                    </td>
                    <td className="p-2.5">
                      <div className="flex justify-end gap-1.5">
                        {b.status === "BOOKED" ? (
                          <>
                            {action("SEATED", "Seat")}
                            {action("NO_SHOW", "No-show", "ghost")}
                            {action("CANCELLED", "Cancel", "ghost")}
                          </>
                        ) : (
                          action("BOOKED", "Back to booked", "ghost")
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <NewBookingDialog
        open={creating}
        counters={counters}
        defaultCounterId={counterId || counters[0]?.id || ""}
        onClose={() => setCreating(false)}
        onCreated={(b) => {
          setCreating(false);
          toast.success(`Booked ${b.tableName ?? "a table"} for ${b.guestName}.`);
          void run();
        }}
      />
    </div>
  );
}

function NewBookingDialog({
  open,
  counters,
  defaultCounterId,
  onClose,
  onCreated,
}: {
  open: boolean;
  counters: PosBookingCounter[];
  defaultCounterId: string;
  onClose: () => void;
  onCreated: (b: PosReservationDto) => void;
}) {
  const toast = useToast();
  const [counterId, setCounterId] = useState(defaultCounterId);
  const [tableId, setTableId] = useState("");
  const [guestName, setGuestName] = useState("");
  const [mobile, setMobile] = useState("");
  const [guests, setGuests] = useState("2");
  const [date, setDate] = useState(dhakaToday());
  const [time, setTime] = useState("19:30");
  const [duration, setDuration] = useState("90");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // A fresh form each time the dialog opens.
  const [openedFor, setOpenedFor] = useState(false);
  if (open !== openedFor) {
    setOpenedFor(open);
    if (open) {
      setCounterId(defaultCounterId);
      setTableId("");
      setGuestName("");
      setMobile("");
      setGuests("2");
      setDate(dhakaToday());
      setNote("");
      setErrors({});
    }
  }

  const tables = counters.find((c) => c.id === counterId)?.tables ?? [];

  async function submit() {
    const next: Record<string, string> = {};
    if (!counterId) next.counterId = "Select a counter.";
    if (!guestName.trim()) next.guestName = "Enter the guest's name.";
    const guestCount = Math.round(Number(guests));
    if (!(guestCount >= 1 && guestCount <= 500)) next.guests = "1 to 500 guests.";
    const minutes = Math.round(Number(duration));
    if (!(minutes >= 15 && minutes <= 720)) next.duration = "15 to 720 minutes.";
    if (!date) next.date = "Pick the date.";
    if (!/^\d{2}:\d{2}$/.test(time)) next.time = "Pick the time.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    try {
      const created = await posOrdersApi.createBooking({
        counterId,
        tableId: tableId || undefined,
        guestName: guestName.trim(),
        mobile: mobile.trim() || undefined,
        guests: guestCount,
        // The time is Bangladesh time.
        reservedFor: `${date}T${time}:00+06:00`,
        durationMin: minutes,
        note: note.trim() || undefined,
      });
      onCreated(created);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New Table Booking"
      description="The table shows as Reserved on the floor from an hour before the booking."
      size="lg"
      onSubmit={() => void submit()}
      footer={
        <>
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={saving}>
            Book Table
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Counter"
          required
          error={errors.counterId}
          value={counterId}
          onChange={(e) => {
            setCounterId(e.target.value);
            setTableId("");
          }}
          options={counters.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))}
        />
        <SelectField
          label="Table"
          hint={tables.length ? undefined : "This counter has no tables. Staff will seat the guests."}
          value={tableId}
          onChange={(e) => setTableId(e.target.value)}
          options={[{ value: "", label: "Any table" }, ...tables.map((t) => ({ value: t.id, label: `${t.tableName}${t.floorName ? ` · ${t.floorName}` : ""}${t.capacity ? ` (${t.capacity} seats)` : ""}` }))]}
        />
        <TextField label="Guest Name" required maxLength={150} error={errors.guestName} value={guestName} onChange={(e) => setGuestName(e.target.value)} />
        <TextField label="Mobile" maxLength={30} inputMode="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} />
        <TextField label="Date" type="date" required error={errors.date} value={date} onChange={(e) => setDate(e.target.value)} />
        <TextField label="Time" type="time" required error={errors.time} value={time} onChange={(e) => setTime(e.target.value)} />
        <TextField label="Guests" type="number" min={1} max={500} required error={errors.guests} value={guests} onChange={(e) => setGuests(e.target.value)} />
        <TextField label="Duration (minutes)" type="number" min={15} max={720} step={15} required error={errors.duration} value={duration} onChange={(e) => setDuration(e.target.value)} />
        <TextField label="Note" className="sm:col-span-2" maxLength={300} placeholder="Birthday, high chair, window seat…" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </Dialog>
  );
}
