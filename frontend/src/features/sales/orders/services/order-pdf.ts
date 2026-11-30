import { existsSync, readFileSync } from "fs";
import path from "path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import type { Actor } from "@/lib/auth/actor";
import { latin } from "@/lib/pdf";
import { db } from "@/lib/prisma/client";
import { amountInWords } from "../../lib/amount-in-words";
import { ORDER_STATUS_LABELS, type OrderDetail, type OrderLine } from "../schemas/order.schema";
import { getOrder } from "./order.service";

/*
 * Sales Order print layout (portrait A4): logo + centred letterhead, boxed
 * title, billing / shipping box, bordered item table, amount in words beside
 * the totals box, numbered terms, signatures and a "system generated" footer.
 */

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 30;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM = 46;
const BLACK = rgb(0, 0, 0);
const GREY = rgb(0.35, 0.35, 0.35);
const TIME_ZONE = "Asia/Dhaka";

const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (value: string | null) => (value ? value.split("-").reverse().join("-") : "");
const round2 = (value: number) => Math.round(value * 100) / 100;

let logoBytes: Buffer | null | undefined;
/** public/company-logo.png (the company's own logo, not the BridgeOne one). */
function companyLogo(): Buffer | null {
  if (logoBytes !== undefined) return logoBytes;
  logoBytes = null;
  for (const base of [process.cwd(), path.join(process.cwd(), "frontend")]) {
    const file = path.join(base, "public", "company-logo.png");
    try {
      if (existsSync(/*turbopackIgnore: true*/ file)) {
        logoBytes = readFileSync(/*turbopackIgnore: true*/ file);
        break;
      }
    } catch {
      // Unreadable asset: the header is printed without a logo.
    }
  }
  return logoBytes;
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const clean = latin(text).replace(/\s+/g, " ").trim();
  if (!clean) return [""];
  const lines: string[] = [];
  let current = "";
  for (const word of clean.split(" ")) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= width) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    // A single word wider than the column is broken by characters.
    let chunk = "";
    for (const ch of word) {
      if (chunk && font.widthOfTextAtSize(chunk + ch, size) > width) {
        lines.push(chunk);
        chunk = ch;
      } else chunk += ch;
    }
    current = chunk;
  }
  if (current) lines.push(current);
  return lines;
}

/** "2 Bag - 0.00 PCS": whole alternative units plus what is left in the base unit. */
function altQtyText(line: OrderLine): string {
  if (!line.altUomFactor || !line.altUom) return "";
  const whole = Math.floor(round2(line.qty / line.altUomFactor) + 1e-9);
  const rest = round2(line.qty - whole * line.altUomFactor);
  return `${whole} ${line.altUom} - ${money(rest)} ${line.uom}`;
}

interface Extras {
  officePhone: string;
  officeEmail: string;
  salesPersonDesignation: string;
  salesPersonPhone: string;
  brands: Map<string, string>;
}

async function extrasOf(order: OrderDetail): Promise<Extras> {
  const record = await db().salesOrder.findUnique({
    where: { id: order.id },
    select: {
      office: { select: { phone: true, email: true } },
      salesPerson: { select: { designation: true, phone: true } },
      lines: { select: { id: true, item: { select: { brand: true } } } },
    },
  });
  return {
    officePhone: record?.office.phone ?? "",
    officeEmail: record?.office.email ?? "",
    salesPersonDesignation: record?.salesPerson?.designation ?? "",
    salesPersonPhone: record?.salesPerson?.phone ?? "",
    brands: new Map((record?.lines ?? []).filter((line) => line.item.brand).map((line) => [line.id, line.item.brand as string])),
  };
}

class Layout {
  page!: PDFPage;
  y = 0;
  readonly pages: PDFPage[] = [];
  constructor(
    private readonly doc: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
  ) {
    this.newPage();
  }

  newPage() {
    this.page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.pages.push(this.page);
    this.y = PAGE_H - MARGIN;
  }

  /** Starts a new page when `height` does not fit; returns true when it did. */
  ensure(height: number) {
    if (this.y - height >= BOTTOM) return false;
    this.newPage();
    return true;
  }

  text(text: string, x: number, y: number, size: number, font = this.font, color = BLACK) {
    this.page.drawText(latin(text), { x, y, size, font, color });
  }

  aligned(text: string, x: number, width: number, y: number, size: number, font: PDFFont, align: "left" | "center" | "right") {
    const w = font.widthOfTextAtSize(latin(text), size);
    const left = align === "right" ? x + width - w : align === "center" ? x + (width - w) / 2 : x;
    this.text(text, Math.max(x, left), y, size, font);
  }

  /** Bold "Label: " followed by the wrapped value; returns the lines drawn. */
  labelled(label: string, value: string, x: number, y: number, width: number, size: number, lineH: number) {
    const labelW = this.bold.widthOfTextAtSize(latin(label), size) + 4;
    this.text(label, x, y, size, this.bold);
    const lines = wrap(value, this.font, size, Math.max(20, width - labelW));
    lines.forEach((line, index) => this.text(line, x + labelW, y - index * lineH, size));
    return lines.length;
  }

  box(x: number, top: number, width: number, height: number, thickness = 0.7) {
    this.page.drawRectangle({ x, y: top - height, width, height, borderColor: BLACK, borderWidth: thickness });
  }
}

/** The sales order as an A4 portrait PDF to print or send. */
export async function orderPdf(actor: Actor, id: string): Promise<{ number: string; bytes: Uint8Array }> {
  const order = await getOrder(actor, id);
  const extras = await extrasOf(order);
  const doc = await PDFDocument.create();
  doc.setTitle(`Sales Order ${order.number}`);
  const [font, bold] = await Promise.all([doc.embedFont(StandardFonts.Helvetica), doc.embedFont(StandardFonts.HelveticaBold)]);
  const bytes = companyLogo();
  const logo: PDFImage | null = bytes ? await doc.embedPng(bytes).catch(() => null) : null;
  const out = new Layout(doc, font, bold);

  // 1. Letterhead: logo on the left, company details centred on the page.
  const headerTop = out.y;
  if (logo) {
    const size = 54;
    out.page.drawImage(logo, { x: MARGIN, y: headerTop - size, width: size, height: size });
  }
  const centred = (text: string, size: number, f: PDFFont) => {
    for (const line of wrap(text, f, size, CONTENT_W - 140)) {
      out.aligned(line, MARGIN, CONTENT_W, out.y - size, size, f, "center");
      out.y -= size + 3;
    }
  };
  centred(order.companyName, 14, bold);
  out.y -= 2;
  centred(order.officeName, 8, font);
  if (order.officeAddress) centred(order.officeAddress, 8, font);
  const contact = [extras.officePhone && `Phone : ${extras.officePhone}`, extras.officeEmail && `Email : ${extras.officeEmail}`].filter(Boolean).join(", ");
  if (contact) centred(contact, 8, font);
  out.y = Math.min(out.y, headerTop - (logo ? 56 : 0)) - 4;

  // 2. Boxed title.
  const title = `Sales Order #${order.number}`;
  const titleW = bold.widthOfTextAtSize(latin(title), 11) + 12;
  out.box(MARGIN + (CONTENT_W - titleW) / 2, out.y, titleW, 18, 1);
  out.aligned(title, MARGIN, CONTENT_W, out.y - 13, 11, bold, "center");
  out.y -= 24;

  // 3. Reference line.
  const created = new Date(order.createdAt);
  const time = created.toLocaleTimeString("en-US", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" });
  let x = MARGIN;
  for (const [label, value] of [
    ["Sales Quotation No:", order.quotationNumber ?? "N/A"],
    ["Date:", day(order.orderDate)],
    ["Time:", time],
    ["PO/Ref:", [order.refCustomerPo, day(order.refCustomerPoDate)].filter(Boolean).join(", ")],
  ]) {
    out.text(label, x, out.y - 8, 8, bold);
    x += bold.widthOfTextAtSize(label, 8) + 3;
    out.text(value, x, out.y - 8, 8);
    x += font.widthOfTextAtSize(latin(value), 8) + 14;
  }
  out.y -= 12;

  // 4. Billing / shipping box.
  {
    const size = 8;
    const lineH = 10;
    const half = CONTENT_W / 2;
    const colW = half - 12;
    const billing: [string, string][] = [
      ["Name:", order.customerName],
      ["Phone:", order.customerPhone ?? ""],
      ["Address:", order.billingAddress ?? ""],
      ["Invoice Type:", order.territory ?? order.customerGroup ?? ""],
      ["Status:", ORDER_STATUS_LABELS[order.status]],
    ];
    const shipping: [string, string][] = [
      ["Contact To:", order.contactPerson ?? ""],
      ["Contact Number:", order.customerPhone ?? ""],
      ["Address:", order.shippingAddress ?? ""],
      ["Project/Outlet/Reference:", order.refProjectOutlet ?? ""],
    ];
    const linesOf = (rows: [string, string][]) =>
      rows.reduce((sum, [label, value]) => sum + wrap(value, font, size, Math.max(20, colW - bold.widthOfTextAtSize(label, size) - 4)).length, 1);
    const height = Math.max(linesOf(billing), linesOf(shipping)) * lineH + 8;
    out.ensure(height);
    const top = out.y;
    out.box(MARGIN, top, CONTENT_W, height);
    const column = (heading: string, rows: [string, string][], left: number) => {
      let y = top - 4 - size;
      out.text(heading, left, y, size, bold);
      y -= lineH;
      for (const [label, value] of rows) y -= out.labelled(label, value, left, y, colW, size, lineH) * lineH;
    };
    column("BILLING DETAILS:", billing, MARGIN + 4);
    column("SHIPPING DETAILS:", shipping, MARGIN + half + 4);
    out.y = top - height - 8;
  }

  // 5. Item table.
  const columns: { header: string; width: number; align: "left" | "center" | "right" }[] = [
    { header: "SL", width: 22, align: "center" },
    { header: "Code/SKU", width: 64, align: "left" },
    { header: "Item Name & Description", width: 150, align: "left" },
    { header: "UOM", width: 34, align: "left" },
    { header: "Qty", width: 52, align: "right" },
    { header: "Alt. Qty", width: 82, align: "right" },
    { header: "Unit Price", width: 56, align: "right" },
    { header: "Total Price", width: 75, align: "right" },
  ];
  const scale = CONTENT_W / columns.reduce((sum, column) => sum + column.width, 0);
  const widths = columns.map((column) => column.width * scale);
  const cellSize = 7.5;
  const cellLineH = 9.5;
  const pad = 3;

  type Cell = { lines: { text: string; font: PDFFont }[] };
  const plain = (text: string, f: PDFFont = font, column = 0): Cell => ({
    lines: wrap(text, f, cellSize, widths[column] - pad * 2).map((line) => ({ text: line, font: f })),
  });
  const drawRow = (cells: Cell[], fill?: ReturnType<typeof rgb>) => {
    const height = Math.max(...cells.map((cell) => cell.lines.length)) * cellLineH + pad * 2;
    if (out.ensure(height)) drawHeader();
    let left = MARGIN;
    cells.forEach((cell, index) => {
      out.page.drawRectangle({ x: left, y: out.y - height, width: widths[index], height, color: fill, borderColor: BLACK, borderWidth: 0.5 });
      cell.lines.forEach((line, row) =>
        out.aligned(line.text, left + pad, widths[index] - pad * 2, out.y - pad - cellSize - row * cellLineH + 1, cellSize, line.font, columns[index].align),
      );
      left += widths[index];
    });
    out.y -= height;
  };
  const drawHeader = () => drawRow(columns.map((column, index) => plain(column.header, bold, index)));

  out.ensure(40);
  drawHeader();
  order.lines.forEach((line, index) => {
    const brand = extras.brands.get(line.id);
    const name = plain(line.itemName, font, 2);
    if (brand) name.lines.push(...plain(`Brand: ${brand}`, bold, 2).lines);
    drawRow([
      plain(String(index + 1), font, 0),
      plain(line.itemCode, font, 1),
      name,
      plain(line.uom, font, 3),
      plain(money(line.qty), font, 4),
      plain(altQtyText(line), font, 5),
      plain(money(line.unitPrice), font, 6),
      plain(money(line.lineTotal), font, 7),
    ]);
  });
  // Quantity total under the table, as on the printed copy.
  out.ensure(14);
  const qtyLeft = MARGIN + widths.slice(0, 4).reduce((a, b) => a + b, 0);
  out.aligned("Total", MARGIN, qtyLeft - MARGIN - pad, out.y - 10, 8, bold, "right");
  out.aligned(money(order.totalQty), qtyLeft + pad, widths[4] - pad * 2, out.y - 10, 8, bold, "right");
  out.y -= 24;

  // 6. Amount in words (left) and the totals box (right).
  {
    const lineDiscount = round2(order.lines.reduce((sum, line) => sum + (line.grossAmount * line.discountPercent) / 100, 0));
    const grossTotal = round2(order.lines.reduce((sum, line) => sum + line.grossAmount, 0));
    const rows: [string, string][] = [
      ["Total Amount:", money(grossTotal)],
      ["Discount:", money(round2(lineDiscount + order.discountAmount))],
      ["Item Total:", money(order.itemsTotal)],
      ["Total VAT:", money(order.vatAmount)],
    ];
    if (order.aitAmount) rows.push(["Total AIT:", money(order.aitAmount)]);
    if (order.deliveryCharge) rows.push(["Delivery Charge:", money(order.deliveryCharge)]);
    if (order.unloadingCharge) rows.push(["Unloading Charge:", money(order.unloadingCharge)]);
    const boxW = 150;
    const rowH = 12;
    const boxH = (rows.length + 1) * rowH + 6;
    out.ensure(boxH);
    const top = out.y;
    const boxX = MARGIN + CONTENT_W - boxW;
    out.box(boxX, top, boxW, boxH);
    rows.forEach(([label, value], index) => {
      const y = top - 4 - 8 - index * rowH;
      out.text(label, boxX + 5, y, 7.5);
      out.aligned(value, boxX + 70, boxW - 75, y, 7.5, font, "right");
    });
    const totalY = top - 4 - 8 - rows.length * rowH;
    out.page.drawLine({ start: { x: boxX, y: totalY + 9 }, end: { x: boxX + boxW, y: totalY + 9 }, thickness: 0.5, color: BLACK });
    out.text("Sales Total:", boxX + 5, totalY, 8, bold);
    out.aligned(money(order.salesTotal), boxX + 70, boxW - 75, totalY, 8, bold, "right");

    const wordsLines = out.labelled("Amount In Word (Taka):", amountInWords(order.salesTotal), MARGIN, top - 10, CONTENT_W - boxW - 20, 8, 10);
    let leftY = top - 10 - wordsLines * 10;
    if (order.remarks) {
      leftY -= 4;
      leftY -= out.labelled("Remarks:", order.remarks, MARGIN, leftY, CONTENT_W - boxW - 20, 8, 10) * 10;
    }
    out.y = Math.min(top - boxH, leftY) - 14;
  }

  // 7. Terms & Condition, numbered.
  const terms = (order.terms ?? "")
    .split("\n")
    .map((line) => line.trim().replace(/^\d+\s*[.)]\s*/, ""))
    .filter(Boolean);
  if (terms.length) {
    out.ensure(24);
    out.text("Terms & Condition:", MARGIN, out.y - 8, 8, bold);
    out.y -= 12;
    terms.forEach((term, index) => {
      const number = `${index + 1}. `;
      const numberW = bold.widthOfTextAtSize(number, 7.5);
      const lines = wrap(term, font, 7.5, CONTENT_W - numberW);
      lines.forEach((line, row) => {
        out.ensure(10);
        if (row === 0) out.text(number, MARGIN, out.y - 8, 7.5, bold);
        out.text(line, row === 0 ? MARGIN + numberW : MARGIN, out.y - 8, 7.5);
        out.y -= 10;
      });
    });
  }

  // 8. Signatures: sales person on the left, receiver on the right.
  {
    const height = 100;
    out.ensure(height);
    const lineY = Math.min(out.y - 70, BOTTOM + 60);
    const signer = order.salesPersonName ?? order.createdByName ?? "";
    if (signer) out.text(signer, MARGIN, lineY + 12, 7.5);
    const block = (left: number, heading: string, rows: [string, string][]) => {
      out.page.drawLine({ start: { x: left, y: lineY + 8 }, end: { x: left + 100, y: lineY + 8 }, thickness: 0.7, color: BLACK });
      out.text(heading, left, lineY, 8, bold);
      out.page.drawLine({ start: { x: left, y: lineY - 2 }, end: { x: left + bold.widthOfTextAtSize(heading, 8), y: lineY - 2 }, thickness: 0.5, color: BLACK });
      rows.forEach(([label, value], index) => out.text(`${label} ${value}`, left, lineY - 12 - index * 10, 7.5));
    };
    block(MARGIN, "Authorized Signature", [
      ["Designation:", extras.salesPersonDesignation],
      ["Mobile:", extras.salesPersonPhone],
    ]);
    block(MARGIN + CONTENT_W - 130, "Receiver's Signature", [
      ["Name:", ""],
      ["Designation:", ""],
      ["Mobile:", ""],
    ]);
    out.y = lineY - 40;
  }

  // 9. Footer on every page.
  const printed = new Date().toLocaleString("en-GB", {
    timeZone: TIME_ZONE,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  const footer = `System generated report, hence no signature required. Printed Date ${printed.replace(/,/g, "").replace(/ /, "-").replace(/ /, "-").replace(/am|pm/i, (half) => half.toUpperCase())}`;
  out.pages.forEach((page, index) => {
    const label = `Page ${index + 1} of ${out.pages.length}`;
    page.drawText(label, { x: MARGIN, y: 20, size: 7, font, color: GREY });
    const w = font.widthOfTextAtSize(latin(footer), 7);
    page.drawText(latin(footer), { x: (PAGE_W - w) / 2, y: 20, size: 7, font, color: GREY });
  });

  return { number: order.number, bytes: await doc.save() };
}
