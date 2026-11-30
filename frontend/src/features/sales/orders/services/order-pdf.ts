import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { amountInWords } from "../../lib/amount-in-words";
import { SalesDocPdf, TIME_ZONE, dmy, money, round2, systemGenerated, type DocCell } from "../../lib/sales-doc-pdf";
import { ORDER_STATUS_LABELS, type OrderDetail, type OrderLine } from "../schemas/order.schema";
import { getOrder } from "./order.service";

/** "2 Bag - 0.00 PCS": whole alternative units plus what is left in the base unit. */
function altQtyText(line: OrderLine): string {
  if (!line.altUomFactor || !line.altUom) return "";
  const whole = Math.floor(round2(line.qty / line.altUomFactor) + 1e-9);
  return `${whole} ${line.altUom} - ${money(round2(line.qty - whole * line.altUomFactor))} ${line.uom}`;
}

async function extrasOf(order: OrderDetail) {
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
    designation: record?.salesPerson?.designation ?? "",
    mobile: record?.salesPerson?.phone ?? "",
    brands: new Map((record?.lines ?? []).filter((line) => line.item.brand).map((line) => [line.id, line.item.brand as string])),
  };
}

/** The sales order as an A4 portrait PDF in the Managerium layout. */
export async function orderPdf(actor: Actor, id: string): Promise<{ number: string; bytes: Uint8Array }> {
  const order = await getOrder(actor, id);
  const extras = await extrasOf(order);
  const pdf = await SalesDocPdf.create(`Sales Order ${order.number}`);

  pdf.letterhead({ companyName: order.companyName, officeName: order.officeName, address: order.officeAddress, phone: extras.officePhone, email: extras.officeEmail });
  pdf.titleBox(`Sales Order #${order.number}`);
  pdf.infoLine([
    ["Sales Quotation No:", order.quotationNumber ?? "N/A"],
    ["Date:", dmy(order.orderDate)],
    ["Time:", new Date(order.createdAt).toLocaleTimeString("en-US", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" })],
    ["PO/Ref:", [order.refCustomerPo, dmy(order.refCustomerPoDate)].filter(Boolean).join(", ")],
  ]);
  pdf.partyBox(
    {
      heading: "BILLING DETAILS:",
      rows: [
        ["Name:", order.customerName],
        ["Phone:", order.customerPhone ?? ""],
        ["Address:", order.billingAddress ?? ""],
        ["Invoice Type:", order.territory ?? order.customerGroup ?? ""],
        ["Status:", ORDER_STATUS_LABELS[order.status]],
      ],
    },
    {
      heading: "SHIPPING DETAILS:",
      rows: [
        ["Contact To:", order.contactPerson ?? ""],
        ["Contact Number:", order.customerPhone ?? ""],
        ["Address:", order.shippingAddress ?? ""],
        ["Project/Outlet/Reference:", order.refProjectOutlet ?? ""],
      ],
    },
  );

  const widths = pdf.table(
    [
      { header: "SL", width: 22, align: "center" },
      { header: "Code/SKU", width: 64 },
      { header: "Item Name & Description", width: 150 },
      { header: "UOM", width: 34 },
      { header: "Qty", width: 52, align: "right" },
      { header: "Alt. Qty", width: 82, align: "right" },
      { header: "Unit Price", width: 56, align: "right" },
      { header: "Total Price", width: 75, align: "right" },
    ],
    order.lines.map((line, index): DocCell[] => {
      const brand = extras.brands.get(line.id);
      return [
        String(index + 1),
        line.itemCode,
        [{ text: line.itemName }, ...(brand ? [{ label: "Brand:", text: brand }] : [])],
        line.uom,
        money(line.qty),
        altQtyText(line),
        money(line.unitPrice),
        money(line.lineTotal),
      ];
    }),
  );
  pdf.totalsUnder(widths, { 4: money(order.totalQty) }, { at: 3, text: "Total" });

  const lineDiscount = round2(order.lines.reduce((sum, line) => sum + (line.grossAmount * line.discountPercent) / 100, 0));
  const grossTotal = round2(order.lines.reduce((sum, line) => sum + line.grossAmount, 0));
  pdf.wordsAndTotals(
    [["Amount In Word (Taka):", amountInWords(order.salesTotal)], ...(order.remarks ? ([["Remarks:", order.remarks]] as [string, string][]) : [])],
    [
      ["Total Amount:", money(grossTotal)],
      ["Discount:", money(round2(lineDiscount + order.discountAmount))],
      ["Item Total:", money(order.itemsTotal)],
      ["Total VAT:", money(order.vatAmount)],
      ...(order.aitAmount ? ([["Total AIT:", money(order.aitAmount)]] as [string, string][]) : []),
      ...(order.deliveryCharge ? ([["Delivery Charge:", money(order.deliveryCharge)]] as [string, string][]) : []),
      ...(order.unloadingCharge ? ([["Unloading Charge:", money(order.unloadingCharge)]] as [string, string][]) : []),
      ["Sales Total:", money(order.salesTotal)],
    ],
  );
  pdf.numberedTerms("Terms & Condition:", order.terms);
  pdf.signatures(
    {
      above: order.salesPersonName ?? order.createdByName,
      heading: "Authorized Signature",
      rows: [
        ["Designation:", extras.designation],
        ["Mobile:", extras.mobile],
      ],
    },
    {
      heading: "Receiver's Signature",
      rows: [
        ["Name:", ""],
        ["Designation:", ""],
        ["Mobile:", ""],
      ],
    },
  );
  return { number: order.number, bytes: await pdf.finish(systemGenerated()) };
}
