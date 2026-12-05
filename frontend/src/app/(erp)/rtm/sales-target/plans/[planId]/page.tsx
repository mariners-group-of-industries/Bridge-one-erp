import { Suspense } from "react";
import { LoadingState } from "@/components/ui/section";
import { PlanDetailView } from "@/features/sales/targets/components/TargetDetails";
import { RTM_TARGET_ROUTES } from "@/features/rtm/views/sales-target";

export const instant = false;

async function View({ params }: { params: Promise<{ planId: string }> }) {
  return <PlanDetailView id={(await params).planId} routes={RTM_TARGET_ROUTES} />;
}

export default function RtmSalesTargetDetailPage({ params }: { params: Promise<{ planId: string }> }) {
  return (
    <Suspense fallback={<LoadingState />}>
      <View params={params} />
    </Suspense>
  );
}
