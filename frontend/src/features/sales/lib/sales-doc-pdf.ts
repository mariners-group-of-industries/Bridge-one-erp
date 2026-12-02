import { existsSync, readFileSync } from "fs";
import path from "path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { latin } from "@/lib/pdf";
import { TIME_ZONE } from "./doc-format";

/*
 * Printed sales documents in the Managerium layout (Sales Order, Sales Invoice,
 * Delivery Challan, Mushak 6.3): logo + centred letterhead, boxed title, a
 * reference line, billing / shipping box, bordered wrapping item table, amount
 * in words beside a totals box, terms, signatures and a "system generated" footer.
 */

export { TIME_ZONE, dmy, money, packs, round2, twelveHour } from "./doc-format";

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 30;
const BOTTOM = 46;
const BLACK = rgb(0, 0, 0);
const GREY = rgb(0.35, 0.35, 0.35);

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

export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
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

export interface Letterhead {
  companyName: string;
  officeName?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
}

/** "Label:" (bold) and a value, as in the billing / shipping box. */
export type Pair = [label: string, value: string];

export interface DocColumn {
  header: string;
  width: number;
  align?: "left" | "center" | "right";
}

/** A table cell: plain text, or lines with an optional bold label ("Brand: Marine"). */
export type DocCell = string | { label?: string; text: string }[];

export interface Signatory {
  /** Printed above the signature line (the signer's name). */
  above?: string | null;
  /** Printed above the block (e.g. "Goods Received in Good Condition"). */
  note?: string;
  heading: string;
  rows: Pair[];
}

export class SalesDocPdf {
  page!: PDFPage;
  y = 0;
  readonly pages: PDFPage[] = [];
  readonly width: number;
  readonly height: number;
  readonly contentWidth: number;

  private constructor(
    private readonly doc: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
    private readonly logo: PDFImage | null,
    size: [number, number],
  ) {
    [this.width, this.height] = size;
    this.contentWidth = this.width - MARGIN * 2;
    this.newPage();
  }

  static async create(title: string, landscape = false) {
    const doc = await PDFDocument.create();
    doc.setTitle(title);
    const [font, bold] = await Promise.all([doc.embedFont(StandardFonts.Helvetica), doc.embedFont(StandardFonts.HelveticaBold)]);
    const bytes = companyLogo();
    const logo = bytes ? await doc.embedPng(bytes).catch(() => null) : null;
    return new SalesDocPdf(doc, font, bold, logo, landscape ? [A4[1], A4[0]] : A4);
  }

  newPage() {
    this.page = this.doc.addPage([this.width, this.height]);
    this.pages.push(this.page);
    this.y = this.height - MARGIN;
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

  /** Bold label and the wrapped value beside it; returns the lines drawn. */
  labelled(label: string, value: string, x: number, y: number, width: number, size: number, lineH: number) {
    const labelW = label ? this.bold.widthOfTextAtSize(latin(label), size) + 4 : 0;
    if (label) this.text(label, x, y, size, this.bold);
    const lines = wrap(value, this.font, size, Math.max(20, width - labelW));
    lines.forEach((line, index) => this.text(line, x + labelW, y - index * lineH, size));
    return lines.length;
  }

  box(x: number, top: number, width: number, height: number, thickness = 0.7) {
    this.page.drawRectangle({ x, y: top - height, width, height, borderColor: BLACK, borderWidth: thickness });
  }

  line(x1: number, x2: number, y: number, thickness = 0.6) {
    this.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness, color: BLACK });
  }

  /**
   * Logo on the left, company details centred. Leaves the same space empty when `show` is false (pre-printed pads).
   * `full`: the delivery documents' letterhead, which always prints "Phone: …, Email: …" and "Website :" (even when blank).
   */
  letterhead(head: Letterhead, show = true, full = false) {
    const top = this.y;
    if (!show) {
      this.y -= 10;
      return;
    }
    if (this.logo) this.page.drawImage(this.logo, { x: MARGIN, y: top - 54, width: 54, height: 54 });
    const centred = (text: string, size: number, f: PDFFont) => {
      for (const part of wrap(text, f, size, this.contentWidth - 140)) {
        this.aligned(part, MARGIN, this.contentWidth, this.y - size, size, f, "center");
        this.y -= size + 3;
      }
    };
    centred(head.companyName, 14, this.bold);
    this.y -= 2;
    if (head.officeName) centred(head.officeName, 8, this.font);
    if (head.address) centred(head.address, 8, this.font);
    if (full) {
      centred(`Phone: ${head.phone ?? ""}, Email: ${head.email ?? ""}`, 8, this.font);
      centred(`Website : ${head.website ?? ""}`, 8, this.font);
    } else {
      const contact = [head.phone && `Phone : ${head.phone}`, head.email && `Email : ${head.email}`].filter(Boolean).join(", ");
      if (contact) centred(contact, 8, this.font);
    }
    this.y = Math.min(this.y, top - (this.logo ? 56 : 0)) - 4;
  }

  /** Boxed, centred document title with an optional line under it ("(Confirmed)"). */
  titleBox(title: string, subtitle?: string) {
    const w = this.bold.widthOfTextAtSize(latin(title), 11) + 12;
    this.box(MARGIN + (this.contentWidth - w) / 2, this.y, w, 18, 1);
    this.aligned(title, MARGIN, this.contentWidth, this.y - 13, 11, this.bold, "center");
    this.y -= 22;
    if (subtitle) {
      this.aligned(subtitle, MARGIN, this.contentWidth, this.y - 8, 8, this.bold, "center");
      this.y -= 12;
    }
    this.y -= 2;
  }

  /** "Date: … Challan No: … SO No: …" on one line (wraps when long). */
  infoLine(pairs: Pair[]) {
    let x = MARGIN;
    this.ensure(12);
    for (const [label, value] of pairs) {
      const w = this.bold.widthOfTextAtSize(label, 8) + 3 + this.font.widthOfTextAtSize(latin(value), 8) + 12;
      if (x > MARGIN && x + w > MARGIN + this.contentWidth) {
        x = MARGIN;
        this.y -= 11;
      }
      this.text(label, x, this.y - 8, 8, this.bold);
      this.text(value, x + this.bold.widthOfTextAtSize(label, 8) + 3, this.y - 8, 8);
      x += w;
    }
    this.y -= 12;
  }

  /** Two-column bordered box: BILLING (left) and SHIPPING (right). */
  partyBox(left: { heading: string; rows: Pair[] }, right: { heading: string; rows: Pair[] }) {
    const size = 8;
    const lineH = 10;
    const half = this.contentWidth / 2;
    const colW = half - 12;
    const count = (rows: Pair[]) => rows.reduce((sum, [label, value]) => sum + wrap(value, this.font, size, Math.max(20, colW - this.bold.widthOfTextAtSize(label, size) - 4)).length, 1);
    const height = Math.max(count(left.rows), count(right.rows)) * lineH + 8;
    this.ensure(height);
    const top = this.y;
    this.box(MARGIN, top, this.contentWidth, height);
    const column = (block: { heading: string; rows: Pair[] }, x: number) => {
      let y = top - 4 - size;
      this.text(block.heading, x, y, size, this.bold);
      y -= lineH;
      for (const [label, value] of block.rows) y -= this.labelled(label, value, x, y, colW, size, lineH) * lineH;
    };
    column(left, MARGIN + 4);
    column(right, MARGIN + half + 4);
    this.y = top - height - 8;
  }

  /** Bordered table that wraps cells and repeats its header on new pages. `subHeader` is a row under the header (Mushak column numbers). */
  table(columns: DocColumn[], rows: DocCell[][], options: { size?: number; headerAlign?: "center"; subHeader?: string[] } = {}) {
    const size = options.size ?? 7.5;
    const lineH = size + 2;
    const pad = 3;
    const scale = this.contentWidth / columns.reduce((sum, column) => sum + column.width, 0);
    const widths = columns.map((column) => column.width * scale);
    type Line = { text: string; label?: string };
    const linesOf = (cell: DocCell, index: number, header = false): Line[] => {
      const inner = widths[index] - pad * 2;
      if (typeof cell === "string") return wrap(cell, header ? this.bold : this.font, size, inner).map((text) => ({ text }));
      return cell.flatMap((part) => {
        const labelW = part.label ? this.bold.widthOfTextAtSize(latin(part.label), size) + 3 : 0;
        return wrap(part.text, this.font, size, inner - labelW).map((text, at) => ({ text, label: at === 0 ? part.label : undefined }));
      });
    };
    const drawRow = (cells: DocCell[], header: boolean) => {
      const lines = cells.map((cell, index) => linesOf(cell, index, header));
      const height = Math.max(...lines.map((cellLines) => cellLines.length)) * lineH + pad * 2;
      if (this.ensure(height) && !header) drawHeader();
      let left = MARGIN;
      lines.forEach((cellLines, index) => {
        this.page.drawRectangle({ x: left, y: this.y - height, width: widths[index], height, borderColor: BLACK, borderWidth: header ? 0.8 : 0.5 });
        const align = header && options.headerAlign ? options.headerAlign : (columns[index].align ?? "left");
        // Centre the cell's lines vertically, as on the printed copies.
        const startY = this.y - (height - cellLines.length * lineH) / 2 - size + 1;
        cellLines.forEach((line, row) => {
          const y = startY - row * lineH;
          if (line.label) {
            this.text(line.label, left + pad, y, size, this.bold);
            this.text(line.text, left + pad + this.bold.widthOfTextAtSize(latin(line.label), size) + 3, y, size);
          } else this.aligned(line.text, left + pad, widths[index] - pad * 2, y, size, header ? this.bold : this.font, align);
        });
        left += widths[index];
      });
      this.y -= height;
    };
    const drawHeader = () => {
      drawRow(
        columns.map((column) => column.header),
        true,
      );
      if (options.subHeader) drawRow(options.subHeader, true);
    };
    this.ensure(40);
    drawHeader();
    for (const row of rows) drawRow(row, false);
    return widths;
  }

  /** Bold values under chosen columns, without borders ("Total  936.00  …  33,981.60"). */
  totalsUnder(widths: number[], cells: Record<number, string>, label: { at: number; text: string }) {
    this.ensure(14);
    const pad = 3;
    const xs: number[] = [];
    let x = MARGIN;
    for (const width of widths) {
      xs.push(x);
      x += width;
    }
    this.aligned(label.text, xs[label.at] + pad, widths[label.at] - pad * 2, this.y - 10, 8, this.bold, "right");
    for (const [at, value] of Object.entries(cells)) this.aligned(value, xs[Number(at)] + pad, widths[Number(at)] - pad * 2, this.y - 10, 8, this.bold, "right");
    this.y -= 22;
  }

  /** Left: labelled lines (Amount In Word, Terms …). Right: a boxed list of totals, the last one bold. */
  wordsAndTotals(left: Pair[], totals: Pair[], boldLast = true) {
    const boxW = 150;
    const rowH = 12;
    const boxH = totals.length * rowH + 6;
    this.ensure(boxH);
    const top = this.y;
    const boxX = MARGIN + this.contentWidth - boxW;
    if (totals.length) {
      this.box(boxX, top, boxW, boxH);
      totals.forEach(([label, value], index) => {
        const last = boldLast && index === totals.length - 1 && totals.length > 1;
        const y = top - 4 - 8 - index * rowH;
        if (last) this.line(boxX, boxX + boxW, y + 9, 0.5);
        this.text(label, boxX + 5, y, last ? 8 : 7.5, last ? this.bold : this.font);
        this.aligned(value, boxX + 70, boxW - 75, y, last ? 8 : 7.5, last ? this.bold : this.font, "right");
      });
    }
    let leftY = top - 10;
    for (const [label, value] of left) leftY -= this.labelled(label, value, MARGIN, leftY, this.contentWidth - boxW - 20, 8, 10) * 10 + 2;
    this.y = Math.min(top - boxH, leftY) - 12;
  }

  /** "Terms & Condition:" and its lines, numbered with bold numbers. */
  numberedTerms(title: string, text: string | null | undefined) {
    const terms = (text ?? "")
      .split("\n")
      .map((line) => line.trim().replace(/^\d+\s*[.)]\s*/, ""))
      .filter(Boolean);
    if (!terms.length) return;
    this.ensure(24);
    this.text(title, MARGIN, this.y - 8, 8, this.bold);
    this.y -= 12;
    terms.forEach((term, index) => {
      const number = `${index + 1}. `;
      const numberW = this.bold.widthOfTextAtSize(number, 7.5);
      wrap(term, this.font, 7.5, this.contentWidth - numberW).forEach((part, row) => {
        this.ensure(10);
        if (row === 0) this.text(number, MARGIN, this.y - 8, 7.5, this.bold);
        this.text(part, row === 0 ? MARGIN + numberW : MARGIN, this.y - 8, 7.5);
        this.y -= 10;
      });
    });
  }

  /** Signature blocks: one on the left, one on the right, near the foot of the page. */
  signatures(left: Signatory, right: Signatory) {
    this.ensure(110);
    const lineY = Math.min(this.y - 70, BOTTOM + 60);
    const block = (x: number, signer: Signatory) => {
      if (signer.note) wrap(signer.note, this.font, 7.5, 120).forEach((part, index) => this.text(part, x, lineY + 40 - index * 9, 7.5));
      if (signer.above) this.text(signer.above, x, lineY + 12, 7.5);
      this.line(x, x + 100, lineY + 8, 0.7);
      this.text(signer.heading, x, lineY, 8, this.bold);
      this.line(x, x + this.bold.widthOfTextAtSize(signer.heading, 8), lineY - 2, 0.5);
      signer.rows.forEach(([label, value], index) => this.text(`${label} ${value}`, x, lineY - 12 - index * 10, 7.5));
    };
    block(MARGIN, left);
    block(MARGIN + this.contentWidth - 130, right);
    this.y = lineY - 45;
  }

  /** "Page x of y" and a centred line on every page; returns the PDF bytes. */
  async finish(center: string) {
    this.pages.forEach((page, index) => {
      page.drawText(`Page ${index + 1} of ${this.pages.length}`, { x: MARGIN, y: 20, size: 7, font: this.font, color: GREY });
      const w = this.font.widthOfTextAtSize(latin(center), 7);
      page.drawText(latin(center), { x: (this.width - w) / 2, y: 20, size: 7, font: this.font, color: GREY });
    });
    return this.doc.save();
  }
}

/**
 * "System generated report, hence no signature required. Printed Date 30-Nov-2026 10:53 AM"
 * (the delivery challan says "printed on" instead, as on Managerium).
 */
export function systemGenerated(now = new Date(), label = "Printed Date") {
  const printed = now
    .toLocaleString("en-GB", { timeZone: TIME_ZONE, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true })
    .replace(/,/g, "")
    .replace(/ /, "-")
    .replace(/ /, "-")
    .replace(/am|pm/i, (half) => half.toUpperCase());
  return `System generated report, hence no signature required. ${label} ${printed}`;
}
