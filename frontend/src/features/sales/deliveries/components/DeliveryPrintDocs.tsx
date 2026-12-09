"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { amountInWords } from "../../lib/amount-in-words";
import { banglaDigits, dmy, money, packs, twelveHour } from "../../lib/doc-format";
import { PAYMENT_METHOD_LABELS } from "../../orders/schemas/order.schema";
import type { DeliveryDetail, DeliveryLine } from "../schemas/delivery.schema";
import type { DeliveryPrintContext } from "../services/delivery-pdf";

/*
 * Browser-printed delivery documents in the Managerium layout: Invoice Small Print,
 * Challan With Image, Sales Invoice (Bangla) and POS Invoice. Always black on white.
 */

type Props = { delivery: DeliveryDetail; context: DeliveryPrintContext };

const qty2 = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const withPacks = (line: DeliveryLine) => `${qty2(line.qty)}${line.altUomFactor ? ` ( ${packs(line.qty, line.altUomFactor)} )` : ""}`;
const deliveryType = (delivery: DeliveryDetail) =>
  delivery.orderFullyDelivered === null ? "Direct Delivery" : delivery.orderFullyDelivered ? "Full Delivered" : "Partial Delivered";
const contactTo = (delivery: DeliveryDetail) => delivery.contactPerson ?? delivery.buyerName ?? "";
const printedOn = () =>
  new Date().toLocaleString("en-US", { timeZone: "Asia/Dhaka", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p>
      <span className="font-bold">{label}</span> {children}
    </p>
  );
}

/** Item name with "Brand:" under it. */
function ItemText({ line }: { line: DeliveryLine }) {
  return (
    <>
      {line.itemName}
      {line.brand && (
        <>
          <br />
          <span className="font-bold">Brand:</span> {line.brand}
        </>
      )}
    </>
  );
}

/** Managerium's Amount In Words on these pages has no trailing "Only". */
const words = (amount: number) => amountInWords(amount).replace(/\s+Only$/i, "");
/** "936": a whole quantity without decimals (POS receipt). */
const count = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 3 });

/** `blank`: what an empty reference prints ("N/A" on the challan, nothing on the small invoice). */
function PartyBox({ delivery, blank = "N/A" }: { delivery: DeliveryDetail; blank?: string }) {
  return (
    <div className="grid grid-cols-2 gap-4 border border-black p-1.5">
      <div>
        <p className="font-bold">BILLING ADDRESS:</p>
        <p>Name: {delivery.customerName}</p>
        <p>Phone: {delivery.customerPhone}</p>
        <p>Address: {delivery.billingAddress}</p>
        <p>Sales By: {delivery.salesPersonName}</p>
      </div>
      <div>
        <p className="font-bold">SHIPPING ADDRESS:</p>
        <p>Contact To: {contactTo(delivery)}</p>
        <p>Address: {delivery.shippingAddress}</p>
        <p>Project/Outlet/Reference: {delivery.refProjectOutlet ?? blank}</p>
        <p>Delivery Type: {deliveryType(delivery)}</p>
      </div>
    </div>
  );
}

function InfoLine({ delivery, blank = "N/A", payment = true }: { delivery: DeliveryDetail; blank?: string; payment?: boolean }) {
  return (
    <div className="flex flex-wrap gap-x-4">
      <Labelled label="Date:">
        {dmy(delivery.deliveryDate)} {twelveHour(delivery.deliveryTime)}
      </Labelled>
      <Labelled label="Challan No:">{delivery.challanNo}</Labelled>
      <Labelled label="SO No:">{delivery.orderNumber}</Labelled>
      <Labelled label="PO/Ref:">{delivery.refCustomerPo ?? blank}</Labelled>
      {payment && <Labelled label="Payment Method:">{PAYMENT_METHOD_LABELS[delivery.paymentMethod]}</Labelled>}
    </div>
  );
}

function AmountBlock({ delivery }: { delivery: DeliveryDetail }) {
  return (
    <div className="flex items-start justify-between gap-6 break-inside-avoid">
      <div className="flex-1">
        <Labelled label="Amount In Words:">{words(delivery.totalAmount)}</Labelled>
        <Labelled label="Terms & Conditions:">{delivery.terms ?? ""}</Labelled>
      </div>
      <div className="w-44 border border-black p-1">
        <Labelled label="Total Amount:">{money(delivery.totalAmount)}</Labelled>
        {/* VAT is already included in the total; shown here for reference. */}
        <Labelled label="Total VAT:">{money(delivery.vatAmount)}</Labelled>
        <Labelled label="Pending Amount:">{money(delivery.pendingAmount)}</Labelled>
      </div>
    </div>
  );
}

const cell = "border border-black px-1.5 py-1 align-middle";

/** Invoice Small Print/Pdf: the sales invoice on a compact A4 page. */
export function InvoiceSmall({ delivery, context }: Props) {
  const head = context.head;
  return (
    <article className="mx-auto flex w-full max-w-[160mm] flex-col gap-2 py-6 text-[9px] leading-snug">
      <header className="relative text-center">
        {/* eslint-disable-next-line @next/next/no-img-element -- printed asset */}
        <img src="/company-logo.png" alt="" className="absolute top-0 left-0 size-8 object-contain" />
        <p className="text-[12px] font-bold">{head.companyName}</p>
        <p>Address: {head.address}</p>
        <p>{[head.phone && `Phone: ${head.phone}`, head.email && `Email: ${head.email}`].filter(Boolean).join(", ")}</p>
        <p>Website:</p>
      </header>
      <div className="text-center">
        <p className="inline-block border border-black px-1 font-bold">Sales Invoice #{delivery.number}</p>
        <p>({delivery.confirmation === "PENDING" ? "Pending" : "Confirmed"})</p>
      </div>
      <InfoLine delivery={delivery} blank="" />
      <PartyBox delivery={delivery} blank="" />
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {["SL", "Code/SKU", "Item Name & Description", "UOM", "Quantity", "Unit Price", "Total Price"].map((header, index) => (
              <th key={header} className={cn(cell, "font-bold", index >= 4 ? "text-right" : "text-left")}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {delivery.lines.map((line, index) => (
            <tr key={line.id} className="break-inside-avoid">
              <td className={cn(cell, "text-center")}>{index + 1}</td>
              <td className={cell}>{line.itemCode}</td>
              <td className={cell}>
                <ItemText line={line} />
              </td>
              <td className={cell}>{line.uom}</td>
              <td className={cn(cell, "text-right")}>{withPacks(line)}</td>
              <td className={cn(cell, "text-right")}>{money(line.rate)}</td>
              <td className={cn(cell, "text-right")}>{money(line.amount)}</td>
            </tr>
          ))}
          <tr className="font-bold">
            <td colSpan={4} className={cn(cell, "text-right")}>
              Total
            </td>
            <td className={cn(cell, "text-right")}>{qty2(delivery.totalQty)}</td>
            {/* Managerium leaves the price columns of the total row empty. */}
            <td className={cell} />
            <td className={cell} />
          </tr>
        </tbody>
      </table>
      <AmountBlock delivery={delivery} />
      <Labelled label="Remarks:">{delivery.remarks ?? ""}</Labelled>
      <Signatures left={{ heading: "Authorized Signature", rows: [`Designation: ${context.seller.designation}`, `Mobile: ${context.seller.mobile}`] }} />
      <footer className="mt-6 text-center text-[8px]">
        <p>{printedOn()}</p>
      </footer>
    </article>
  );
}

function Signatures({ left }: { left: { above?: string; heading: string; rows: string[] } }) {
  return (
    <div className="mt-14 flex items-end justify-between break-inside-avoid">
      <div>
        {left.above && <p>{left.above}</p>}
        <p className="border-t border-black pt-0.5 font-bold">{left.heading}</p>
        {left.rows.map((row) => (
          <p key={row}>{row}</p>
        ))}
      </div>
      <div>
        <p className="border-t border-black pt-0.5 font-bold">Receiver&apos;s Signature</p>
        <p>Name</p>
        <p>Designation:</p>
        <p>Mobile:</p>
      </div>
    </div>
  );
}

/** Challan With Image: the challan with prices and an image column (items have no photos yet, so it stays empty). */
export function ChallanWithImage({ delivery, context }: Props) {
  return (
    <article className="mx-auto flex w-full max-w-[175mm] flex-col gap-2 py-6 text-[10px] leading-snug">
      {/* eslint-disable-next-line @next/next/no-img-element -- printed asset */}
      <img src="/company-logo.png" alt={context.head.companyName} className="ml-6 size-8 object-contain" />
      <p className="self-start border border-black px-2 py-1 text-[12px]">
        Delivery Challan <span className="font-bold">{delivery.challanNo ?? delivery.number}</span>
      </p>
      <InfoLine delivery={delivery} payment={false} />
      <PartyBox delivery={delivery} />
      <table className="mt-1 w-full border-collapse">
        <thead>
          <tr>
            {["SL", "Image", "Code/SKU", "Item Name & Description", "UOM", "Quantity", "Unit Price", "Total Price"].map((header, index) => (
              <th key={header} className={cn(cell, "font-bold", index >= 5 ? "text-right" : "text-left")}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {delivery.lines.map((line, index) => (
            <tr key={line.id} className="break-inside-avoid">
              <td className={cn(cell, "text-center")}>{index + 1}</td>
              <td className={cn(cell, "w-14")} />
              <td className={cell}>{line.itemCode}</td>
              <td className={cell}>
                <ItemText line={line} />
              </td>
              <td className={cell}>{line.uom}</td>
              <td className={cn(cell, "text-right")}>{withPacks(line)}</td>
              <td className={cn(cell, "text-right")}>{money(line.rate)}</td>
              <td className={cn(cell, "text-right")}>{money(line.amount)}</td>
            </tr>
          ))}
          <tr className="font-bold">
            <td colSpan={5} className={cn(cell, "text-right")}>
              Total
            </td>
            <td className={cn(cell, "text-right")}>{qty2(delivery.totalQty)}</td>
            <td className={cell} />
            <td className={cell} />
          </tr>
        </tbody>
      </table>
      <div className="mt-4">
        <AmountBlock delivery={delivery} />
      </div>
      <Labelled label="Remarks:">{delivery.remarks ?? "N/A"}</Labelled>
    </article>
  );
}

/** Sales Invoice, Bangla version: hand-written-pad style with the logo as a watermark. */
export function InvoiceBangla({ delivery }: Props) {
  const [year, month, day] = delivery.deliveryDate.split("-");
  const rateTotal = delivery.lines.reduce((sum, line) => sum + line.rate, 0);
  const box = "inline-block min-w-6 border border-black px-1 text-center";
  return (
    <article lang="bn" className="relative mx-auto flex w-full max-w-[150mm] flex-col gap-2 pt-24 pb-6 text-[10px] leading-snug">
      {/* eslint-disable-next-line @next/next/no-img-element -- watermark */}
      <img src="/company-logo.png" alt="" className="pointer-events-none absolute top-1/2 left-1/2 w-36 -translate-x-1/2 -translate-y-1/2 opacity-15" />
      <p className="flex items-center justify-end gap-1 font-bold">
        তারিখ : <span className={box}>{banglaDigits(day)}</span>
        <span className={box}>{banglaDigits(month)}</span>
        <span className={box}>{banglaDigits(year)}</span>
      </p>
      <p className="border-b border-dashed border-black pb-0.5">
        <span className="font-bold">নামঃ</span> {delivery.customerName}
      </p>
      <p className="border-b border-dashed border-black pb-0.5">
        <span className="font-bold">ঠিকানাঃ</span> {delivery.billingAddress ?? delivery.shippingAddress}
      </p>
      <table className="mt-2 w-full border-collapse text-center">
        <thead>
          <tr>
            {["ক্রম", "পণ্যের বিবরণ", "পরিমান", "দর", "মূল্য"].map((header) => (
              <th key={header} className={cn(cell, "font-bold")}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {delivery.lines.map((line, index) => (
            <tr key={line.id} className="break-inside-avoid">
              <td className={cell}>{index + 1}</td>
              <td className={cell}>
                {line.itemName}
                {line.brand && (
                  <>
                    <br />
                    <span className="font-bold">Brand:</span> {line.brand}
                  </>
                )}
              </td>
              <td className={cell}>{qty2(line.qty)}</td>
              <td className={cell}>{money(line.rate)}</td>
              <td className={cell}>{money(line.amount)}</td>
            </tr>
          ))}
          <tr>
            <td className="border-0" colSpan={2} />
            <td className={cell}>{qty2(delivery.totalQty)}</td>
            <td className={cell}>{money(rateTotal)}</td>
            <td className={cell} />
          </tr>
          <tr className="font-bold">
            <td className="border-0" colSpan={2} />
            <td className={cell} colSpan={2}>
              মোট মূল্য =
            </td>
            <td className={cell}>{money(delivery.totalAmount)}</td>
          </tr>
          {/* VAT is already included in the total; shown here for reference. */}
          <tr>
            <td className="border-0" colSpan={2} />
            <td className={cell} colSpan={2}>
              ভ্যাট =
            </td>
            <td className={cell}>{money(delivery.vatAmount)}</td>
          </tr>
        </tbody>
      </table>
      <p className="mt-6 self-end border-t border-black px-6 pt-1 text-center">বিক্রেতার স্বাক্ষর</p>
    </article>
  );
}

/** POS Invoice: an 80 mm receipt, printed in the middle of the A4 page as on Managerium. */
export function PosInvoice({ delivery, context }: Props) {
  const row = "flex justify-between gap-2";
  return (
    // Printed: a page-high column with the receipt centred in it (a little under 297 mm, so it never spills onto a second page).
    <article className="mx-auto flex w-[80mm] flex-col gap-1.5 py-6 text-[8.5px] leading-tight print:h-[290mm] print:justify-center print:py-0">
      <div className={row}>
        <div>
          <p className="text-[10px] font-bold">{context.head.companyName}</p>
          {context.head.phone && <Labelled label="Contact:">{context.head.phone}</Labelled>}
        </div>
        <div className="text-right">
          <p className="text-[11px] font-bold">INVOICE</p>
          <Labelled label="Number:">{delivery.number}</Labelled>
          <Labelled label="Date:">{dmy(delivery.deliveryDate)}</Labelled>
        </div>
      </div>
      <div className={row}>
        <div>
          <p className="font-bold">Bill To:</p>
          <p>{delivery.customerName}</p>
          <p>{delivery.customerPhone}</p>
        </div>
        <div className="text-right">
          <p className="font-bold">Shipping Details:</p>
          <p>Contact To: {contactTo(delivery)}</p>
          <p>Address: {delivery.shippingAddress}</p>
        </div>
      </div>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-y border-black">
            <th className="text-left font-bold">Item Description</th>
            <th className="text-right font-bold">Qty</th>
            <th className="text-right font-bold">Price</th>
          </tr>
        </thead>
        <tbody>
          {delivery.lines.map((line) => (
            <tr key={line.id}>
              <td className="pr-2">{line.itemName}</td>
              <td className="text-right align-top">{qty2(line.qty)}</td>
              <td className="text-right align-top">{money(line.rate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className={cn(row, "border-t border-black pt-1")}>
        <p>Total Item: {count(delivery.totalQty)}</p>
        <div className="text-right">
          <p>Sub Total: {money(delivery.itemsTotal)}</p>
          <p>Discount: {money(delivery.discountAmount)}</p>
          <p>Delivery Charge: {money(delivery.deliveryCharge)}</p>
          <p className="mt-0.5 bg-black/10 px-1 font-bold">Grand total: {money(delivery.totalAmount)}</p>
          {/* VAT is already included in the grand total; shown here for reference. */}
          <p className="px-1">Total VAT: {money(delivery.vatAmount)}</p>
        </div>
      </div>
    </article>
  );
}
