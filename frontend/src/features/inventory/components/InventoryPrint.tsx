"use client";

import { useState, type ReactNode } from "react";
import { ModalDialog } from "@/components/purchase/ModalDialog";
import { PrintablePurchaseDoc, PurchasePrintToolbar, fmtPrintDate, fmtPrintNum, type PrintableColumn } from "@/components/purchase/PrintablePurchaseDoc";
import type { InventoryDocType, InventoryDocument } from "../schemas/document.schema";

/*
 * Every Inventory document prints in the Purchase Order format (PrintablePurchaseDoc):
 * company letterhead with the logo, boxed title, bordered info box, item table, and
 * Prepared / Approved / Received By signatures at the foot of the A4 page.
 */

const TITLES: Record<InventoryDocType, string> = {
  STOCK_UPDATE: "Stock Adjustment",
  TRANSFER_REQUEST: "Transfer Request",
  TRANSFER: "Stock Transfer",
  STORE_REQUISITION: "Store Requisition",
  STORE_ISSUE: "Store Issue",
  CONVERSION: "Item Stock Conversion",
  GATE_PASS: "Gate Pass",
};

const STATUS: Record<string, string> = {
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  IN_TRANSIT: "IN TRANSIT",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
};

/** "vehicleNo" → "Vehicle No" for the extra fields a document keeps in `meta`. */
const labelOf = (key: string) => key.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\b\w/g, (c) => c.toUpperCase());

const title = (doc: InventoryDocument) => (doc.type === "GATE_PASS" && doc.subtype ? (doc.subtype === "Visitor" ? "Visitor Pass" : doc.subtype) : TITLES[doc.type]);

/** The printable sheet for one Inventory document. */
export function InventoryPrintSheet({ doc }: { doc: InventoryDocument }) {
  const transfer = doc.type === "TRANSFER" || doc.type === "TRANSFER_REQUEST";
  const conversion = doc.type === "CONVERSION";
  const tracksProgress = doc.type === "TRANSFER" || doc.type === "TRANSFER_REQUEST" || doc.type === "STORE_REQUISITION";
  const extra = Object.entries(doc.meta ?? {})
    .filter(([, value]) => value != null && String(value).trim() !== "")
    .map(([key, value]): [string, string] => [labelOf(key), String(value)]);

  const metaLeft: [string, string][] = [
    [`${title(doc)} No`, doc.number],
    ["Date", fmtPrintDate(doc.docDate)],
    [transfer ? "From Warehouse" : "Warehouse", doc.warehouse ? `${doc.warehouse.name} (${doc.warehouse.officeName})` : ""],
    ...(doc.toWarehouse ? ([["To Warehouse", `${doc.toWarehouse.name} (${doc.toWarehouse.officeName})`]] as [string, string][]) : []),
    ...(doc.partyName ? ([["Party", doc.partyName]] as [string, string][]) : []),
    ...(doc.reference ? ([["Reference", doc.reference]] as [string, string][]) : []),
    ...(doc.request ? ([["Against Request", doc.request.number]] as [string, string][]) : []),
  ];
  const metaRight: [string, string][] = [
    ["Status", STATUS[doc.status] ?? doc.status],
    ...(doc.subtype && doc.type !== "GATE_PASS" ? ([["Type", doc.subtype]] as [string, string][]) : []),
    ...(doc.expectedDate ? ([["Expected Date", fmtPrintDate(doc.expectedDate)]] as [string, string][]) : []),
    ["Created By", doc.createdBy],
    ...(doc.approvedBy ? ([["Approved By", `${doc.approvedBy}${doc.approvedAt ? ` (${fmtPrintDate(doc.approvedAt)})` : ""}`]] as [string, string][]) : []),
    ...extra,
    ...(doc.remarks ? ([["Remarks", doc.remarks]] as [string, string][]) : []),
  ];

  const qty = (value: number) => fmtPrintNum(value, 2);
  let columns: PrintableColumn[];
  let rows: (string | number)[][];
  let totals: (string | number)[][];
  if (conversion) {
    columns = [
      { header: "SL", align: "center", widthClass: "w-8" },
      { header: "From Item" },
      { header: "UOM" },
      { header: "Qty", align: "right" },
      { header: "To Item" },
      { header: "UOM" },
      { header: "To Qty", align: "right" },
    ];
    rows = doc.lines.map((l, i) => [i + 1, `${l.itemCode} - ${l.itemName}`, l.uom, qty(l.qty), l.toItemCode ? `${l.toItemCode} - ${l.toItemName ?? ""}` : "", l.toUom ?? "", l.toQty == null ? "" : qty(l.toQty)]);
    totals = [["", "Total", "", qty(doc.totalQty), "", "", qty(doc.lines.reduce((t, l) => t + (l.toQty ?? 0), 0))]];
  } else {
    columns = [
      { header: "SL", align: "center", widthClass: "w-8" },
      { header: "Item Code" },
      { header: "Item Name" },
      { header: "UOM" },
      { header: doc.type === "STOCK_UPDATE" ? "Adjust Qty" : "Qty", align: "right" },
      ...(tracksProgress ? [{ header: doc.type === "TRANSFER" ? "Received Qty" : "Processed Qty", align: "right" as const }] : []),
      { header: "Remarks" },
    ];
    rows = doc.lines.map((l, i) => [i + 1, l.itemCode, l.itemName, l.uom, qty(l.qty), ...(tracksProgress ? [qty(l.processedQty)] : []), l.remarks ?? ""]);
    totals = [["", "", "Total", "", qty(doc.totalQty), ...(tracksProgress ? [qty(doc.processedQty)] : []), ""]];
  }

  return (
    <PrintablePurchaseDoc
      title={title(doc)}
      officeName={doc.warehouse?.officeName}
      metaLeft={metaLeft}
      metaRight={metaRight}
      columns={columns}
      rows={rows}
      totalRows={doc.lines.length ? totals : undefined}
      signatures={[
        { roleLabel: "Prepared By", name: doc.createdBy },
        { roleLabel: "Approved By", name: doc.approvedBy ?? "" },
        { roleLabel: doc.type === "GATE_PASS" ? "Security / Gate" : "Received By", name: doc.type === "GATE_PASS" ? "" : (doc.request?.createdBy ?? "") },
      ]}
    />
  );
}

/**
 * Print for Inventory lists: `print(doc)` opens the document in the Purchase Order
 * format and starts printing; render `dialog` once in the page.
 */
export function useInventoryPrint(): { print: (doc: InventoryDocument | undefined) => void; dialog: ReactNode } {
  const [doc, setDoc] = useState<InventoryDocument | null>(null);
  const print = (next: InventoryDocument | undefined) => {
    if (!next) return;
    setDoc(next);
    // The sheet renders, then the browser's print (Save as PDF) opens.
    setTimeout(() => window.print(), 400);
  };
  const dialog = doc ? (
    <ModalDialog isOpen onClose={() => setDoc(null)} title={`${title(doc)} — ${doc.number}`} maxWidth="4xl">
      <div className="space-y-3">
        <InventoryPrintSheet doc={doc} />
        <PurchasePrintToolbar pdfUrl="" canExportPdf={false} onClose={() => setDoc(null)} />
      </div>
    </ModalDialog>
  ) : null;
  return { print, dialog };
}
