"use client";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/ui/section";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api/client";
import { formatAmount } from "../../dashboard/lib/format";
import type { ItemDetails } from "../schemas/report.schema";
import { fetchReportItemDetails } from "../services/report.api";

type Pair = [label: string, value: string];

const text = (value: string | null | undefined) => (value && value.trim() ? value : "N/A");
const price = (value: number | null) => (value === null ? "N/A" : formatAmount(value));
const percent = (value: number) => (value ? `${value}%` : "N/A");
const yes = (value: boolean) => (value ? "True" : "False");

function dateTime(iso: string) {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" })}`;
}

/** Three columns of "label : value", as Managerium's Item Details. */
function columnsOf(item: ItemDetails): Pair[][] {
  return [
    [
      ["Item Code", item.code],
      ["Item Name", item.name],
      ["UOM", item.uom],
      ["Alternative UOM", text(item.altUom)],
      ["Conversion Unit", item.altUomFactor === null ? "N/A" : String(item.altUomFactor)],
      ["Type", text(item.itemType)],
      ["Tracking", item.tracking === "BATCH" ? "Batch" : "None"],
      ["Restricted Age", text(item.restrictedAge)],
      ["Net Weight", item.netWeight === null ? "N/A" : `${item.netWeight} ${item.netWeightUnit ?? ""}`.trim()],
      ["Business Unit", item.businessUnit],
      ["Last Action Time", dateTime(item.updatedAt)],
    ],
    [
      ["Category", text(item.category)],
      ["Sub Category", text(item.subCategory)],
      ["Brand", text(item.brand)],
      ["Division", text(item.division)],
      ["Selling Price", price(item.sellingPrice)],
      ["Retail Price", price(item.retailPrice)],
      ["Dealer Price", price(item.dealerPrice)],
      ["Trading Price", price(item.tradingPrice)],
      ["Purchase Price", price(item.purchasePrice)],
      ["VAT", percent(item.vatPercent)],
      ["SD", percent(item.sdPercent)],
      ["AIT", percent(item.aitPercent)],
    ],
    [
      ["Barcode", text(item.barcode)],
      ["Printed/Customer Item Code", text(item.printedCode)],
      ["Printed/Customer Item Name", text(item.printedName)],
      ["Saleable", yes(item.saleable)],
      ["Producible", yes(item.producible)],
      ["Purchased", yes(item.purchased)],
      ["Rent", yes(item.rent)],
      ["Is Allow EBT", item.allowEbt ? "Yes" : "No"],
      ["Is Default Item", item.isDefault ? "Yes" : "No"],
      ["Status", item.isActive ? "Active" : "Inactive"],
    ],
  ];
}

/** Item Details: opened from an Item Name in a Sales Analytics report. */
export function ItemDetailsDialog({ itemId, onClose }: { itemId: string; onClose: () => void }) {
  const item = useResource(`report-item:${itemId}`, () => fetchReportItemDetails(itemId));
  return (
    <Dialog
      open
      title="Item Details"
      size="2xl"
      className="max-w-6xl"
      onClose={onClose}
      footer={
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      {item.error ? (
        <ErrorState message={errorMessage(item.error)} onRetry={item.reload} />
      ) : !item.data ? (
        <LoadingState />
      ) : (
        <div className="grid gap-x-10 gap-y-1 text-sm md:grid-cols-3">
          {columnsOf(item.data).map((pairs, index) => (
            <dl key={index} className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)] content-start gap-x-2 gap-y-1.5">
              {pairs.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-ink-muted">{label}</dt>
                  <dd className="break-words text-ink">
                    <span aria-hidden="true" className="mr-1.5 text-ink-faint">
                      :
                    </span>
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          ))}
        </div>
      )}
    </Dialog>
  );
}
