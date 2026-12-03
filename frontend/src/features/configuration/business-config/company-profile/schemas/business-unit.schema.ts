import { z } from "zod";
import { requiredEmail, requiredPhone, requiredText } from "@/lib/validation/fields";
import { BUSINESS_UNIT_MODULE_IDS } from "@/lib/navigation/business-unit-modules";

export const DATE_FORMATS = [
  "DD_MM_YYYY_SLASH",
  "MM_DD_YYYY_SLASH",
  "YYYY_MM_DD_DASH",
  "DD_MM_YYYY_DASH",
] as const;

export type DateFormat = (typeof DATE_FORMATS)[number];

export const DATE_FORMAT_LABELS: Record<DateFormat, string> = {
  DD_MM_YYYY_SLASH: "DD/MM/YYYY",
  MM_DD_YYYY_SLASH: "MM/DD/YYYY",
  YYYY_MM_DD_DASH: "YYYY-MM-DD",
  DD_MM_YYYY_DASH: "DD-MM-YYYY",
};

export const businessUnitInputSchema = z.object({
  name: requiredText("Business unit name", 150),
  address: requiredText("Business unit address", 500),
  contactNumber: requiredPhone("Contact number"),
  email: requiredEmail("Business unit email"),
  dateFormat: z.enum(DATE_FORMATS, { error: "Select a date format." }),
  /** Modules this unit does not use (hidden while the unit is picked in the top bar). */
  disabledModules: z.array(z.enum(BUSINESS_UNIT_MODULE_IDS)).max(BUSINESS_UNIT_MODULE_IDS.length).default([]),
});

/** The form always holds the Modules list (the API defaults it to none switched off). */
export const businessUnitFormSchema = businessUnitInputSchema.extend({ disabledModules: z.array(z.enum(BUSINESS_UNIT_MODULE_IDS)) });

export type BusinessUnitInput = z.infer<typeof businessUnitInputSchema>;
/** What the service accepts: Modules may be left out (= every module in use). */
export type BusinessUnitSaveInput = z.input<typeof businessUnitInputSchema>;
