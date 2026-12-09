import { PAYMENT_LABELS, type PosSale } from "../schemas/pos.schema";

const escapeHtml = (value: string | null | undefined) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const money = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const formatDateTime = (iso?: string | null) => {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
};

function openPreviewOverlay(html: string, onTriggerPrint: () => void): void {
  if (typeof document === "undefined") return;
  document.getElementById("bridgeone-pos-print-preview")?.remove();

  const overlay = document.createElement("div");
  overlay.id = "bridgeone-pos-print-preview";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "POS Receipt Preview");
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,.52);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:16px;";

  const panel = document.createElement("div");
  panel.style.cssText =
    "background:#fff;border-radius:16px;box-shadow:0 24px 60px rgba(15,23,42,.28);width:min(380px,96vw);max-height:92vh;display:flex;flex-direction:column;overflow:hidden;border:1px solid #e2e8f0;";

  const head = document.createElement("div");
  head.style.cssText =
    "display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #e2e8f0;font-family:system-ui,-apple-system,sans-serif;";
  const title = document.createElement("span");
  title.textContent = "80mm POS Slip Preview";
  title.style.cssText = "font-weight:700;font-size:14px;color:#0f172a;";
  const closeX = document.createElement("button");
  closeX.type = "button";
  closeX.textContent = "×";
  closeX.setAttribute("aria-label", "Close print preview");
  closeX.style.cssText =
    "border:0;background:#f1f5f9;color:#475569;width:28px;height:28px;border-radius:8px;font-size:18px;line-height:1;cursor:pointer;";
  head.append(title, closeX);

  const bodyWrap = document.createElement("div");
  bodyWrap.style.cssText =
    "flex:1;overflow:auto;background:#f8fafc;padding:16px;display:flex;justify-content:center;";
  const paper = document.createElement("iframe");
  paper.title = "Receipt paper preview";
  paper.style.cssText =
    "width:80mm;min-height:320px;border:1px solid #cbd5e1;border-radius:4px;background:#fff;box-shadow:0 4px 16px rgba(15,23,42,.08);";
  bodyWrap.appendChild(paper);

  const foot = document.createElement("div");
  foot.style.cssText =
    "display:flex;gap:8px;padding:12px 16px;border-top:1px solid #e2e8f0;background:#fff;font-family:system-ui,-apple-system,sans-serif;";
  const printBtn = document.createElement("button");
  printBtn.type = "button";
  printBtn.textContent = "Print / Save PDF";
  printBtn.style.cssText =
    "flex:1;height:38px;border:0;border-radius:10px;background:#2563eb;color:#fff;font-weight:600;font-size:13px;cursor:pointer;";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.textContent = "Close";
  closeBtn.style.cssText =
    "height:38px;padding:0 16px;border:1px solid #cbd5e1;border-radius:10px;background:#fff;color:#0f172a;font-weight:600;font-size:13px;cursor:pointer;";
  foot.append(closeBtn, printBtn);

  panel.append(head, bodyWrap, foot);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);

  const paperDoc = paper.contentDocument ?? paper.contentWindow?.document;
  if (paperDoc) {
    paperDoc.open();
    paperDoc.write(html);
    paperDoc.close();
    window.setTimeout(() => {
      const h = paperDoc.body?.scrollHeight;
      if (h) paper.style.height = `${Math.max(240, h + 28)}px`;
    }, 40);
  }

  const dismiss = () => {
    window.removeEventListener("keydown", onKey);
    overlay.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") dismiss();
  };
  window.addEventListener("keydown", onKey);
  closeX.onclick = dismiss;
  closeBtn.onclick = dismiss;
  overlay.onclick = (e) => {
    if (e.target === overlay) dismiss();
  };
  printBtn.onclick = () => {
    const win = paper.contentWindow;
    if (win) {
      win.focus();
      win.print();
    } else {
      onTriggerPrint();
    }
  };
}

/** Prints HTML via a real-sized off-screen iframe AND shows an interactive 80mm slip preview so Print never silently vanishes. */
export function printHtmlDocument(html: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.left = "-10000px";
  iframe.style.top = "0";
  iframe.style.width = "80mm";
  iframe.style.height = "297mm";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(iframe);

  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    iframe.remove();
  };

  const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    cleanup();
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  const triggerPrint = () => {
    const win = iframe.contentWindow;
    if (!win) {
      cleanup();
      return;
    }
    try {
      win.onafterprint = cleanup;
      win.focus();
      win.print();
    } finally {
      window.setTimeout(cleanup, 60_000);
    }
  };

  openPreviewOverlay(html, triggerPrint);

  if (doc.readyState === "complete") {
    window.setTimeout(triggerPrint, 120);
  } else {
    iframe.onload = () => window.setTimeout(triggerPrint, 120);
  }
}

const BASE_THERMAL_CSS = `
  @page { size: 80mm auto; margin: 3mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    width: 74mm;
    font-family: ui-monospace, "Cascadia Mono", "SFMono-Regular", Menlo, Consolas, monospace;
    font-size: 11px;
    line-height: 1.35;
    color: #000;
    background: #fff;
  }
  .center { text-align: center; }
  .right { text-align: right; }
  .bold { font-weight: 700; }
  .brand { font-size: 17px; font-weight: 800; letter-spacing: 0.08em; }
  .sub { font-size: 10px; color: #333; }
  .rule { border-top: 1px dashed #000; margin: 6px 0; }
  .rule-solid { border-top: 1.5px solid #000; margin: 6px 0; }
  .meta { display: flex; justify-content: space-between; gap: 6px; font-size: 10.5px; }
  table { width: 100%; border-collapse: collapse; }
  th { font-size: 10px; text-align: left; border-bottom: 1px dashed #000; padding: 3px 0; }
  td { padding: 3px 0; vertical-align: top; }
  .num { text-align: right; white-space: nowrap; }
  .item-name { font-weight: 600; }
  .item-sub { font-size: 9.5px; color: #333; }
  .totals td { padding: 2px 0; }
  .grand td { font-size: 13.5px; font-weight: 800; padding-top: 4px; border-top: 1.5px solid #000; }
  .badge {
    display: inline-block;
    border: 1.5px solid #000;
    padding: 2px 8px;
    font-weight: 800;
    font-size: 12px;
    letter-spacing: 0.06em;
    margin: 4px 0;
  }
  .footer { margin-top: 8px; font-size: 10px; text-align: center; }
  .kot-banner {
    border: 2px solid #000;
    padding: 5px 6px;
    text-align: center;
    margin: 5px 0;
  }
  .kot-table { font-size: 16px; font-weight: 800; }
  .kot-item { font-size: 13px; font-weight: 700; padding: 4px 0; border-bottom: 1px dotted #666; }
  .kot-note { font-size: 11px; font-weight: 600; margin-top: 2px; padding-left: 14px; }
`;

export interface ReceiptPrintOptions {
  brandName?: string;
  counterName?: string;
  footer?: string | null;
  mushakEnabled?: boolean;
  binNumber?: string | null;
}

/** Prints an 80mm thermal customer bill/receipt (with optional NBR Mushak 6.3 header) for a completed POS sale. */
export function printPosReceipt(sale: PosSale, options: ReceiptPrintOptions = {}): void {
  const brand = options.brandName ?? "MARINOZZ";
  const counterLabel = options.counterName || sale.counterName;
  const footer = options.footer || "Thank you for dining at Marinozz! Please visit again.";
  const payLabel = PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod;
  const splitRows =
    sale.paymentSplits && sale.paymentSplits.length > 1
      ? sale.paymentSplits
          .map((sp) => `<tr><td>Paid (${escapeHtml(PAYMENT_LABELS[sp.method] ?? sp.method)})</td><td class="num">${money(sp.amount)}</td></tr>`)
          .join("")
      : `<tr><td>Paid (${escapeHtml(payLabel)})</td><td class="num">${money(sale.paidAmount)}</td></tr>`;

  const linesHtml = sale.lines
    .map(
      (l) => `
      <tr>
        <td>
          <div class="item-name">${escapeHtml(l.itemName)}</div>
          <div class="item-sub">${l.qty} × ${money(l.rate)}${l.discount > 0 ? ` (−${money(l.discount)})` : ""}</div>
        </td>
        <td class="num bold">${money(l.amount)}</td>
      </tr>`,
    )
    .join("");

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Receipt ${escapeHtml(sale.number)}</title>
  <style>${BASE_THERMAL_CSS}</style>
</head>
<body>
  <div class="center">
    ${options.mushakEnabled ? `<div class="sub bold">TAX INVOICE · MUSHAK 6.3</div>` : ""}
    <div class="brand">${escapeHtml(brand)}</div>
    <div class="sub">${escapeHtml(counterLabel)}</div>
    ${options.mushakEnabled && options.binNumber ? `<div class="sub">BIN: ${escapeHtml(options.binNumber)}</div>` : ""}
    ${sale.status === "VOIDED" ? `<div class="badge">VOIDED</div>` : ""}
  </div>
  <div class="rule"></div>
  <div class="meta"><span>Bill No:</span><span class="bold">${escapeHtml(sale.number)}</span></div>
  <div class="meta"><span>Date:</span><span>${escapeHtml(formatDateTime(sale.soldAt))}</span></div>
  <div class="meta"><span>Cashier:</span><span>${escapeHtml(sale.createdBy)}</span></div>
  ${sale.tableRef ? `<div class="meta"><span>Table:</span><span class="bold">${escapeHtml(sale.tableRef)}</span></div>` : ""}
  ${sale.customerName ? `<div class="meta"><span>Guest:</span><span>${escapeHtml(sale.customerName)}</span></div>` : ""}
  ${sale.customerMobile ? `<div class="meta"><span>Mobile:</span><span>${escapeHtml(sale.customerMobile)}</span></div>` : ""}
  <div class="rule"></div>
  <table>
    <thead>
      <tr>
        <th>Item</th>
        <th class="num">Amount</th>
      </tr>
    </thead>
    <tbody>${linesHtml}</tbody>
  </table>
  <div class="rule"></div>
  <table class="totals">
    <tr><td>Subtotal</td><td class="num">${money(sale.subtotal)}</td></tr>
    ${sale.discount > 0 ? `<tr><td>Discount</td><td class="num">−${money(sale.discount)}</td></tr>` : ""}
    ${sale.vatAmount > 0 ? `<tr><td>VAT (${sale.vatPercent}%)</td><td class="num">${money(sale.vatAmount)}</td></tr>` : ""}
    <tr class="grand"><td>TOTAL (BDT)</td><td class="num">${money(sale.total)}</td></tr>
    ${splitRows}
    ${sale.changeAmount > 0 ? `<tr><td class="bold">Change</td><td class="num bold">${money(sale.changeAmount)}</td></tr>` : ""}
  </table>
  <div class="rule"></div>
  <div class="footer">${escapeHtml(footer)}</div>
</body>
</html>`;

  printHtmlDocument(html);
}

export interface PreBillPrintInput {
  brandName?: string;
  counterName: string;
  orderNumber?: string;
  orderType: string;
  tableRef?: string | null;
  customerName?: string | null;
  customerMobile?: string | null;
  subtotal: number;
  discount: number;
  vatPercent: number;
  vatAmount: number;
  total: number;
  amountDue: number;
  footer?: string | null;
  lines: { itemName: string; qty: number; rate: number; discount: number; amount: number }[];
}

/** Prints an 80mm Guest Check / Pre-Bill slip before settlement. */
export function printPosPreBill(bill: PreBillPrintInput): void {
  const brand = bill.brandName ?? "MARINOZZ";
  const footer = bill.footer || "Thank you for dining at Marinozz!";
  const linesHtml = bill.lines
    .map(
      (l) => `
      <tr>
        <td>
          <div class="item-name">${escapeHtml(l.itemName)}</div>
          <div class="item-sub">${l.qty} × ${money(l.rate)}${l.discount > 0 ? ` (−${money(l.discount)})` : ""}</div>
        </td>
        <td class="num bold">${money(l.amount)}</td>
      </tr>`,
    )
    .join("");

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Guest Check</title>
  <style>${BASE_THERMAL_CSS}</style>
</head>
<body>
  <div class="center">
    <div class="brand">${escapeHtml(brand)}</div>
    <div class="sub">${escapeHtml(bill.counterName)}</div>
    <div class="badge">GUEST CHECK / PRE-BILL</div>
  </div>
  <div class="rule"></div>
  ${bill.orderNumber ? `<div class="meta"><span>Order:</span><span class="bold">${escapeHtml(bill.orderNumber)}</span></div>` : ""}
  <div class="meta"><span>Type:</span><span>${escapeHtml(bill.orderType)}</span></div>
  <div class="meta"><span>Printed:</span><span>${escapeHtml(formatDateTime())}</span></div>
  ${bill.tableRef ? `<div class="meta"><span>Table:</span><span class="bold">${escapeHtml(bill.tableRef)}</span></div>` : ""}
  ${bill.customerName ? `<div class="meta"><span>Guest:</span><span>${escapeHtml(bill.customerName)}</span></div>` : ""}
  ${bill.customerMobile ? `<div class="meta"><span>Mobile:</span><span>${escapeHtml(bill.customerMobile)}</span></div>` : ""}
  <div class="rule"></div>
  <table>
    <thead>
      <tr>
        <th>Item</th>
        <th class="num">Amount</th>
      </tr>
    </thead>
    <tbody>${linesHtml}</tbody>
  </table>
  <div class="rule"></div>
  <table class="totals">
    <tr><td>Subtotal</td><td class="num">${money(bill.subtotal)}</td></tr>
    ${bill.discount > 0 ? `<tr><td>Discount</td><td class="num">−${money(bill.discount)}</td></tr>` : ""}
    ${bill.vatAmount > 0 ? `<tr><td>VAT (${bill.vatPercent}%)</td><td class="num">${money(bill.vatAmount)}</td></tr>` : ""}
    <tr class="grand"><td>AMOUNT DUE (BDT)</td><td class="num">${money(bill.amountDue)}</td></tr>
  </table>
  <div class="rule"></div>
  <div class="center sub bold">PRE-BILL — NOT A PAID RECEIPT</div>
  <div class="footer">${escapeHtml(footer)}</div>
</body>
</html>`;

  printHtmlDocument(html);
}

export interface KotPrintInput {
  number: string;
  orderNumber: string;
  orderType: string;
  tableRef?: string | null;
  customerName?: string | null;
  counterName?: string;
  createdBy?: string;
  createdAt?: string;
  lines: { itemName: string; qty: number; note?: string | null }[];
}

/** Prints an 80mm Kitchen Order Ticket (KOT) slip. */
export function printPosKot(ticket: KotPrintInput): void {
  const rows = ticket.lines
    .map(
      (l) => `
      <div class="kot-item">
        <div>${l.qty} × ${escapeHtml(l.itemName)}</div>
        ${l.note ? `<div class="kot-note">NOTE: ${escapeHtml(l.note)}</div>` : ""}
      </div>`,
    )
    .join("");

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>KOT ${escapeHtml(ticket.number)}</title>
  <style>${BASE_THERMAL_CSS}</style>
</head>
<body>
  <div class="center">
    <div class="brand">KITCHEN ORDER</div>
    <div class="sub">${escapeHtml(ticket.counterName ?? "Marinozz Kitchen")}</div>
  </div>
  <div class="kot-banner">
    <div class="kot-table">${escapeHtml(ticket.tableRef ? `TABLE ${ticket.tableRef}` : ticket.orderType)}</div>
    <div class="sub">${escapeHtml(ticket.orderType)}${ticket.customerName ? ` · ${escapeHtml(ticket.customerName)}` : ""}</div>
  </div>
  <div class="meta"><span>KOT:</span><span class="bold">${escapeHtml(ticket.number)}</span></div>
  <div class="meta"><span>Order:</span><span class="bold">${escapeHtml(ticket.orderNumber)}</span></div>
  <div class="meta"><span>Time:</span><span>${escapeHtml(formatDateTime(ticket.createdAt))}</span></div>
  ${ticket.createdBy ? `<div class="meta"><span>By:</span><span>${escapeHtml(ticket.createdBy)}</span></div>` : ""}
  <div class="rule-solid"></div>
  ${rows}
  <div class="rule"></div>
  <div class="center sub">Total items: ${ticket.lines.reduce((t, l) => t + l.qty, 0)}</div>
</body>
</html>`;

  printHtmlDocument(html);
}

export interface GiftVoucherPrintInput {
  voucherCode: string;
  voucherType: string;
  outlet?: string | null;
  customerGroup?: string | null;
  customer?: string | null;
  activationDate?: string | null;
  expiryDate?: string | null;
  amount: number;
  minSalesAmount?: number;
  status?: string | null;
}

/** Prints one or more POS Gift Vouchers as 80mm thermal slips via the POS hidden iframe. */
export function printPosGiftVouchers(vouchers: GiftVoucherPrintInput[], brandName = "MARINOZZ"): void {
  if (vouchers.length === 0) return;
  const slips = vouchers
    .map(
      (v, idx) => `
      <section style="${idx < vouchers.length - 1 ? "page-break-after: always; padding-bottom: 10px;" : ""}">
        <div class="center">
          <div class="brand">${escapeHtml(brandName)}</div>
          <div class="badge">GIFT VOUCHER</div>
          <div class="sub">${escapeHtml(v.voucherType || "POS Gift Voucher")}</div>
        </div>
        <div class="rule-solid"></div>
        <div class="center" style="border: 1.5px dashed #000; padding: 6px 4px; margin: 6px 0;">
          <div class="sub">VOUCHER CODE</div>
          <div style="font-size: 16px; font-weight: 800; letter-spacing: 0.08em;">${escapeHtml(v.voucherCode)}</div>
        </div>
        <div class="meta"><span class="bold">Value (BDT):</span><span class="bold" style="font-size: 14px;">${money(v.amount)}</span></div>
        ${v.minSalesAmount ? `<div class="meta"><span>Min Bill:</span><span>${money(v.minSalesAmount)} BDT</span></div>` : ""}
        ${v.outlet ? `<div class="meta"><span>Outlet:</span><span>${escapeHtml(v.outlet)}</span></div>` : ""}
        ${v.customer && v.customer !== "All" ? `<div class="meta"><span>Guest:</span><span>${escapeHtml(v.customer)}</span></div>` : ""}
        ${v.customerGroup && v.customerGroup !== "All" ? `<div class="meta"><span>Group:</span><span>${escapeHtml(v.customerGroup)}</span></div>` : ""}
        ${v.activationDate ? `<div class="meta"><span>Valid From:</span><span>${escapeHtml(v.activationDate)}</span></div>` : ""}
        ${v.expiryDate ? `<div class="meta"><span>Expires:</span><span class="bold">${escapeHtml(v.expiryDate)}</span></div>` : ""}
        ${v.status ? `<div class="meta"><span>Status:</span><span>${escapeHtml(v.status)}</span></div>` : ""}
        <div class="rule"></div>
        <div class="footer">Present this voucher code at ${escapeHtml(brandName)} counter to redeem.</div>
      </section>`,
    )
    .join("");

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Gift Voucher</title>
  <style>${BASE_THERMAL_CSS}</style>
</head>
<body>${slips}</body>
</html>`;

  printHtmlDocument(html);
}
