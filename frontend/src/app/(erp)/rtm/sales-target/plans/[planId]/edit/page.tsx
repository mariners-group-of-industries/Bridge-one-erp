import { Suspense } from "react";
import { LoadingState } from "@/components/ui/section";
import { PlanFormView } from "@/features/sales/targets/components/TargetForms";
import { RTM_TARGET_ROUTES } from "@/features/rtm/views/sales-target";

export const instant = false;

async function View({ params }: { params: Promise<{ planId: string }> }) {
  return <PlanFormView id={(await params).planId} domain="RTM" routes={RTM_TARGET_ROUTES} />;
}

export default function EditRtmSalesTargetPage({ params }: { params: Promise<{ planId: string }> }) {
  return (
    <Suspense fallback={<LoadingState />}>
      <View params={params} />
    </Suspense>
  );
}
