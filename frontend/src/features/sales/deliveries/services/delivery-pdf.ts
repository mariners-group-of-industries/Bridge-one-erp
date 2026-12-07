import type { Actor } from "@/lib/auth/actor";
import { db } from "@/lib/prisma/client";
import { amountInWords } from "../../lib/amount-in-words";
import { SalesDocPdf, dmy, money, packs, systemGenerated, twelveHour, type DocCell, type Letterhead, type Pair } from "../../lib/sales-doc-pdf";
import { PAYMENT_METHOD_LABELS } from "../../orders/schemas/order.schema";
import type { DeliveryDetail, DeliveryLine } from "../schemas/delivery.schema";
import { getDelivery } from "./delivery.service";

/*
 * Delivery documents in the Managerium layout: Sales Invoice and Delivery Challan
 * (with the letterhead, or without it for pre-printed pads) and Mushak 6.3.
 */

type Doc = { number: string; bytes: Uint8Array };

const qty = (value: number, digits = 2) => value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
/** "240.00 ( 10-0 )": quantity with whole packs and loose units. */
const qtyWithPacks = (line: DeliveryLine) => `${qty(line.qty)}${line.altUomFactor ? ` ( ${packs(line.qty, line.altUomFactor)} )` : ""}`;
const itemCell = (line: DeliveryLine): DocCell => [{ text: line.itemName }, ...(line.brand ? [{ label: "Brand:", text: line.brand }] : [])];
/** "05:04:00 PM": the invoice prints the delivery time with seconds, as on Managerium. */
const withSeconds = (time: string | null) => twelveHour(time).replace(/^(\d{2}:\d{2})/, "$1:00");
/** Mushak 6.3 prints plain numbers without trailing zeros ("62.2", "14928"). */
const bare = (value: number) => String(Math.round(value * 100) / 100);

/** Office / business unit contact and the people who sign (also served to the browser print pages). */
export async function contextOf(delivery: DeliveryDetail) {
  const record = await db().salesDelivery.findUnique({
    where: { id: delivery.id },
    select: {
      office: { select: { phone: true, email: true } },
      businessUnit: { select: { name: true, address: true, contactNumber: true, email: true } },
      salesPerson: { select: { designation: true, phone: true } },
    },
  });
  // Who entered the delivery (Distribution & Logistics signs the challan).
  const userId = delivery.createdBy && /^[0-9a-f-]{36}$/i.test(delivery.createdBy) ? delivery.createdBy : null;
  const user = userId
    ? await db().user.findUnique({ where: { id: userId }, select: { name: true, phone: true, employee: { select: { designation: true, mobile: true } } } })
    : null;
  const head: Letterhead = {
    companyName: delivery.companyName,
    officeName: delivery.officeName,
    address: delivery.officeAddress || record?.businessUnit.address,
    phone: record?.office?.phone || record?.businessUnit.contactNumber,
    email: record?.office?.email || record?.businessUnit.email,
  };
  return {
    head,
    unit: record?.businessUnit ?? null,
    seller: { name: delivery.salesPersonName ?? "", designation: record?.salesPerson?.designation ?? "", mobile: record?.salesPerson?.phone ?? "" },
    issuer: { name: user?.name ?? delivery.createdBy ?? "", designation: user?.employee?.designation ?? "", mobile: user?.employee?.mobile || user?.phone || "" },
  };
}

const deliveryType = (delivery: DeliveryDetail) =>
  delivery.orderFullyDelivered === null ? "Direct Delivery" : delivery.orderFullyDelivered ? "Full Delivered" : "Partial Delivered";
const contactTo = (delivery: DeliveryDetail) => [delivery.contactPerson ?? delivery.buyerName, delivery.buyerMobile ?? delivery.customerPhone].filter(Boolean).join(" - ");
const receiver: Pair[] = [
  ["Name:", ""],
  ["Designation:", ""],
  ["Mobile:", ""],
];

/**
 * "Transportation Details:" and its numbered lines, as on Managerium: vehicle, driver and
 * driver's number always (even when blank), then whatever else the delivery's Vehicle card holds.
 */
const transport = (delivery: DeliveryDetail): Pair[] => {
  const vehicle = [delivery.vehicleName, delivery.vehicleSize].filter(Boolean).join(", ");
  const lines: [string, string | null][] = [
    // The first three always print; the rest only when filled in.
    ["Vehicle No", `${delivery.vehicleNo ?? ""}${vehicle ? ` (${vehicle})` : ""}`],
    ["Driver Name", [delivery.driverEmployeeName, delivery.driverName].filter(Boolean).join(" / ")],
    ["Driver No", delivery.driverPhone ?? ""],
    ["Chassis No", delivery.chassisNumber],
    ["Service Provider", [delivery.serviceProvider?.replace(/[\s,]+$/, ""), delivery.vehicleContact].filter(Boolean).join(", ") || null],
    ["Transporter", delivery.transporterName],
    ["Security Code", delivery.securityCode],
  ];
  return [
    ["Transportation Details:", ""],
    ...lines.filter(([, value], at) => at < 3 || value).map(([label, value], index): Pair => ["", `${index + 1}.${label}:${value}`]),
  ];
};

function billing(delivery: DeliveryDetail, phoneLabel: string): { heading: string; rows: Pair[] } {
  return {
    heading: "BILLING ADDRESS:",
    rows: [
      ["Name:", delivery.customerName],
      ["Customer Code:", delivery.customerCode],
      [phoneLabel, delivery.customerPhone ?? ""],
      ["Address:", delivery.billingAddress ?? ""],
      ["Sales By:", delivery.salesPersonName ?? ""],
    ],
  };
}

function shipping(delivery: DeliveryDetail, refLabel: string): { heading: string; rows: Pair[] } {
  return {
    heading: "SHIPPING ADDRESS:",
    rows: [
      ["Contact To:", contactTo(delivery)],
      ["Address:", delivery.shippingAddress ?? ""],
      [refLabel, delivery.refProjectOutlet ?? ""],
      ["Delivery Type:", deliveryType(delivery)],
    ],
  };
}

/** Sales Invoice (#SD-…): items with prices, amount in words, total and pending amount. */
export async function deliveryInvoicePdf(actor: Actor, id: string, withHeader: boolean): Promise<Doc> {
  const delivery = await getDelivery(actor, id);
  const context = await contextOf(delivery);
  const pdf = await SalesDocPdf.create(`Sales Invoice ${delivery.number}`);
  pdf.letterhead(context.head, withHeader, true);
  pdf.titleBox(`Sales Invoice #${delivery.number}`, `(${delivery.confirmation === "PENDING" ? "Pending" : "Confirmed"})`);
  pdf.infoLine([
    ["Date:", [dmy(delivery.deliveryDate), withSeconds(delivery.deliveryTime)].filter(Boolean).join(" ")],
    ["Challan No:", delivery.challanNo ?? ""],
    ["SO No:", delivery.orderNumber ?? ""],
    ["PO/Ref:", delivery.refCustomerPo ?? ""],
    ["Payment Method:", PAYMENT_METHOD_LABELS[delivery.paymentMethod]],
  ]);
  pdf.partyBox(billing(delivery, "Phone:"), shipping(delivery, "Project/Outlet/Reference:"));
  const widths = pdf.table(
    [
      { header: "SL", width: 20, align: "center" },
      { header: "Code/SKU", width: 66 },
      { header: "Item Name & Description", width: 150 },
      { header: "UOM", width: 32 },
      { header: "Alt. UOM", width: 40 },
      { header: "Quantity", width: 72, align: "right" },
      { header: "Unit Price", width: 52, align: "right" },
      { header: "Total Price", width: 66, align: "right" },
    ],
    delivery.lines.map((line, index) => [String(index + 1), line.itemCode, itemCell(line), line.uom ?? "", line.altUom ?? "", qtyWithPacks(line), money(line.rate), money(line.amount)]),
  );
  pdf.totalsUnder(widths, { 5: qty(delivery.totalQty), 7: money(delivery.itemsTotal) }, { at: 4, text: "Total" });
  const charges: Pair[] = [
    ...(delivery.discountAmount ? ([["Discount:", money(delivery.discountAmount)]] as Pair[]) : []),
    ...(delivery.deliveryCharge ? ([["Delivery Charge:", money(delivery.deliveryCharge)]] as Pair[]) : []),
    ...(delivery.unloadingCharge ? ([["Unloading Charge:", money(delivery.unloadingCharge)]] as Pair[]) : []),
  ];
  pdf.wordsAndTotals(
    [
      ["Amount In Word:", amountInWords(delivery.totalAmount)],
      ...transport(delivery),
      ["Terms & Condition:", delivery.terms?.replace(/\s+/g, " ") ?? ""],
      ...(delivery.remarks ? ([["Remarks:", delivery.remarks]] as Pair[]) : []),
    ],
    // VAT is shown only: it is never added to (or taken out of) the total.
    [["Total Amount:", money(delivery.totalAmount)], ["Total VAT:", money(delivery.vatAmount)], ...charges, ...(delivery.paidAmount ? ([["Paid Amount:", money(delivery.paidAmount)]] as Pair[]) : []), ["Pending Amount:", money(delivery.pendingAmount)]],
    false,
  );
  pdf.signatures(
    {
      above: context.seller.name,
      heading: "Authorized Signature",
      rows: [
        ["Designation:", context.seller.designation],
        ["Mobile:", context.seller.mobile],
      ],
    },
    { heading: "Receiver's Signature", rows: receiver },
  );
  return { number: delivery.number, bytes: await pdf.finish(systemGenerated()) };
}

/** Delivery Challan (#CH-…): what goes on the truck, in units and packs, no prices. */
export async function deliveryChallanPdf(actor: Actor, id: string, withHeader = true): Promise<Doc> {
  const delivery = await getDelivery(actor, id);
  const context = await contextOf(delivery);
  const challan = delivery.challanNo ?? delivery.number;
  const pdf = await SalesDocPdf.create(`Delivery Challan ${challan}`);
  pdf.letterhead(context.head, withHeader, true);
  pdf.titleBox(`Delivery Challan #${challan}`);
  pdf.infoLine([
    ["Date:", dmy(delivery.deliveryDate)],
    ["Sales Order No:", delivery.orderNumber ?? ""],
    ["Sales Invoice No:", delivery.number],
    ["PO/Ref:", delivery.refCustomerPo ?? ""],
  ]);
  pdf.partyBox(billing(delivery, "Mobile:"), shipping(delivery, "Project/Outlet/Ref.:"));
  const widths = pdf.table(
    [
      { header: "SL", width: 24, align: "center" },
      { header: "Code/SKU", width: 70 },
      { header: "Item Name & Description", width: 150 },
      { header: "UOM", width: 34 },
      { header: "Alt. UOM", width: 40 },
      { header: "Qty", width: 72, align: "right" },
      { header: "Alt. Qty", width: 72, align: "right" },
    ],
    delivery.lines.map((line, index) => [String(index + 1), line.itemCode, itemCell(line), line.uom ?? "", line.altUom ?? "", qty(line.qty, 4), line.altUomFactor ? qtyWithPacks(line) : ""]),
  );
  pdf.totalsUnder(widths, { 5: qty(delivery.totalQty) }, { at: 4, text: "Total" });
  pdf.wordsAndTotals(
    [
      ["Terms & Condition:", delivery.terms?.replace(/\s+/g, " ") ?? ""],
      ["Remarks:", delivery.remarks ?? ""],
      ...transport(delivery),
    ],
    [],
  );
  pdf.signatures(
    {
      above: context.issuer.name,
      heading: "Authorized Signature",
      rows: [
        ["Designation:", context.issuer.designation],
        ["Mobile:", context.issuer.mobile],
      ],
    },
    { note: "Goods Received in Good Condition", heading: "Receiver's Signature", rows: receiver },
  );
  return { number: challan, bytes: await pdf.finish(systemGenerated(new Date(), "printed on")) };
}

/** Mushak 6.3 (NBR tax challan), A4 portrait as on Managerium. */
export async function deliveryMushakPdf(actor: Actor, id: string): Promise<Doc> {
  const delivery = await getDelivery(actor, id);
  const context = await contextOf(delivery);
  const pdf = await SalesDocPdf.create(`Mushak 6.3 ${delivery.number}`);
  const center = (text: string, size = 9, bold = false) => {
    pdf.aligned(text, 30, pdf.contentWidth, pdf.y - size, size, bold ? pdf.bold : pdf.font, "center");
    pdf.y -= size + 3;
  };
  const top = pdf.y;
  center("Government of the People's Republic of Bangladesh");
  center("National Board of Revenue");
  // "MUSHAK 6.3" box on the right.
  const tag = "MUSHAK 6.3";
  const tagW = pdf.bold.widthOfTextAtSize(tag, 10) + 12;
  pdf.box(30 + pdf.contentWidth - tagW, top - 28, tagW, 18, 1.2);
  pdf.text(tag, 30 + pdf.contentWidth - tagW + 6, top - 41, 10, pdf.bold);
  pdf.y -= 10;
  center("Tax Challan");
  center("[See Clauses (C) and (f) of Sub-Rule (1) of Rule 40]");
  center(`Name of Registered Person: ${context.unit?.name ?? delivery.companyName}`);
  center(`BIN of Registered Person: ${delivery.officeBin ?? ""}`);
  center(`Challan Issuing Address: ${context.head.address ?? ""}`);
  pdf.y -= 8;

  const left: Pair[] = [
    ["Name of Purchaser:", delivery.customerName],
    ["Address of Purchaser:", delivery.billingAddress ?? ""],
    ["Destination of Supply:", delivery.shippingAddress ?? ""],
    ["BIN of Purchaser (if applicable):", delivery.customerBin ?? ""],
    ["Nature and Number of Vehicle:", [delivery.vehicleSize, delivery.vehicleNo].filter(Boolean).join(" ")],
  ];
  const right: Pair[] = [
    ["Invoice No:", delivery.vatChallanNo ?? delivery.number],
    ["Date of Issue:", dmy(delivery.deliveryDate)],
    ["Time of Issue:", twelveHour(delivery.deliveryTime)],
  ];
  const infoTop = pdf.y;
  left.forEach(([label, value], index) => pdf.labelled(label, value, 30, infoTop - 9 - index * 11, pdf.contentWidth * 0.6, 8.5, 10));
  right.forEach(([label, value], index) => pdf.labelled(label, value, 30 + pdf.contentWidth * 0.75, infoTop - 9 - index * 11, pdf.contentWidth * 0.25, 8.5, 10));
  pdf.y = infoTop - left.length * 11 - 10;

  const plain = (value: number) => value.toFixed(2);
  const supplementary = 0;
  const rows = delivery.lines.map((line, index) => {
    const total = line.baseAmount;
    return [
      String(index + 1),
      line.itemName,
      line.uom ?? "",
      `${qty(line.qty, 0)}${line.altUomFactor ? ` ( ${packs(line.qty, line.altUomFactor)} )` : ""}`,
      bare(line.qty ? total / line.qty : line.rate),
      bare(total),
      supplementary.toFixed(4),
      plain(0),
      plain(line.vatPercent),
      plain(line.vatAmount),
      plain(total + line.vatAmount),
    ];
  });
  const sum = (pick: (line: DeliveryLine) => number) => plain(delivery.lines.reduce((total, line) => total + pick(line), 0));
  rows.push(["", "Total", "", "", "", bare(delivery.lines.reduce((total, line) => total + line.baseAmount, 0)), "", plain(0), "", sum((line) => line.vatAmount), sum((line) => line.baseAmount + line.vatAmount)]);
  pdf.table(
    [
      { header: "SL NO", width: 28, align: "center" },
      { header: "GOODS/SERVICE DESCRIPTION (INCASES WITH BRAND NAME)", width: 150, align: "center" },
      { header: "UNIT OF SUPPLY", width: 34, align: "center" },
      { header: "QUANTITY", width: 48, align: "center" },
      { header: "UNIT VALUE (TAKA)", width: 40, align: "center" },
      { header: "TOTAL VALUE (TAKA)", width: 52, align: "center" },
      { header: "SUPPLEMENTARY DUTY (PERCENTAGE)", width: 62, align: "center" },
      { header: "AMOUNT SUPPLEMENTARY DUTY (TAKA)", width: 62, align: "center" },
      { header: "VALUE ADDED TAX RATE/ SPECIFIC TAX", width: 46, align: "center" },
      { header: "VALUE ADDED TAX/ SPECIFIC TAX AMOUNT (TAKA)", width: 56, align: "center" },
      { header: "VALUE ALL KINDS OF DUTY & TAX", width: 52, align: "center" },
    ],
    rows,
    // Portrait: the eleven columns need the smaller type Managerium uses.
    { size: 6, headerAlign: "center", subHeader: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"] },
  );
  pdf.y -= 14;
  for (const label of ["Name of organization Officer-in-charge:", "Designation:", "Signature:", "Seal:"]) {
    pdf.ensure(12);
    pdf.text(label, 30, pdf.y - 8, 7.5);
    pdf.y -= 11;
  }
  return { number: delivery.number, bytes: await pdf.finish(systemGenerated()) };
}

export type DeliveryPrintContext = Awaited<ReturnType<typeof contextOf>>;

/** Letterhead and signers of a delivery, for the browser print pages. */
export async function deliveryPrintContext(actor: Actor, id: string): Promise<DeliveryPrintContext> {
  return contextOf(await getDelivery(actor, id));
}
