"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import type { BusinessUnitDto, CompanyDto } from "@/features/configuration/business-config/company-profile/types";
import { apiRequest } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { resolveBreadcrumbs } from "@/lib/navigation/registry";

/**
 * Company letterhead for printed A4 documents, matching the Sales Delivery PDFs
 * (features/sales/lib/sales-doc-pdf.ts): the company logo on the left, the company,
 * office, address and contact line centred, then the document title in a box.
 *
 * Name, address and contact come from Company Profile and the business unit unless the
 * document passes its own (e.g. the office it was made at). Both APIs are open to every
 * signed-in user, so any module can print it.
 */

export interface LetterheadInfo {
  companyName?: string;
  officeName?: string;
  address?: string;
  phone?: string;
  email?: string;
}

/** "N/A" and blanks in Company Profile are left off the letterhead. */
const real = (value: string | null | undefined) => (value && !/^n\/?a$/i.test(value.trim()) ? value.trim() : undefined);

/**
 * Letterhead details, loaded once per page and shared: a dialog opened and printed a moment
 * later (e.g. Budget's 300 ms print) already has them, and pop-up windows read them too.
 */
let loaded: LetterheadInfo = {};
let loading: Promise<LetterheadInfo> | null = null;

function loadLetterhead(): Promise<LetterheadInfo> {
  loading ??= Promise.all([
    apiRequest<CompanyDto | null>("/api/configuration/company").catch(() => null),
    apiRequest<BusinessUnitDto[]>("/api/configuration/business-units").catch(() => []),
  ]).then(([company, units]) => {
    const unit = units[0];
    loaded = {
      companyName: real(company?.name) ?? real(unit?.name),
      address: real(unit?.address) ?? real(company?.address),
      phone: real(unit?.contactNumber),
      email: real(unit?.email) ?? real(company?.email),
    };
    // A failed load is tried again by the next letterhead.
    if (!loaded.companyName) loading = null;
    return loaded;
  });
  return loading;
}

/** Company Profile and the first business unit (Company Profile values "N/A" are skipped). */
export function useLetterhead(): LetterheadInfo {
  const [info, setInfo] = useState<LetterheadInfo>(loaded);
  useEffect(() => {
    let live = true;
    void loadLetterhead().then((next) => live && setInfo(next));
    return () => {
      live = false;
    };
  }, []);
  return info;
}

// ─── Pop-up print windows (window.open + document.write) ─────────────────────

const esc = (value: string) => value.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** CSS for letterheadHtml(); also sets the paper to A4. Put it in the window's <style>. */
export const LETTERHEAD_PRINT_CSS = `
  @page { size: A4 portrait; margin: 12mm; }
  .lh { display: grid; grid-template-columns: 64px 1fr 64px; align-items: center; gap: 12px; padding-bottom: 8px; border-bottom: 1px solid #333; color: #000; }
  .lh img { width: 56px; height: 56px; object-fit: contain; }
  .lh-text { text-align: center; line-height: 1.3; }
  .lh-name { font-size: 18px; font-weight: 700; letter-spacing: .02em; }
  .lh-office { font-size: 11px; font-weight: 600; }
  .lh-line { font-size: 10px; }
  .lh-title { display: flex; flex-direction: column; align-items: center; gap: 2px; margin: 10px 0 12px; }
  .lh-title span { border: 1px solid #000; padding: 2px 16px; font-size: 13px; font-weight: 700; letter-spacing: .02em; color: #000; }
  .lh-title small { font-size: 10px; font-weight: 700; color: #000; }
`;

/** The letterhead as HTML for a pop-up print window (same look as <PrintLetterhead>). */
export function letterheadHtml(title: string, subtitle?: string, info: LetterheadInfo = {}): string {
  const pick = (key: keyof LetterheadInfo) => info[key]?.trim() || loaded[key] || "";
  const phone = pick("phone");
  const email = pick("email");
  const contact = [phone && `Phone: ${phone}`, email && `Email: ${email}`].filter(Boolean).join(", ");
  const line = (cls: string, text: string) => (text ? `<div class="${cls}">${esc(text)}</div>` : "");
  return `<div class="lh">
    <img src="${window.location.origin}/company-logo.png" alt="" />
    <div class="lh-text">${line("lh-name", pick("companyName"))}${line("lh-office", info.officeName?.trim() ?? "")}${line("lh-line", pick("address"))}${line("lh-line", contact)}</div>
    <span></span>
  </div>
  <div class="lh-title"><span>${esc(title)}</span>${subtitle ? `<small>${esc(subtitle)}</small>` : ""}</div>`;
}

/** Prints a pop-up window once its images (the logo) have loaded, so the letterhead is never blank. */
export function printWhenReady(win: Window) {
  const images = Array.from(win.document.images);
  void Promise.all(images.map((img) => (img.complete ? null : new Promise((done) => (img.onload = img.onerror = done))))).then(() => {
    win.focus();
    win.print();
  });
}

/** Modules whose printed pages and dialogs get the letterhead automatically. */
const LETTERED = /^\/(accounts|inventory|purchase)(\/|$)/;

/**
 * Letterhead printed on top of every Accounts, Inventory and Purchase page or dialog that is
 * printed with the browser (window.print). Titled after the page (its menu name) or the dialog.
 * Hidden on screen, and on paper whenever the document already has its own letterhead
 * (e.g. PrintablePurchaseDoc) — see `.auto-letterhead` in globals.css.
 */
export function ModuleLetterhead({ title }: { title?: string }) {
  const pathname = usePathname() ?? "";
  if (!LETTERED.test(pathname)) return null;
  const page = title ?? resolveBreadcrumbs(pathname).at(-1)?.label;
  return <PrintLetterhead printOnly title={page} className="auto-letterhead" />;
}

export function PrintLetterhead({
  title,
  subtitle,
  info,
  printOnly = false,
  className,
  children,
}: {
  /** Boxed document title ("Journal Voucher", "Purchase Order"); left out when empty. */
  title?: ReactNode;
  /** Small bold line under the title ("(Approved)", a date range). */
  subtitle?: ReactNode;
  /** Overrides the Company Profile values (blank fields fall back to them). */
  info?: LetterheadInfo;
  /** Shown only on paper: for pages that print the screen itself. */
  printOnly?: boolean;
  className?: string;
  /** Extra lines under the title (filters, period). */
  children?: ReactNode;
}) {
  const profile = useLetterhead();
  const pick = (key: keyof LetterheadInfo) => info?.[key]?.trim() || profile[key] || "";
  const companyName = pick("companyName");
  const officeName = info?.officeName?.trim() || "";
  const address = pick("address");
  const contact = [pick("phone") && `Phone: ${pick("phone")}`, pick("email") && `Email: ${pick("email")}`].filter(Boolean).join(", ");

  return (
    <header className={cn("print-letterhead mb-3 bg-white text-black", printOnly && "hidden print:block", className)}>
      <div className="grid grid-cols-[64px_1fr_64px] items-center gap-3 border-b border-black/70 pb-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- printed asset, no optimisation needed */}
        <img src="/company-logo.png" alt="" className="size-14 object-contain" />
        <div className="text-center leading-tight">
          {companyName && <p className="text-lg font-bold tracking-wide">{companyName}</p>}
          {officeName && <p className="text-[11px] font-semibold">{officeName}</p>}
          {address && <p className="text-[10px]">{address}</p>}
          {contact && <p className="text-[10px]">{contact}</p>}
        </div>
        <span aria-hidden="true" />
      </div>
      {title && (
        <div className="mt-2 flex flex-col items-center gap-0.5">
          <p className="border border-black px-4 py-0.5 text-sm font-bold tracking-wide">{title}</p>
          {subtitle && <p className="text-[10px] font-bold">{subtitle}</p>}
        </div>
      )}
      {children && <div className="mt-1.5 text-center text-[10px]">{children}</div>}
    </header>
  );
}
