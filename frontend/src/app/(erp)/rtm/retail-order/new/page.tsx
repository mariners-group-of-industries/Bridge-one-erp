import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingState } from "@/components/ui/section";
import { CreateRetailOrderView } from "@/features/rtm/views/create-retail-order";

export const instant = false;
export const metadata: Metadata = { title: "Create Retail Order" };

export default function CreateRetailOrderPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <CreateRetailOrderView />
    </Suspense>
  );
}
