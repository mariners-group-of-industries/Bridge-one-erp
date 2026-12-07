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

/** Prints HTML via a hidden iframe so thermal printers work cleanly without popup blockers. */
function printHtmlDocument(html: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(iframe);

  const cleanup = () => {
    window.setTimeout(() => iframe.remove(), 1_000);
  };

  const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    iframe.remove();
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  const trigger = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      cleanup();
    }
  };

  if (doc.readyState === "complete") {
    window.setTimeout(trigger, 80);
  } else {
    iframe.onload = () => window.setTimeout(trigger, 80);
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
}

/** Prints an 80mm thermal customer bill/receipt for a completed POS sale. */
export function printPosReceipt(sale: PosSale, options: ReceiptPrintOptions = {}): void {
  const brand = options.brandName ?? "MARINOZZ";
  const counterLabel = options.counterName || sale.counterName;
  const footer = options.footer || "Thank you for dining at Marinozz! Please visit again.";
  const payLabel = PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod;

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
    <div class="brand">${escapeHtml(brand)}</div>
    <div class="sub">${escapeHtml(counterLabel)}</div>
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
    <tr><td>Paid (${escapeHtml(payLabel)})</td><td class="num">${money(sale.paidAmount)}</td></tr>
    ${sale.changeAmount > 0 ? `<tr><td class="bold">Change</td><td class="num bold">${money(sale.changeAmount)}</td></tr>` : ""}
  </table>
  <div class="rule"></div>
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
