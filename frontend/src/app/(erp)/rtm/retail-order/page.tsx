import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingState } from "@/components/ui/section";
import { RetailOrderView } from "@/features/rtm/views/sales";
import { retailOrder } from "@/features/rtm/navigation";

export const instant = false;
export const metadata: Metadata = { title: retailOrder.label };

export default function RetailOrderPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <RetailOrderView />
    </Suspense>
  );
}
