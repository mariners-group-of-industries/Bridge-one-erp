import { z } from "zod";

/** A tax rate, 0–100 with up to 2 decimals ("" = 0). */
export const taxPercent = (label: string) =>
  z
    .string()
    .trim()
    .refine((value) => value === "" || (/^\d{1,3}(\.\d{1,2})?$/.test(value) && Number(value) <= 100), {
      message: `${label} %: enter 0 to 100 (up to 2 decimals).`,
    })
    .optional()
    .default("");

/** A Sales Tax Setup choice of the Item Profile. */
export interface TaxSetupOption {
  businessUnitId: string;
  vatPercent: string;
  sdPercent: string;
  aitPercent: string;
}

/** "VAT-[15%] SD-[0%] AIT-[0%]", as Managerium shows a tax setup. */
export const taxSetupLabel = (tax: { vatPercent: string; sdPercent: string; aitPercent: string }) =>
  `VAT-[${Number(tax.vatPercent || 0)}%] SD-[${Number(tax.sdPercent || 0)}%] AIT-[${Number(tax.aitPercent || 0)}%]`;

/** Tax Setup dialog: VAT is required, SD and AIT default to 0. */
export const createTaxSetupSchema = z.object({
  businessUnitId: z.guid("Select a business unit."),
  vatPercent: taxPercent("VAT").refine((value) => value !== "", { message: "VAT % is required." }),
  sdPercent: taxPercent("SD"),
  aitPercent: taxPercent("AIT"),
});
export type CreateTaxSetupInput = z.input<typeof createTaxSetupSchema>;
