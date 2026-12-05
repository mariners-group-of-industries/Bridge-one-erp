import type { Metadata } from "next";
import { PlanFormView } from "@/features/sales/targets/components/TargetForms";
import { RTM_TARGET_ROUTES } from "@/features/rtm/views/sales-target";

export const instant = false;
export const metadata: Metadata = { title: "RTM Sales Target" };

export default function NewRtmSalesTargetPage() {
  return <PlanFormView domain="RTM" routes={RTM_TARGET_ROUTES} />;
}
