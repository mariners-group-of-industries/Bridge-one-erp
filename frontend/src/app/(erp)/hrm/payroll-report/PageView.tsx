"use client";

import { useEffect, useState } from "react";
import { FileSpreadsheet, Loader2, Printer, Search, X } from "lucide-react";
import { NativeDateInput } from "@/components/ui/date-input";
import { useToast } from "@/components/ui/toast";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { downloadReportCsv, printReport, ReportTable } from "@/features/pos/components/report-table";
import { HrDocumentView, printHrDocuments } from "@/features/hrm/reports/components/hr-document";
import { payrollReportApi, type PayrollReportEmployee } from "@/features/hrm/reports/services/payroll-report.api";
import { PAYROLL_REPORT_TYPES, type HrReportResult, type PayrollReportTypeId } from "@/features/hrm/reports/types";

const today = () => new Date().toISOString().slice(0, 10);
const dmy = (iso: string) => iso.split("-").reverse().join("/");
const labelCls = "mb-1 block text-xs font-medium text-ink-muted";
const controlCls =
  "h-9 w-full rounded border border-line bg-surface px-2.5 text-xs text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20";
const btnCls =
  "inline-flex h-9 items-center gap-1.5 rounded px-4 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 disabled:opacity-60 cursor-pointer";

type TypeInfo = (typeof PAYROLL_REPORT_TYPES)[number];
const typeInfo = (id: PayrollReportTypeId): TypeInfo => PAYROLL_REPORT_TYPES.find((t) => t.id === id)!;
const isDocument = (t: TypeInfo) => "document" in t && t.document === true;
const needsEmployee = (t: TypeInfo) => "needsEmployee" in t && t.needsEmployee === true;

export default function PayrollReportView() {
  const toast = useToast();
  const options = useResource("hrm-payroll-report-options", payrollReportApi.options);
  const [type, setType] = useState<PayrollReportTypeId>("EMPLOYEE");
  const [officeId, setOfficeId] = useState("");
  const [department, setDepartment] = useState("");
  const [employee, setEmployee] = useState<PayrollReportEmployee | null>(null);
  const [employeeText, setEmployeeText] = useState("");
  const [matches, setMatches] = useState<PayrollReportEmployee[]>([]);
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today());
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [shown, setShown] = useState<{ data: HrReportResult; title: string; subtitle: string } | null>(null);

  const info = typeInfo(type);

  // Employee search (debounced).
  useEffect(() => {
    const text = employeeText.trim();
    if (employee && text === `${employee.code} · ${employee.name}`) return;
    const timer = window.setTimeout(() => {
      payrollReportApi
        .employees(text, officeId || undefined)
        .then(setMatches)
        .catch(() => setMatches([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [employeeText, officeId, employee]);

  const pickEmployee = (text: string) => {
    setEmployeeText(text);
    setEmployee(matches.find((m) => `${m.code} · ${m.name}` === text) ?? null);
  };

  const run = async () => {
    if (info.period === "range" && (!from || !to || from > to)) {
      toast.error("Choose a valid date range.");
      return;
    }
    if (info.period === "date" && !to) {
      toast.error("Choose a date.");
      return;
    }
    if (needsEmployee(info) && !employee) {
      toast.error("Select an employee for this document.");
      return;
    }
    setLoading(true);
    try {
      const data = await payrollReportApi.run({
        type,
        from: info.period === "range" ? from : to,
        to,
        officeId: officeId || undefined,
        department: department || undefined,
        employeeId: employee?.id,
      });
      const office = options.data?.offices.find((o) => o.id === officeId);
      const period = info.period === "range" ? `${dmy(from)} to ${dmy(to)}` : info.period === "date" ? `As of ${dmy(to)}` : "";
      setShown({
        data,
        title: `Payroll Report: ${info.label}`,
        subtitle: [period, office?.name, department, employee ? `${employee.code} · ${employee.name}` : ""].filter(Boolean).join(" · "),
      });
      setSearch("");
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  const q = search.trim().toLowerCase();
  const visible: HrReportResult | null = shown
    ? q
      ? { ...shown.data, rows: shown.data.rows.filter((r) => Object.values(r).some((v) => String(v).toLowerCase().includes(q))), totals: {} }
      : shown.data
    : null;
  const documents = shown?.data.documents ?? [];

  return (
    <div className="min-h-[calc(100vh-3.5rem)] space-y-4 bg-canvas p-4 sm:p-6">
      <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">Payroll Report</h1>

      <form
        className="grid grid-cols-1 items-end gap-3 rounded border border-line bg-surface p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-6"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <label className="lg:col-span-2">
          <span className={labelCls}>
            View By <span className="text-rose-600">*</span>
          </span>
          <select
            value={type}
            onChange={(e) => {
              setType(e.target.value as PayrollReportTypeId);
              setShown(null);
            }}
            className={controlCls}
          >
            {PAYROLL_REPORT_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Office</span>
          <select value={officeId} onChange={(e) => setOfficeId(e.target.value)} className={controlCls}>
            <option value="">All</option>
            {(options.data?.offices ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Department</span>
          <select value={department} onChange={(e) => setDepartment(e.target.value)} className={controlCls}>
            <option value="">All</option>
            {(options.data?.departments ?? []).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <div className="lg:col-span-2">
          <label htmlFor="payroll-report-employee" className={labelCls}>
            Employee {needsEmployee(info) && <span className="text-rose-600">*</span>}
          </label>
          <div className="relative">
            <input
              id="payroll-report-employee"
              list="payroll-report-employees"
              value={employeeText}
              onChange={(e) => pickEmployee(e.target.value)}
              placeholder={needsEmployee(info) ? "Search by ID or name" : "All employees"}
              autoComplete="off"
              className={`${controlCls} pr-9`}
            />
            <datalist id="payroll-report-employees">
              {matches.map((m) => (
                <option key={m.id} value={`${m.code} · ${m.name}`}>
                  {[m.designation, m.active ? "" : "Inactive"].filter(Boolean).join(" · ")}
                </option>
              ))}
            </datalist>
            {employeeText && (
              <button
                type="button"
                onClick={() => {
                  setEmployeeText("");
                  setEmployee(null);
                }}
                aria-label="Clear employee"
                className="absolute top-1/2 right-1 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded text-ink-muted hover:bg-control hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/20 cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
        </div>
        {info.period === "range" && (
          <div>
            <span className={labelCls}>From Date</span>
            <NativeDateInput value={from} onChange={(e) => setFrom(e.target.value)} className={controlCls} aria-label="From date" />
          </div>
        )}
        {info.period !== "none" && (
          <div>
            <span className={labelCls}>{info.period === "date" ? "As of Date" : "To Date"}</span>
            <NativeDateInput value={to} onChange={(e) => setTo(e.target.value)} className={controlCls} aria-label={info.period === "date" ? "As of date" : "To date"} />
          </div>
        )}
        <button type="submit" disabled={loading} className={`${btnCls} justify-center bg-blue-600 text-white hover:bg-blue-700 lg:col-start-6`}>
          {loading && <Loader2 className="size-3.5 animate-spin" />}
          View
        </button>
      </form>

      {options.error && <p className="text-xs text-rose-600">{options.error.message}</p>}

      {shown && visible && (
        <section className="space-y-3" aria-label={shown.title}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">{shown.title}</h2>
              {shown.subtitle && <p className="text-xs text-ink-muted">{shown.subtitle}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!isDocument(info) && (
                <label className="relative">
                  <span className="sr-only">Search the report</span>
                  <Search aria-hidden className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-ink-faint" />
                  <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" className={`${controlCls} w-52 pl-8`} />
                </label>
              )}
              <button type="button" onClick={() => downloadReportCsv(visible, shown.title)} className={`${btnCls} border border-line bg-surface text-ink hover:bg-control`}>
                <FileSpreadsheet className="size-3.5 text-emerald-600" /> Excel
              </button>
              <button
                type="button"
                onClick={() => {
                  const printed = documents.length ? printHrDocuments(documents, shown.title) : printReport(visible, shown.title, shown.subtitle);
                  if (!printed) toast.error("Allow pop-ups to print the report.");
                }}
                className={`${btnCls} border border-line bg-surface text-ink hover:bg-control`}
              >
                <Printer className="size-3.5" /> {documents.length ? "Print Document" : "Print / PDF"}
              </button>
            </div>
          </div>
          {visible.note && <p className="rounded border border-line bg-control/40 px-3 py-2 text-xs text-ink-muted">{visible.note}</p>}
          {documents.map((doc) => (
            <HrDocumentView key={doc.id + doc.reference} doc={doc} />
          ))}
          {(!documents.length || shown.data.columns.length > 4) && <ReportTable data={visible} />}
        </section>
      )}
    </div>
  );
}
