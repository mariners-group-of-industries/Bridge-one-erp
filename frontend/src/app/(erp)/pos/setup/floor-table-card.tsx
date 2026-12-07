"use client";

import { Bell, Pencil } from "lucide-react";

/** A table of the Floor & Table setup (stored per business unit). */
export interface FloorTable {
  id: string;
  tableName: string;
  capacity: number;
  status: "Available" | "Occupied" | "Reserved";
  isActive: boolean;
}

/** Status colours of the ipos.ibos.io Floor Layout (MUI success / error / warning). */
const TABLE_TONE: Record<FloorTable["status"], { text: string; ring: string; box: string; icon: string }> = {
  Available: { text: "text-[#2E7D32]", ring: "border-[#2E7D32]/20", box: "border-[#D4EDE6] bg-white", icon: "text-[#16A085]" },
  Occupied: { text: "text-[#D32F2F]", ring: "border-[#D32F2F]/20", box: "border-[#F6CFCF] bg-[#FFF5F5]", icon: "text-[#D32F2F]" },
  Reserved: { text: "text-[#ED6C02]", ring: "border-[#ED6C02]/20", box: "border-[#FBDDBF] bg-[#FFF8F1]", icon: "text-[#ED6C02]" },
};
const DOT: Record<FloorTable["status"], string> = { Available: "bg-[#2E7D32]", Occupied: "bg-[#D32F2F]", Reserved: "bg-[#ED6C02]" };

/** Seats around a table: one each side; the rest split over the top and bottom rows. */
function chairLayout(capacity: number) {
  const seats = Math.max(1, Math.floor(capacity) || 1);
  if (seats <= 2) return { top: 0, bottom: 0 };
  const rest = Math.min(seats - 2, 12);
  return { top: Math.ceil(rest / 2), bottom: Math.floor(rest / 2) };
}

function Chair() {
  return <span className="block size-[22px] rounded-[6px] border border-[#CFD8DC] bg-white dark:border-slate-600 dark:bg-slate-800" aria-hidden="true" />;
}

function ChairRow({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <div className="flex items-center justify-center gap-1.5">
      {Array.from({ length: count }, (_, i) => (
        <Chair key={i} />
      ))}
    </div>
  );
}

/** Fork and knife, as on the ipos table tiles. */
function RestaurantIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M11 9H9V2H7v7H5V2H3v7c0 2.12 1.66 3.84 3.75 3.97V22h2.5v-9.03C11.34 12.84 13 11.12 13 9V2h-2zm5-3v8h2.5v8H21V2c-2.76 0-5 2.24-5 4" />
    </svg>
  );
}

export interface FloorTableCardProps {
  table: FloorTable;
  onCycleStatus: () => void;
  onCallWaiter: () => void;
  onEdit: () => void;
  onToggleActive: () => void;
}

/** One table tile of the Floor Layout tab: status, actions, the table with its chairs, name and seats. */
export function FloorTableCard({ table: t, onCycleStatus, onCallWaiter, onEdit, onToggleActive }: FloorTableCardProps) {
  const tone = TABLE_TONE[t.status] ?? TABLE_TONE.Available;
  const { top, bottom } = chairLayout(t.capacity);
  return (
    <div
      className={`flex min-h-[270px] flex-col rounded-2xl border border-[#E6EBF0] bg-white p-[3px] shadow-[0_4px_14px_rgba(0,0,0,0.05)] transition-shadow hover:shadow-[0_6px_18px_rgba(0,0,0,0.08)] dark:border-slate-800 dark:bg-slate-900 ${
        t.isActive ? "" : "opacity-60"
      }`}
    >
      <div className="flex h-7 items-center justify-between pl-0.5 pr-1">
        <button
          type="button"
          onClick={onCycleStatus}
          title="Click to cycle status: Available → Occupied → Reserved"
          className="flex h-6 cursor-pointer items-center"
        >
          <span className={`inline-flex h-[13px] items-center gap-[5px] rounded-full border bg-white pl-px pr-1 dark:bg-slate-900 ${tone.ring}`}>
            <span className={`size-[7px] rounded-full ${DOT[t.status]}`} />
            <span className={`text-[10px] font-bold leading-none ${tone.text}`}>{t.status}</span>
          </span>
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onCallWaiter}
            title="Call waiter service"
            aria-label={`Call waiter to ${t.tableName}`}
            className="grid size-6 cursor-pointer place-items-center rounded-full text-[#CFD8DC] transition hover:bg-slate-100 hover:text-[#90A4AE] dark:hover:bg-slate-800"
          >
            <Bell className="size-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onClick={onEdit}
            title="Edit table"
            aria-label={`Edit ${t.tableName}`}
            className="grid size-6 cursor-pointer place-items-center rounded-full text-[#90A4AE] transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
          >
            <Pencil className="size-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={t.isActive}
            onClick={onToggleActive}
            title={t.isActive ? "Deactivate table" : "Activate table"}
            aria-label={`${t.isActive ? "Deactivate" : "Activate"} ${t.tableName}`}
            className="relative flex h-6 w-10 cursor-pointer items-center justify-center"
          >
            <span className={`h-2.5 w-[26px] rounded-[7px] ${t.isActive ? "bg-[#1976D2]/50" : "bg-black/[0.38]"}`} />
            <span
              className={`absolute size-4 rounded-full shadow-[0_2px_1px_-1px_rgba(0,0,0,0.2),0_1px_1px_rgba(0,0,0,0.14),0_1px_3px_rgba(0,0,0,0.12)] transition-transform ${
                t.isActive ? "translate-x-[7px] bg-[#1976D2]" : "-translate-x-[7px] bg-[#FAFAFA]"
              }`}
            />
          </button>
        </div>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-3 py-3">
        <ChairRow count={top} />
        <div className="flex items-center gap-3">
          <Chair />
          <div className={`grid size-[58px] place-items-center rounded-[10px] border-2 ${tone.box}`}>
            <RestaurantIcon className={`size-[27px] ${tone.icon}`} />
          </div>
          <Chair />
        </div>
        <ChairRow count={bottom} />
      </div>

      <div className="pb-3 text-center">
        <p className="text-[15px] font-extrabold tracking-wide text-[#1F2A44] dark:text-slate-100">{t.tableName}</p>
        <p className="mt-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#90A4AE]">{t.capacity} PERSONS</p>
      </div>
    </div>
  );
}
