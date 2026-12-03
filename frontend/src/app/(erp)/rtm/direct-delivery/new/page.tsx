import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingState } from "@/components/ui/section";
import { CreateRetailOrderView } from "@/features/rtm/views/create-retail-order";

export const instant = false;
export const metadata: Metadata = { title: "Create Direct Delivery" };

export default function CreateDirectDeliveryPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <CreateRetailOrderView mode="direct" />
    </Suspense>
  );
}
