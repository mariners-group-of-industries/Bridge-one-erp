"use client";

import { Eye, Printer } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { CheckboxField, SelectField, TextField } from "@/components/ui/form-field";
import { Card, ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { ComboPick } from "../../components/ComboPick";
import { formatDay, useToday } from "../../lib/use-today";
import type { BusinessUnitOption } from "../../masters/schemas/masters.schema";
import { fetchCustomers, fetchItems, fetchSalesLookups } from "../../masters/services/masters.api";
import { fetchDeliveries } from "../services/delivery.api";

/** Labels on one A4 sheet: 2 columns x 5 rows. */
const PER_PAGE = 10;
const MAX_PRINTS = 500;

interface StickerForm {
  businessUnitId: string;
  customerId: string;
  addressId: string;
  deliveryId: string;
  challanNo: string;
  poNo: string;
  poDate: string;
  itemId: string;
  color: string;
  quantity: string;
  deliveryDate: string;
  batchNo: string;
  prints: string;
  withLogo: boolean;
}

/** What one label prints. */
interface Sticker {
  fromName: string;
  fromAddress: string;
  toName: string;
  toAddress: string;
  itemName: string;
  itemCode: string;
  poNo: string;
  poDate: string;
  challanNo: string;
  deliveryDate: string;
  batchNo: string;
  color: string;
  quantity: string;
  withLogo: boolean;
}

/** Sticker Print (as in Managerium): carton / bag labels on A4, 10 per page. */
export function StickerPrintView() {
  const today = useToday();
  const lookups = useResource("sales-lookups", fetchSalesLookups);
  if (lookups.error || !today || !lookups.data) {
    return (
      <PageContainer>
        <PageHead title="Sticker Print" />
        <Card>{lookups.error ? <ErrorState message={errorMessage(lookups.error)} onRetry={lookups.reload} /> : <LoadingState />}</Card>
      </PageContainer>
    );
  }
  return <StickerPrintForm today={today} units={lookups.data.businessUnits} />;
}

function StickerPrintForm({ today, units }: { today: string; units: BusinessUnitOption[] }) {
  const [form, setForm] = useState<StickerForm>({
    businessUnitId: units[0]?.id ?? "",
    customerId: "",
    addressId: "",
    deliveryId: "",
    challanNo: "",
    poNo: "",
    poDate: "",
    itemId: "",
    color: "",
    quantity: "",
    deliveryDate: today,
    batchNo: "",
    prints: "2",
    withLogo: false,
  });
  const [errors, setErrors] = useState<Partial<Record<keyof StickerForm, string>>>({});
  const set = <K extends keyof StickerForm>(key: K, value: StickerForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const unit = units.find((candidate) => candidate.id === form.businessUnitId);
  const unitId = unit?.id;
  const customers = useResource(unitId ? `customers:${unitId}` : null, () => fetchCustomers(unitId!));
  const items = useResource(unitId ? `items:${unitId}` : null, () => fetchItems(unitId!));
  const deliveries = useResource(form.customerId ? `sticker-deliveries:${form.customerId}` : null, () => fetchDeliveries({ customerId: form.customerId }));

  const customer = customers.data?.find((candidate) => candidate.id === form.customerId);
  const item = items.data?.find((candidate) => candidate.id === form.itemId);
  const customerOptions = useMemo(
    () =>
      (customers.data ?? [])
        .filter((candidate) => candidate.isActive && !candidate.isAnonymous)
        .map((candidate) => ({ id: candidate.id, label: `${candidate.code} - ${candidate.name}${(candidate.billingContactNo || candidate.phone) ? ` (${candidate.billingContactNo || candidate.phone})` : ""}` })),
    [customers.data],
  );
  const itemOptions = useMemo(
    () => (items.data ?? []).filter((candidate) => candidate.isActive !== false && candidate.canBeSold).map((candidate) => ({ id: candidate.id, label: `${candidate.code} - ${candidate.name} (${candidate.uom})` })),
    [items.data],
  );
  // Shipping addresses: the customer's ship-to addresses, else its own address.
  const addresses = useMemo(() => {
    if (!customer) return [];
    const list = customer.addresses.map((address) => ({ value: address.id, label: address.label ? `${address.label}: ${address.address}` : address.address, address: address.address }));
    if (list.length === 0 && customer.address) list.push({ value: "customer", label: customer.address, address: customer.address });
    return list;
  }, [customer]);
  const shipping = addresses.find((address) => address.value === form.addressId)?.address ?? "";

  function pickCustomer(id: string | null) {
    const next = customers.data?.find((candidate) => candidate.id === id);
    const first = next ? (next.addresses.find((address) => address.isDefault) ?? next.addresses[0]) : undefined;
    setForm((current) => ({
      ...current,
      customerId: id ?? "",
      addressId: first?.id ?? (next?.address ? "customer" : ""),
      deliveryId: "",
      challanNo: "",
      poNo: "",
      poDate: "",
    }));
    setErrors((current) => ({ ...current, customerId: undefined, addressId: undefined }));
  }

  /** An invoice fills its challan, PO no and PO date (all still editable). */
  function pickDelivery(id: string) {
    const row = deliveries.data?.rows.find((candidate) => candidate.id === id);
    setForm((current) => ({
      ...current,
      deliveryId: id,
      challanNo: row?.challanNo ?? current.challanNo,
      poNo: row?.refCustomerPo ?? current.poNo,
      poDate: row?.refCustomerPoDate ?? current.poDate,
    }));
  }

  const invoices = (deliveries.data?.rows ?? []).filter((row) => !row.deleted);
  const prints = Math.min(MAX_PRINTS, Math.max(0, Math.floor(Number(form.prints) || 0)));
  const sticker: Sticker = {
    fromName: unit?.name ?? "",
    fromAddress: unit?.address ?? "",
    toName: customer?.name ?? "",
    toAddress: shipping,
    itemName: item?.name ?? "",
    itemCode: item?.code ?? "",
    poNo: form.poNo,
    poDate: form.poDate ? formatDay(form.poDate) : "",
    challanNo: form.challanNo,
    deliveryDate: form.deliveryDate ? formatDay(form.deliveryDate) : "",
    batchNo: form.batchNo,
    color: form.color,
    quantity: form.quantity,
    withLogo: form.withLogo,
  };
  const pages = Array.from({ length: Math.ceil(prints / PER_PAGE) }, (_, page) => Math.min(PER_PAGE, prints - page * PER_PAGE));
  const [page, setPage] = useState(0);
  const shownPage = Math.min(page, Math.max(0, pages.length - 1));

  function print(event: FormEvent) {
    event.preventDefault();
    const missing: Partial<Record<keyof StickerForm, string>> = {};
    if (!form.businessUnitId) missing.businessUnitId = "Select From.";
    if (!form.customerId) missing.customerId = "Select a customer.";
    if (!form.addressId) missing.addressId = "Select a shipping address.";
    if (!form.itemId) missing.itemId = "Select an item.";
    if (!form.quantity.trim()) missing.quantity = "Enter the quantity.";
    if (!form.deliveryDate) missing.deliveryDate = "Enter the delivery date.";
    if (!form.batchNo.trim()) missing.batchNo = "Enter the batch no.";
    if (prints < 1) missing.prints = `Enter 1 to ${MAX_PRINTS}.`;
    setErrors(missing);
    if (Object.keys(missing).length === 0) window.print();
  }

  return (
    <PageContainer className="max-w-none">
      <PageHead title="Sticker Print" />
      <Card className="print:hidden">
        <form onSubmit={print} noValidate className="grid grid-cols-1 items-start gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <SelectField
            label="From"
            required
            error={errors.businessUnitId}
            value={form.businessUnitId}
            disabled={units.length === 1}
            onChange={(event) => setForm((current) => ({ ...current, businessUnitId: event.target.value, customerId: "", addressId: "", deliveryId: "", itemId: "" }))}
            options={units.map((candidate) => ({ value: candidate.id, label: candidate.name }))}
          />
          <ComboPick
            label="To"
            required
            error={errors.customerId ?? (customers.error ? errorMessage(customers.error) : undefined)}
            placeholder="Select/Search Customer"
            loading={customers.loading && !customers.data}
            options={customerOptions}
            selectedId={form.customerId}
            onPick={pickCustomer}
          />
          <SelectField
            label="Shipping Address"
            required
            error={errors.addressId}
            disabled={!customer}
            value={form.addressId}
            title={shipping || undefined}
            onChange={(event) => set("addressId", event.target.value)}
            options={[{ value: "", label: "Select Shipping Address" }, ...addresses.map(({ value, label }) => ({ value, label }))]}
          />
          <SelectField
            label="Invoice No (Optional)"
            disabled={!form.customerId || !deliveries.data}
            value={form.deliveryId}
            onChange={(event) => pickDelivery(event.target.value)}
            options={[
              { value: "", label: deliveries.loading ? "Loading..." : form.customerId && invoices.length === 0 ? "No invoice for this customer" : "Select Invoice No" },
              ...invoices.map((row) => ({ value: row.id, label: `${row.number} (${formatDay(row.deliveryDate)})` })),
            ]}
          />
          <TextField label="Challan No" placeholder="Challan No" value={form.challanNo} onChange={(event) => set("challanNo", event.target.value)} />
          <TextField label="PO No" placeholder="PO No" value={form.poNo} onChange={(event) => set("poNo", event.target.value)} />
          <TextField label="PO Date" type="date" value={form.poDate} onChange={(event) => set("poDate", event.target.value)} />

          <ComboPick
            className="sm:col-span-2"
            label="Item Name"
            required
            error={errors.itemId ?? (items.error ? errorMessage(items.error) : undefined)}
            placeholder="Select/Search Item"
            loading={items.loading && !items.data}
            options={itemOptions}
            selectedId={form.itemId}
            onPick={(id) => set("itemId", id ?? "")}
          />
          <TextField label="Code" placeholder="Item Code" value={item?.code ?? ""} readOnly tabIndex={-1} />
          <TextField label="Color" placeholder="Color" value={form.color} onChange={(event) => set("color", event.target.value)} />
          <TextField label="Quantity" required error={errors.quantity} placeholder="e.g. 132X06" value={form.quantity} onChange={(event) => set("quantity", event.target.value)} />
          <TextField label="Delivery Date" type="date" required error={errors.deliveryDate} value={form.deliveryDate} onChange={(event) => set("deliveryDate", event.target.value)} />
          <TextField label="Batch No" required error={errors.batchNo} placeholder="Batch No" value={form.batchNo} onChange={(event) => set("batchNo", event.target.value)} />
          <TextField label="Number of Prints" type="number" min={1} max={MAX_PRINTS} error={errors.prints} value={form.prints} onChange={(event) => set("prints", event.target.value)} />
          <div className="flex items-center gap-3 self-end sm:col-span-2 xl:col-span-2">
            <CheckboxField label="With Logo" checked={form.withLogo} onChange={(event) => set("withLogo", event.target.checked)} />
            <Button type="submit" variant="primary" className="ml-auto">
              <Printer aria-hidden="true" />
              Print
            </Button>
          </div>
        </form>
      </Card>

      <Card className="mt-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line pb-2">
          <Eye aria-hidden="true" className="size-4 text-ink-muted" />
          <h2 className="text-sm font-semibold text-ink">Print Preview (A4, Page {pages.length ? shownPage + 1 : 0})</h2>
          {pages.length > 1 && (
            <span className="flex items-center gap-1">
              {pages.map((_, index) => (
                <Button
                  key={index}
                  size="sm"
                  variant={index === shownPage ? "secondary" : "ghost"}
                  aria-label={`Preview page ${index + 1}`}
                  aria-current={index === shownPage ? "page" : undefined}
                  onClick={() => setPage(index)}
                >
                  {index + 1}
                </Button>
              ))}
            </span>
          )}
          <span className="ml-auto text-xs text-ink-muted">
            {prints} label{prints === 1 ? "" : "s"}, {pages.length} A4 page{pages.length === 1 ? "" : "s"}, {PER_PAGE} labels per page
          </span>
        </div>
        <div className="mt-3 overflow-x-auto rounded border border-line bg-canvas p-4">
          {pages.length === 0 ? (
            <p className="py-10 text-center text-sm text-ink-muted">Enter the number of prints to see the labels.</p>
          ) : (
            <div className="mx-auto w-fit shadow-xs">
              <StickerSheet sticker={sticker} count={pages[shownPage]} />
            </div>
          )}
        </div>
      </Card>

      {/* What the printer gets: every page, nothing else (see data-print-modal in globals.css). */}
      <div data-print-modal className="hidden print:block">
        {pages.map((count, index) => (
          <StickerSheet key={index} sticker={sticker} count={count} />
        ))}
      </div>
    </PageContainer>
  );
}

/** One A4 page of labels. Always black on white so dark mode never prints light text. */
function StickerSheet({ sticker, count }: { sticker: Sticker; count: number }) {
  return (
    // Screen: a full A4 page. Print: the page width (no fixed 210mm, which made Chrome shrink-to-fit).
    <div
      data-theme="light"
      className="grid min-h-[297mm] w-[210mm] break-after-page grid-cols-2 content-start gap-x-[4mm] gap-y-[4mm] bg-white px-[13mm] py-[12mm] text-black last:break-after-auto print:min-h-0 print:w-full"
    >
      {Array.from({ length: count }, (_, index) => (
        <StickerLabel key={index} sticker={sticker} />
      ))}
    </div>
  );
}

function StickerLabel({ sticker }: { sticker: Sticker }) {
  const line = (label: string, value: string) => (
    <p className="truncate">
      <span className="font-bold">{label}:</span> {value}
    </p>
  );
  return (
    // Managerium layout: ~90 x 45 mm, address block / ITEM / ITEM CODE | QTY / references.
    <div className="flex h-[45mm] flex-col overflow-hidden border border-black text-[5.5pt] leading-[1.25] break-inside-avoid">
      <div className="grid h-[20mm] shrink-0 grid-cols-[1.05fr_1fr] border-b border-black">
        <div className="min-w-0 overflow-hidden border-r border-black px-[2mm] py-[1.5mm]">
          <p className="flex items-end gap-[1.5mm] text-[5pt] font-bold">
            {/* eslint-disable-next-line @next/next/no-img-element -- printed asset, no optimisation wanted */}
            {sticker.withLogo && <img src="/company-logo.png" alt="" className="h-[4.5mm] w-auto shrink-0 object-contain" />}
            FROM,
          </p>
          <p className="mt-[0.8mm] truncate text-[7.5pt] font-bold tracking-wide uppercase">{sticker.fromName}</p>
          <p className="line-clamp-3 font-semibold uppercase">{sticker.fromAddress}</p>
        </div>
        <div className="min-w-0 overflow-hidden px-[2mm] py-[1.5mm]">
          <p className="text-[5pt] font-bold">TO,</p>
          <p className="mt-[0.8mm] line-clamp-2 text-[7.5pt] font-bold tracking-wide uppercase">{sticker.toName}</p>
          {sticker.toAddress && <p className="line-clamp-3 font-semibold uppercase">SHIP TO: [ {sticker.toAddress} ]</p>}
        </div>
      </div>
      <p className="flex h-[7mm] shrink-0 items-center justify-center border-b border-black px-[2mm] text-center text-[10pt] font-bold uppercase">
        <span className="truncate">ITEM: {sticker.itemName}</span>
      </p>
      <p className="flex h-[6mm] shrink-0 items-center justify-center border-b border-black px-[2mm] text-center text-[8pt] font-bold uppercase">
        <span className="truncate">
          ITEM CODE: {sticker.itemCode}
          {sticker.quantity && ` | QTY: ${sticker.quantity}`}
        </span>
      </p>
      <div className="grid min-h-0 flex-1 grid-cols-2 font-semibold">
        <div className="min-w-0 border-r border-black px-[2mm] py-[1.5mm]">
          {line("PO NO", sticker.poNo)}
          {line("PO DATE", sticker.poDate)}
          {line("CHALLAN", sticker.challanNo)}
        </div>
        <div className="min-w-0 px-[2mm] py-[1.5mm]">
          {line("D.DATE", sticker.deliveryDate)}
          {line("Batch No", sticker.batchNo)}
          {line("Color", sticker.color || "N/A")}
        </div>
      </div>
    </div>
  );
}
