import type { PosSale } from "../schemas/pos.schema";
import { isSerialPrinterConnected, padCols, writeEscPosTicket } from "./pos-escpos";
import { resolvePaymentSplits } from "./payment-splits";

export {
  connectThermalPrinter,
  disconnectThermalPrinter,
  isSerialPrintSupported,
  isSerialPrinterConnected,
} from "./pos-escpos";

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

/** Logo printed on top of the bill, by business unit name (files in /public/business-units). */
const RECEIPT_LOGOS: Record<string, string> = {
  marinozz: "/business-units/marinozz-group.png",
  "marinozz group": "/business-units/marinozz-group.png",
  "mariners group": "/business-units/mariners-group.png",
  "mohs group": "/business-units/mohs-group.png",
  mohs: "/business-units/mohs-group.png",
};

/** "08-Dec-26" and "5:42 PM", in Bangladesh time. */
function receiptDateTime(iso: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", day: "2-digit", month: "short", year: "2-digit", hour: "numeric", minute: "2-digit", hour12: true })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.day}-${parts.month}-${parts.year}`, time: `${parts.hour}:${parts.minute} ${String(parts.dayPeriod ?? "").toUpperCase()}` };
}

const RECEIPT_CSS = `
  @page { size: 80mm auto; margin: 2mm 3mm; }
  * { box-sizing: border-box; }
  body { margin: 0; width: 74mm; font-family: "Courier New", ui-monospace, Consolas, monospace; font-size: 11.5px; line-height: 1.3; color: #000; background: #fff; }
  .c { text-align: center; }
  .r { text-align: right; white-space: nowrap; }
  .logo { display: block; margin: 0 auto 2px; max-width: 46mm; max-height: 16mm; object-fit: contain; filter: grayscale(1) contrast(1.4); }
  .outlet { font-size: 14px; font-weight: 700; letter-spacing: 0.04em; line-height: 1.15; }
  .addr { font-size: 11px; white-space: pre-line; }
  .dash { border-top: 1px dashed #000; margin: 5px 0; }
  .dbl { border-top: 3px double #000; margin: 5px 0; }
  .big { font-size: 15px; font-weight: 700; letter-spacing: 0.12em; line-height: 1.25; }
  .big span { display: inline-block; min-width: 23mm; }
  .row { display: flex; justify-content: space-between; gap: 6px; }
  .status { text-align: right; padding-right: 14mm; margin: 1px 0 3px; }
  table { width: 100%; border-collapse: collapse; }
  td, th { padding: 1px 0; vertical-align: top; font-weight: 400; }
  th { text-align: left; padding: 3px 0; }
  .q { width: 6mm; white-space: nowrap; }
  .p { width: 15mm; text-align: right; white-space: nowrap; }
  .t { width: 17mm; text-align: right; white-space: nowrap; }
  .sum td { padding: 3px 0; font-size: 12.5px; }
  .notes { margin-top: 4px; }
  .notes div { padding-left: 2mm; }
  .void { border: 2px solid #000; display: inline-block; padding: 1px 10px; font-weight: 700; letter-spacing: 0.1em; }
`;

/** Prints the 80mm customer bill for a completed POS sale, laid out like the restaurant's paid bill. */
export function printPosReceipt(sale: PosSale, options: ReceiptPrintOptions = {}): void {
  const outlet = sale.outlet;
  const outletName = outlet?.name || options.brandName || options.counterName || sale.counterName;
  const bin = outlet?.binNumber || options.binNumber;
  const logo = RECEIPT_LOGOS[(outlet?.businessUnitName ?? options.brandName ?? "").trim().toLowerCase()];
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const { date, time } = receiptDateTime(sale.soldAt);
  // QR-menu orders are "taken" by the guest's table, not by a waiter.
  const waiter = sale.waiterName && !sale.waiterName.startsWith("QR guest") ? sale.waiterName : null;

  // Ticket total = items at menu price; every discount (offers, line, bill) shows on its own row.
  const ticketTotal = sale.lines.reduce((t, l) => t + l.qty * l.rate, 0);
  const lineDiscounts = sale.lines.reduce((t, l) => t + l.discount, 0);
  const discount = lineDiscounts + sale.discount;
  const netTotal = sale.subtotal - sale.discount;
  const otherPaid = sale.voucherAmount + sale.pointsAmount;

  // What each method paid after change was handed back (sums to the amount due).
  const payments = resolvePaymentSplits(sale.paymentSplits, sale.paymentMethod, sale.paidAmount, sale.amountDue).netSplits;
  const PAY_NAMES: Record<string, string> = { CASH: "Cash", CARD: "Card", MFS: "MFS", VOUCHER: "Voucher", DUE: "Due" };
  const totalPayment = payments.reduce((t, p) => t + p.amount, 0) + otherPaid;

  const lineRows = sale.lines
    .map(
      (l) => `<tr><td class="q">-${l.qty}</td><td>${escapeHtml(l.itemName)}</td><td class="p">${money(l.rate)}</td><td class="t">${money(l.qty * l.rate)}-</td></tr>`,
    )
    .join("");
  const sumRow = (label: string, value: string) => `<tr><td>${label}</td><td class="r">${value}</td></tr>`;

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Bill ${escapeHtml(sale.number)}</title>
  <style>${RECEIPT_CSS}</style>
</head>
<body>
  <div class="c">
    ${logo ? `<img class="logo" src="${origin}${logo}" alt="" />` : ""}
    <div class="outlet">${escapeHtml(outletName)}</div>
    ${outlet?.address ? `<div class="addr">${escapeHtml(outlet.address)}</div>` : ""}
    ${outlet?.phone ? `<div>Phone# ${escapeHtml(outlet.phone)}</div>` : ""}
    ${bin ? `<div>BIN:-${escapeHtml(bin)}</div>` : ""}
    ${options.mushakEnabled ? `<div>Mushak-6.3</div>` : ""}
  </div>
  <div class="dash"></div>
  ${sale.tableRef ? `<div class="big"><span>Table</span>:${escapeHtml(sale.tableRef)}</div>` : ""}
  ${waiter ? `<div class="big"><span>Waiter</span>:${escapeHtml(waiter)}</div>` : ""}
  <div class="status">${sale.status === "VOIDED" ? `<span class="void">VOIDED</span>` : "Paid Bill"}</div>
  <div class="row"><span>Date:${date}</span><span>Time:${time}</span></div>
  <div class="row"><span>Invoice No:${escapeHtml(sale.number)}</span><span>Number Of Guests:${sale.guestCount ?? 0}</span></div>
  ${sale.customerName || sale.customerMobile ? `<div>Customer:${escapeHtml([sale.customerName, sale.customerMobile].filter(Boolean).join(", "))}</div>` : ""}
  <div class="dash"></div>
  <table>
    <tr><th colspan="2">Qty Item Name</th><th class="p">Price</th><th class="t">T.Price</th></tr>
  </table>
  <div class="dash"></div>
  <table>${lineRows}</table>
  <div class="dash"></div>
  <table class="sum">
    ${sumRow("Ticket Total:", money(ticketTotal))}
  </table>
  <div class="dash"></div>
  <table class="sum">
    ${discount > 0.004 ? sumRow("Discount:", `-${money(discount)}`) : ""}
    ${sumRow("Net Total:", money(netTotal))}
  </table>
  <div class="dash"></div>
  <table class="sum">
    ${sale.vatAmount > 0 ? sumRow(`Vat-${sale.vatPercent.toFixed(2)}%:`, money(sale.vatAmount)) : ""}
    ${sumRow("Gross Total:", money(sale.total))}
  </table>
  <div class="dbl"></div>
  <div>Payments:</div>
  <table class="sum">
    ${payments.map((p) => sumRow(`-${PAY_NAMES[p.method] ?? p.method}:`, money(p.amount))).join("")}
    ${sale.voucherAmount > 0 ? sumRow("-Voucher:", money(sale.voucherAmount)) : ""}
    ${sale.pointsAmount > 0 ? sumRow("-Points:", money(sale.pointsAmount)) : ""}
    ${sumRow("-TOTAL PAYMENT:", money(totalPayment))}
    ${sumRow("-RETURNED AMOUNT:", money(sale.changeAmount))}
  </table>
  <div class="dbl"></div>
  <div class="notes">
    <span>Notes:</span>
    <div>${escapeHtml(options.footer || "THANK YOU,COME AGAIN")}</div>
    <div>In association with; MARINERS GROUP - IT</div>
  </div>
</body>
</html>`;

  if (isSerialPrinterConnected()) {
    const escLines = [
      `        ${outletName.toUpperCase()}`,
      ...(outlet?.address ? [`  ${outlet.address}`] : []),
      ...(bin ? [`  BIN: ${bin}`] : []),
      ...(options.mushakEnabled ? [`  Mushak-6.3`] : []),
      "------------------------------------------",
      padCols(`Inv: ${sale.number}`, `${date} ${time}`),
      ...(sale.tableRef ? [`Table: ${sale.tableRef}`] : []),
      ...(sale.customerName || sale.customerMobile
        ? [`Guest: ${[sale.customerName, sale.customerMobile].filter(Boolean).join(", ")}`]
        : []),
      "------------------------------------------",
      ...sale.lines.map((l) => padCols(`${l.qty}x ${l.itemName}`, money(l.qty * l.rate))),
      "------------------------------------------",
      padCols("Net Total:", money(netTotal)),
      ...(discount > 0.004 ? [padCols("Discount:", `-${money(discount)}`)] : []),
      ...(sale.vatAmount > 0 ? [padCols(`VAT (${sale.vatPercent.toFixed(1)}%):`, money(sale.vatAmount))] : []),
      padCols("GROSS TOTAL:", money(sale.total)),
      "------------------------------------------",
      ...payments.map((p) => padCols(PAY_NAMES[p.method] ?? p.method, money(p.amount))),
      padCols("Change:", money(sale.changeAmount)),
      "------------------------------------------",
      options.footer || "THANK YOU, COME AGAIN",
    ];
    void writeEscPosTicket(escLines, payments.some((p) => p.method === "CASH")).then((ok) => {
      if (!ok) printHtmlDocument(html);
    });
    return;
  }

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
  lines: { itemName: string; qty: number; note?: string | null; category?: string | null }[];
}

const BEVERAGE_CAT_RE = /\b(drink|drinks|beverage|beverages|coffee|juice|shake|smoothie|lemonade|tea|soda|lassi|mocktail|mojito|cold)\b/i;

function kotStationOf(category: string | null | undefined): "BAR / BEVERAGE" | "KITCHEN" {
  return BEVERAGE_CAT_RE.test(category ?? "") ? "BAR / BEVERAGE" : "KITCHEN";
}

/** Prints an 80mm Kitchen Order Ticket (KOT) slip grouped by Kitchen vs Bar/Beverage station. */
export function printPosKot(ticket: KotPrintInput): void {
  const kitchenLines = ticket.lines.filter((l) => kotStationOf(l.category) === "KITCHEN");
  const barLines = ticket.lines.filter((l) => kotStationOf(l.category) === "BAR / BEVERAGE");
  const hasBoth = kitchenLines.length > 0 && barLines.length > 0;
  const stationLabel = hasBoth ? "KITCHEN + BAR ORDER" : barLines.length > 0 ? "BAR / BEVERAGE ORDER" : "KITCHEN ORDER";

  const renderGroup = (title: string | null, group: KotPrintInput["lines"]) => {
    if (group.length === 0) return "";
    const heading = title ? `<div class="badge" style="margin-top:6px;">${escapeHtml(title)}</div>` : "";
    const itemsHtml = group
      .map(
        (l) => `
      <div class="kot-item">
        <div>${l.qty} × ${escapeHtml(l.itemName)}</div>
        ${l.note ? `<div class="kot-note">NOTE: ${escapeHtml(l.note)}</div>` : ""}
      </div>`,
      )
      .join("");
    return `${heading}${itemsHtml}`;
  };

  const rows = hasBoth
    ? `${renderGroup("KITCHEN", kitchenLines)}${renderGroup("BAR / BEVERAGE", barLines)}`
    : renderGroup(null, ticket.lines);

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>KOT ${escapeHtml(ticket.number)}</title>
  <style>${BASE_THERMAL_CSS}</style>
</head>
<body>
  <div class="center">
    <div class="brand">${escapeHtml(stationLabel)}</div>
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

  if (isSerialPrinterConnected()) {
    const escLines = [
      `        ${stationLabel}`,
      `   ${ticket.tableRef ? `TABLE ${ticket.tableRef}` : ticket.orderType}`,
      padCols(`KOT: ${ticket.number}`, `Ord: ${ticket.orderNumber}`),
      "------------------------------------------",
      ...(hasBoth
        ? [
            "[KITCHEN]",
            ...kitchenLines.flatMap((l) => [`${l.qty}x ${l.itemName}`, ...(l.note ? [`  NOTE: ${l.note}`] : [])]),
            "[BAR / BEVERAGE]",
            ...barLines.flatMap((l) => [`${l.qty}x ${l.itemName}`, ...(l.note ? [`  NOTE: ${l.note}`] : [])]),
          ]
        : ticket.lines.flatMap((l) => [`${l.qty}x ${l.itemName}`, ...(l.note ? [`  NOTE: ${l.note}`] : [])])),
      "------------------------------------------",
    ];
    void writeEscPosTicket(escLines, false).then((ok) => {
      if (!ok) printHtmlDocument(html);
    });
    return;
  }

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
