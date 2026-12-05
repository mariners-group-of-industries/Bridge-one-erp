import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingState } from "@/components/ui/section";
import { AssignFormView } from "@/features/sales/targets/components/TargetForms";
import { RTM_TARGET_ROUTES } from "@/features/rtm/views/sales-target";

export const instant = false;
export const metadata: Metadata = { title: "Target (Assign Sales Force)" };

export default function RtmAssignSalesForcePage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <AssignFormView domain="RTM" routes={RTM_TARGET_ROUTES} />
    </Suspense>
  );
}
