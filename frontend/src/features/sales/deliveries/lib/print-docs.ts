/*
 * The delivery documents the print page (/print/sales/deliveries/:id?doc=…) can show.
 * Kept out of the "use client" view so the server page can read the real values
 * (a client module's exports reach server components only as client references).
 */

/** Managerium's browser-printed documents (the other documents are server PDFs, see delivery-pdf.ts). */
export const BROWSER_DOCS = ["invoice-small", "challan-image", "invoice-bangla", "pos"] as const;
export type BrowserDoc = (typeof BROWSER_DOCS)[number];

export const PRINT_DOCS = ["challan", "challan-plain", "mushak", "invoice", ...BROWSER_DOCS] as const;
export type PrintDoc = (typeof PRINT_DOCS)[number];
