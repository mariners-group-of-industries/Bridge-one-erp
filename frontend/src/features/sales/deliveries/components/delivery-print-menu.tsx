import { Printer } from "lucide-react";
import type { MenuItem } from "@/components/ui/dropdown-menu";
import { paths } from "../../paths";
import { challanPdfUrl, invoicePdfUrl, mushakPdfUrl } from "../services/delivery.api";

const open = (url: string) => () => window.open(url, "_blank", "noopener");

/** A delivery's print menu, in Managerium's order: PDFs open in a new tab, the rest are browser print pages. */
export function deliveryPrintMenu(id: string): MenuItem[] {
  return [
    { label: "Invoice (with header)", icon: <Printer />, onSelect: open(invoicePdfUrl(id)) },
    { label: "Invoice (without header)", icon: <Printer />, onSelect: open(invoicePdfUrl(id, false, true)) },
    { label: "Invoice Small Print/Pdf", icon: <Printer />, href: paths.printDelivery(id, "invoice-small") },
    { label: "Challan (with header)", icon: <Printer />, onSelect: open(challanPdfUrl(id)) },
    { label: "Challan (without header)", icon: <Printer />, onSelect: open(challanPdfUrl(id, false, true)) },
    { label: "Challan With Image", icon: <Printer />, href: paths.printDelivery(id, "challan-image") },
    { label: "Mushak 6.3", icon: <Printer />, onSelect: open(mushakPdfUrl(id)) },
    { label: "Sales Invoice Bangla Version", icon: <Printer />, href: paths.printDelivery(id, "invoice-bangla") },
    { label: "Pos Invoice", icon: <Printer />, href: paths.printDelivery(id, "pos") },
  ];
}
