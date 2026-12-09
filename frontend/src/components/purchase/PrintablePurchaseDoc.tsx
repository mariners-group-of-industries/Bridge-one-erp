"use client";

import React, { useEffect, useRef, useState } from "react";
import { Download, ExternalLink, Printer } from "lucide-react";
import { PrintFrame, PrintPageFooter } from "@/components/ui/print-frame";
import { PrintLetterhead } from "@/components/ui/print-letterhead";
import { apiRequest } from "@/lib/api/client";
import type { BusinessUnitDto, TermDto } from "@/features/configuration/business-config/company-profile/types";

export interface PrintHeaderContext {
  company?: {
    name?: string;
    businessUnitName?: string;
    address?: string;
    phone?: string;
    email?: string;
    website?: string;
  };
  officesById?: Record<
    string,
    {
      id?: string;
      name?: string;
      address?: string;
      phone?: string;
      email?: string;
    }
  >;
}

export interface PrintableColumn {
  header: string;
  align?: "left" | "center" | "right";
  widthClass?: string;
}

export interface PrintableSignature {
  roleLabel: string;
  name?: string;
  designation?: string;
  mobile?: string;
}

export interface PrintablePurchaseDocProps {
  context?: PrintHeaderContext | null;
  officeId?: string;
  officeName?: string;
  title: string;
  metaLeft: [string, string][];
  metaRight: [string, string][];
  columns: PrintableColumn[];
  rows: (string | number)[][];
  totalRows?: (string | number)[][];
  /** "Label: value" lines under the table (e.g. Amount in Words). */
  notes?: [string, string][];
  /** Right-aligned summary totals under the table (e.g. Item Price, Discount, Purchase Total). */
  summaryRows?: { label: string; value: string; bold?: boolean }[];
  /** Explicit Terms & Conditions lines; when omitted, loaded from Configuration if `termsDomain` is set. */
  terms?: string[];
  /** Configuration Terms domain (`PURCHASE` | `SALES`). Leave unset if no terms apply. */
  termsDomain?: "PURCHASE" | "SALES";
  /** Configuration document type filter (e.g. `PURCHASE_ORDER`, `PURCHASE_RECEIVE`, `REQUEST_FOR_QUOTATION`). */
  termsDocumentType?: string;
  signatures?: [PrintableSignature, PrintableSignature, PrintableSignature];
}

let cachedUnitId: string | null = null;
let loadingUnitId: Promise<string | null> | null = null;
const termsCache = new Map<string, TermDto[]>();
const termsInflight = new Map<string, Promise<TermDto[]>>();

function fetchTermsForDomain(domain: "PURCHASE" | "SALES"): Promise<TermDto[]> {
  if (termsCache.has(domain)) return Promise.resolve(termsCache.get(domain)!);
  const existing = termsInflight.get(domain);
  if (existing) return existing;

  const p = (async () => {
    loadingUnitId ??= apiRequest<BusinessUnitDto[]>("/api/configuration/business-units")
      .then((units) => {
        cachedUnitId = units[0]?.id ?? null;
        return cachedUnitId;
      })
      .catch(() => null);
    const buId = cachedUnitId ?? (await loadingUnitId);
    if (!buId) return [];
    const list = await apiRequest<TermDto[]>(
      `/api/configuration/business-units/${encodeURIComponent(buId)}/terms?domain=${encodeURIComponent(domain)}`,
    ).catch(() => []);
    termsCache.set(domain, list);
    return list;
  })();

  termsInflight.set(domain, p);
  return p;
}

function useConfiguredTerms(domain?: "PURCHASE" | "SALES", documentType?: string, explicitTerms?: string[]): string[] {
  const [loaded, setLoaded] = useState<TermDto[]>(() => (domain ? termsCache.get(domain) ?? [] : []));
  useEffect(() => {
    if (!domain || explicitTerms !== undefined) return;
    let live = true;
    void fetchTermsForDomain(domain).then((list) => {
      if (live) setLoaded(list);
    });
    return () => {
      live = false;
    };
  }, [domain, explicitTerms]);

  if (explicitTerms !== undefined) return explicitTerms.filter((t) => t.trim().length > 0);
  if (!domain) return [];
  return loaded
    .filter((t) => t.isDefault || (documentType ? (t.documentTypes as string[]).includes(documentType) : false))
    .map((t) => t.content.trim())
    .filter(Boolean);
}

export function fmtPrintDate(raw?: string | null): string {
  if (!raw) return "";
  const ymd = raw.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    const [y, m, d] = ymd.split("-");
    return `${d}/${m}/${y}`;
  }
  return raw;
}

export function fmtPrintNum(val: unknown, digits = 2): string {
  const n = Number(val ?? 0);
  return Number.isFinite(n)
    ? n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })
    : "0.00";
}

/** Unified ERP print sheet matching the formal Purchase PDF letterhead, bordered boxes & 3-signer footer. */
export function PrintablePurchaseDoc({
  context,
  officeId,
  officeName,
  title,
  metaLeft,
  metaRight,
  columns,
  rows,
  totalRows,
  notes,
  summaryRows,
  terms,
  termsDomain,
  termsDocumentType,
  signatures = [
    { roleLabel: "Prepared By" },
    { roleLabel: "Approved By" },
    { roleLabel: "Received By" },
  ],
}: PrintablePurchaseDocProps) {
  const resolvedTerms = useConfiguredTerms(termsDomain, termsDocumentType, terms);
  const officeInfo = officeId && context?.officesById ? context.officesById[officeId] : undefined;
  const companyName = context?.company?.name || context?.company?.businessUnitName || "";
  const resolvedOffice = officeInfo?.name || officeName || context?.company?.businessUnitName || "";
  const businessUnitName = context?.company?.businessUnitName || "";
  const address = officeInfo?.address || context?.company?.address || "";
  const phone = officeInfo?.phone || context?.company?.phone || "";
  const email = officeInfo?.email || context?.company?.email || "";
  const website = context?.company?.website || "";

  return (
    <PrintFrame>
    {/* On paper the sheet is one A4 page tall (less the frame margins), so the signatures sit at its foot. */}
    <div className="bg-white p-6 text-black space-y-3 border border-slate-300 rounded-none print:p-0 print:border-0 print:space-y-2.5 print:flex print:min-h-[262mm] print:flex-col font-sans">
      {/* 1–2. Company letterhead with the logo, and the boxed document title (as on the Sales PDFs). */}
      <PrintLetterhead
        title={title}
        info={{
          companyName,
          officeName: [resolvedOffice, businessUnitName && ![companyName, resolvedOffice].some((n) => n.toLowerCase() === businessUnitName.toLowerCase()) ? businessUnitName : ""].filter(Boolean).join(" · "),
          address,
          phone,
          email,
        }}
      >
        {website && <>Website: {website}</>}
      </PrintLetterhead>

      {/* 3. Bordered 2-Column Metadata Box with Perfectly Aligned Fields */}
      <div className="border border-slate-800 rounded-[2px] bg-white p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-[11px] text-slate-900 leading-snug">
        <div className="space-y-0.5">
          {metaLeft.map(([label, value], idx) => (
            <div key={idx} className="grid grid-cols-[135px_1fr] gap-1 items-start">
              <span className="font-semibold text-slate-700">{label}</span>
              <span className="font-medium text-slate-950 break-words">: {value || "-"}</span>
            </div>
          ))}
        </div>
        <div className="space-y-0.5">
          {metaRight.map(([label, value], idx) => (
            <div key={idx} className="grid grid-cols-[130px_1fr] gap-1 items-start">
              <span className="font-semibold text-slate-700">{label}</span>
              <span className="font-medium text-slate-950 break-words">: {value || "-"}</span>
            </div>
          ))}
        </div>
      </div>

      {/* 4. Crisp Black-Bordered Line Items Table */}
      <div className="overflow-x-auto my-1.5">
        <table className="w-full border-collapse border border-slate-800 text-[11px] text-slate-950">
          <thead>
            <tr className="bg-[#e9ecef] font-bold text-slate-900 text-[10.5px]">
              {columns.map((col, idx) => (
                <th
                  key={idx}
                  className={`border border-slate-800 px-2 py-1.5 ${
                    col.align === "right"
                      ? "text-right"
                      : col.align === "center"
                        ? "text-center"
                        : "text-left"
                  } ${col.widthClass ?? ""}`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="border border-slate-800 px-3 py-3 text-center text-slate-500 italic">
                  No line items found
                </td>
              </tr>
            ) : (
              rows.map((row, rIdx) => (
                <tr key={rIdx} className={rIdx % 2 === 1 ? "bg-slate-50/40" : ""}>
                  {row.map((cell, cIdx) => {
                    const align = columns[cIdx]?.align ?? "left";
                    return (
                      <td
                        key={cIdx}
                        className={`border border-slate-800 px-2 py-1 align-middle ${
                          align === "right"
                            ? "text-right tabular-nums font-mono text-[10.5px]"
                            : align === "center"
                              ? "text-center"
                              : "text-left"
                        }`}
                      >
                        {cell}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
          {totalRows && totalRows.length > 0 && (
            <tfoot>
              {totalRows.map((row, tIdx) => (
                <tr key={tIdx} className="font-bold bg-[#f1f3f5] text-slate-950">
                  {row.map((cell, cIdx) => {
                    const align = columns[cIdx]?.align ?? "left";
                    return (
                      <td
                        key={cIdx}
                        className={`border border-slate-800 px-2 py-1.5 ${
                          align === "right"
                            ? "text-right tabular-nums font-mono text-[10.5px]"
                            : align === "center"
                              ? "text-center"
                              : "text-left"
                        }`}
                      >
                        {cell}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tfoot>
          )}
        </table>
      </div>

      {((notes && notes.length > 0) || (summaryRows && summaryRows.length > 0)) && (
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 pt-1 text-[11px] text-slate-900">
          <div className="space-y-0.5 flex-1">
            {notes?.map(([label, value]) => (
              <p key={label}>
                <span className="font-semibold">{label}:</span> {value}
              </p>
            ))}
          </div>
          {summaryRows && summaryRows.length > 0 && (
            <div className="w-64 shrink-0 space-y-0.5 text-[11px] sm:ml-auto">
              {summaryRows.map((row) => (
                <div
                  key={row.label}
                  className={`flex justify-between gap-4 ${row.bold ? "border-t border-slate-800 pt-1 mt-1 font-bold text-slate-950" : ""}`}
                >
                  <span className={row.bold ? "font-bold" : "font-medium text-slate-700"}>{row.label}:</span>
                  <span className="tabular-nums font-mono text-right">{row.value}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {resolvedTerms.length > 0 && (
        <div className="pt-2 text-[11px] leading-snug text-slate-900 space-y-1">
          <div className="font-bold text-slate-950">Terms &amp; Condition:</div>
          <ol className="space-y-0.5 pl-0 list-none">
            {resolvedTerms.map((text, idx) => (
              <li key={idx}>
                <span className="font-bold">{idx + 1}.</span> {text}
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* 5. 3-Column Signature Block */}
      <div className="pt-14 grid grid-cols-3 gap-8 text-[10.5px] leading-tight text-slate-900 print:mt-auto print:break-inside-avoid">
        {signatures.map((slot, idx) => (
          <div key={idx} className="min-w-0">
            <div className="border-t border-slate-800 w-36 pt-1 font-bold text-slate-950">{slot.roleLabel}</div>
            <div className="text-slate-700">Name: <span className="text-slate-950 font-medium">{slot.name || ""}</span></div>
            <div className="text-slate-700">Designation: <span className="text-slate-950">{slot.designation || ""}</span></div>
            <div className="text-slate-700">Mobile: <span className="text-slate-950">{slot.mobile || ""}</span></div>
          </div>
        ))}
      </div>

      {/* 6. Document Footer: Made by BridgeOne, pinned to the bottom of every printed page */}
      <PrintPageFooter className="pt-4 mt-3 border-slate-300 text-[10px] text-slate-500 font-medium tracking-tight" />
    </div>
    </PrintFrame>
  );
}

export function PurchasePrintToolbar({
  pdfUrl,
  onClose,
  canExportPdf = true,
}: {
  pdfUrl: string;
  onClose: () => void;
  canExportPdf?: boolean;
}) {
  const toolbarRef = useRef<HTMLDivElement>(null);

  const handlePrint = () => {
    const sheet = toolbarRef.current?.closest("[data-print-sheet]");
    if (!sheet || typeof document === "undefined") {
      const originalTitle = document.title;
      document.title = "";
      window.print();
      setTimeout(() => {
        document.title = originalTitle;
      }, 1500);
      return;
    }

    // Print via a clean hidden iframe (the same mechanism as POS receipt printing)
    // so dialog scroll boxes, overlays, or modal stacking never blank out the voucher.
    const bodyEl = sheet.querySelector("[data-print-body]") ?? sheet;
    const clone = bodyEl.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(".print\\:hidden, [data-print-toolbar]").forEach((el) => el.remove());

    const headStyles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
      .map((node) => node.outerHTML)
      .join("\n");

    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.setAttribute("aria-hidden", "true");
    document.body.appendChild(iframe);

    const cleanup = () => window.setTimeout(() => iframe.remove(), 2_000);
    const idoc = iframe.contentDocument ?? iframe.contentWindow?.document;
    if (!idoc || !iframe.contentWindow) {
      iframe.remove();
      window.print();
      return;
    }

    idoc.open();
    idoc.write(`<!doctype html>
<html class="light">
<head>
  <meta charset="utf-8" />
  <base href="${window.location.origin}/" />
  ${headStyles}
  <style>
    @page { size: A4 portrait; margin: 0; }
    html, body {
      background: #ffffff !important;
      color: #0f172a !important;
      margin: 0 !important;
      padding: 0 !important;
      height: auto !important;
      overflow: visible !important;
    }
    .print-frame { display: table !important; width: 100% !important; border-collapse: collapse; }
    .print-frame > thead { display: table-header-group !important; }
    .print-frame > tfoot { display: table-footer-group !important; }
    .print-frame > tbody { display: table-row-group !important; }
    .print-frame > * > tr { display: table-row !important; }
    .print-frame > * > tr > td { display: table-cell !important; padding: 0 14mm !important; }
    .print-frame-top { height: 10mm !important; }
    .print-frame-bottom { height: 18mm !important; }
    .print-page-footer { position: fixed; left: 0; right: 0; bottom: 0; padding: 2mm 14mm 7mm !important; background: #ffffff; }
    .auto-letterhead { display: block !important; }
    body:has(.print-letterhead:not(.auto-letterhead)) .auto-letterhead { display: none !important; }
  </style>
</head>
<body class="bg-white text-slate-950">
  ${clone.outerHTML}
</body>
</html>`);
    idoc.close();

    const trigger = () => {
      const links = Array.from(idoc.querySelectorAll('link[rel="stylesheet"]'));
      const images = Array.from(idoc.images);
      const waitSheet = (el: Element) =>
        (el as HTMLLinkElement).sheet
          ? Promise.resolve()
          : new Promise<void>((done) => {
              el.addEventListener("load", () => done(), { once: true });
              el.addEventListener("error", () => done(), { once: true });
            });
      const waitImg = (img: HTMLImageElement) =>
        img.complete
          ? Promise.resolve()
          : new Promise<void>((done) => {
              img.onload = img.onerror = () => done();
            });
      const safety = new Promise<void>((done) => window.setTimeout(done, 1500));
      void Promise.race([Promise.all([...links.map(waitSheet), ...images.map(waitImg)]), safety]).then(() => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } finally {
          cleanup();
        }
      });
    };

    iframe.onload = () => window.setTimeout(trigger, 60);
    if (idoc.readyState === "complete") {
      window.setTimeout(trigger, 80);
    }
  };

  return (
    <div ref={toolbarRef} data-print-toolbar className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-200 print:hidden">
      <button
        type="button"
        onClick={onClose}
        className="px-3.5 py-1.5 border border-slate-200 rounded text-slate-600 hover:bg-slate-50 text-xs font-medium"
      >
        Close
      </button>
      {canExportPdf && (
        <>
          <a
            href={`${pdfUrl}${pdfUrl.includes("?") ? "&" : "?"}download=1`}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded font-semibold text-xs"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download PDF</span>
          </a>
          <a
            href={pdfUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#2563eb] hover:bg-blue-700 text-white rounded font-semibold text-xs"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open PDF</span>
          </a>
        </>
      )}
      <button
        type="button"
        onClick={handlePrint}
        className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded font-semibold text-xs"
      >
        <Printer className="w-3.5 h-3.5" />
        <span>Print Document</span>
      </button>
    </div>
  );
}

