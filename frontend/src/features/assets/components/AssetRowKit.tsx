"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { ModalDialog } from "@/components/purchase/ModalDialog";
import { ConfirmPrompt } from "@/components/purchase/ConfirmPrompt";
import { Spinner } from "@/components/ui/spinner";
import { assetInputCls, assetSelectCls } from "./AssetErpUi";

type Tone = "default" | "neutral" | "danger" | "success" | "primary" | "warn";
const TONE: Record<Tone, string> = {
  default: "text-ink-muted hover:bg-control hover:text-ink",
  neutral: "text-ink-muted hover:bg-control hover:text-ink",
  danger: "text-ink-muted hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10",
  success: "text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/10",
  primary: "text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/10",
  warn: "text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-500/10",
};

/** Icon button (or Link when href is supplied) for a table's Action column (sized by .row-actions). */
export function AssetIconAction({
  icon,
  label,
  onClick,
  href,
  tone = "default",
  disabled = false,
  busy = false,
}: {
  icon: ReactNode;
  label: string;
  onClick?: () => void;
  href?: string;
  tone?: Tone;
  disabled?: boolean;
  busy?: boolean;
}) {
  const cls = `inline-flex size-6 items-center justify-center rounded transition-colors disabled:pointer-events-none disabled:opacity-30 [&_svg]:size-3.5 ${TONE[tone]}`;
  if (href && !disabled && !busy) {
    return (
      <Link href={href} title={label} aria-label={label} className={cls}>
        {icon}
      </Link>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      title={label}
      aria-label={label}
      className={cls}
    >
      {busy ? <Spinner className="size-3" /> : icon}
    </button>
  );
}

/** The Action cell: icon buttons side by side, compact. */
export function AssetRowActions({ children }: { children: ReactNode }) {
  return <div className="row-actions flex items-center justify-center">{children}</div>;
}

export interface EditField {
  name: string;
  label: string;
  type?: "text" | "number" | "date" | "textarea" | "select" | "checkbox";
  options?: { value: string; label: string }[];
  required?: boolean;
  min?: number;
  max?: number;
  step?: string;
  /** Full width in the two-column form. */
  wide?: boolean;
}

/**
 * Edit dialog built from a field list. Values come in and go out as strings / booleans;
 * the caller converts and saves. Save shows a spinner and the dialog stays open on error.
 */
export function AssetEditModal({
  open,
  title,
  fields,
  initial,
  onClose,
  onSave,
  saveLabel = "Save",
}: {
  open: boolean;
  title: string;
  fields: EditField[];
  initial: Record<string, string | boolean>;
  onClose: () => void;
  onSave: (values: Record<string, string | boolean>) => Promise<void>;
  saveLabel?: string;
}) {
  const [values, setValues] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [seen, setSeen] = useState(initial);
  // Reload the form when another record is opened.
  if (seen !== initial) {
    setSeen(initial);
    setValues(initial);
  }
  if (!open) return null;
  const missing = fields.find((f) => f.required && !String(values[f.name] ?? "").trim());
  return (
    <ModalDialog isOpen onClose={() => !saving && onClose()} title={title} maxWidth="xl">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (missing) return;
          setSaving(true);
          try {
            await onSave(values);
          } finally {
            setSaving(false);
          }
        }}
        className="space-y-4"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {fields.map((f) => {
            const v = values[f.name];
            const set = (next: string | boolean) => setValues((prev) => ({ ...prev, [f.name]: next }));
            return (
              <label key={f.name} className={`block text-xs font-semibold text-ink-muted ${f.wide || f.type === "textarea" ? "sm:col-span-2" : ""}`}>
                {f.type === "checkbox" ? (
                  <span className="mt-5 inline-flex items-center gap-2">
                    <input type="checkbox" checked={v === true} onChange={(e) => set(e.target.checked)} />
                    {f.label}
                  </span>
                ) : (
                  <>
                    {f.label} {f.required && <span className="text-rose-600">*</span>}
                    {f.type === "select" ? (
                      <select value={String(v ?? "")} onChange={(e) => set(e.target.value)} className={`${assetSelectCls} mt-1`}>
                        {(f.options ?? []).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : f.type === "textarea" ? (
                      <textarea value={String(v ?? "")} onChange={(e) => set(e.target.value)} rows={3} className={`${assetInputCls} mt-1 h-auto py-1.5`} />
                    ) : (
                      <input
                        type={f.type ?? "text"}
                        value={String(v ?? "")}
                        min={f.min}
                        max={f.max}
                        step={f.step}
                        onChange={(e) => set(e.target.value)}
                        className={`${assetInputCls} mt-1`}
                      />
                    )}
                  </>
                )}
              </label>
            );
          })}
        </div>
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <button type="button" onClick={onClose} disabled={saving} className="h-8 rounded border border-line px-3 text-xs font-medium text-ink hover:bg-control disabled:opacity-50">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || !!missing}
            title={missing ? `${missing.label} is required` : undefined}
            className="inline-flex h-8 items-center gap-1.5 rounded bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {saving && <Spinner className="size-3.5" />}
            {saveLabel}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}

export interface DetailSpec {
  title: string;
  /** Optional subtitle shown below the dialog heading. */
  subtitle?: string;
  /** Optional link to open the full record/asset profile. */
  openHref?: string;
  /** Label / value pairs shown in two columns. */
  info: [string, ReactNode][];
  /** Optional line table. */
  table?: { columns: string[]; rows: ReactNode[][]; alignRight?: number[] };
  /** Optional custom content below info/table. */
  extra?: ReactNode;
  footer?: ReactNode;
}

/** Read-only view of a record: its fields and its lines. */
export function AssetDetailModal({ spec, onClose }: { spec: DetailSpec | null; onClose: () => void }) {
  if (!spec) return null;
  return (
    <ModalDialog isOpen onClose={onClose} title={spec.title} maxWidth="4xl">
      <div className="space-y-4">
        {spec.subtitle && <p className="-mt-2 text-xs text-ink-muted">{spec.subtitle}</p>}
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2">
          {spec.info.map(([label, value]) => (
            <div key={label} className="grid grid-cols-[150px_1fr] gap-2 border-b border-line/50 py-1">
              <dt className="font-semibold text-ink-muted">{label}</dt>
              <dd className="min-w-0 break-words text-ink">{value === null || value === undefined || value === "" ? "—" : value}</dd>
            </div>
          ))}
        </dl>
        {spec.table && (
          <div className="overflow-x-auto rounded border border-line">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-line bg-[#edf3fb] text-left text-[11px] font-semibold dark:bg-blue-950/40">
                  {spec.table.columns.map((c, i) => (
                    <th key={c} className={`px-2 py-1.5 ${spec.table!.alignRight?.includes(i) ? "text-right" : ""}`}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {spec.table.rows.length === 0 ? (
                  <tr>
                    <td colSpan={spec.table.columns.length} className="px-2 py-4 text-center text-ink-faint">
                      Nothing to show.
                    </td>
                  </tr>
                ) : (
                  spec.table.rows.map((row, r) => (
                    <tr key={r} className="border-b border-line/60 last:border-0">
                      {row.map((cell, i) => (
                        <td key={i} className={`px-2 py-1 ${spec.table!.alignRight?.includes(i) ? "text-right tabular-nums" : ""}`}>
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
        {spec.extra}
        {spec.openHref && (
          <div className="flex justify-end border-t border-line pt-3">
            <Link
              href={spec.openHref}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <ExternalLink className="size-3.5" /> Open Full Asset Profile
            </Link>
          </div>
        )}
        {spec.footer}
      </div>
    </ModalDialog>
  );
}

/** Yes / no confirmation for delete and similar actions (spinner while it runs). */
export function AssetConfirm({
  open,
  question,
  detail,
  onNo,
  onYes,
}: {
  open: boolean;
  question: string;
  detail?: string;
  onNo: () => void;
  onYes: () => void | Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  return (
    <ConfirmPrompt
      open={open}
      question={question}
      detail={detail}
      pending={pending}
      onNo={onNo}
      onYes={async () => {
        setPending(true);
        try {
          await onYes();
        } finally {
          setPending(false);
        }
      }}
    />
  );
}
