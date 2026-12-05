import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingState } from "@/components/ui/section";
import { RtmSalesTargetView } from "@/features/rtm/views/sales-target";
import { salesTarget } from "@/features/rtm/navigation";

export const instant = false;
export const metadata: Metadata = { title: salesTarget.label };

export default function SalesTargetPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <RtmSalesTargetView />
    </Suspense>
  );
}
