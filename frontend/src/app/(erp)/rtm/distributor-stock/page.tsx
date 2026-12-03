import type { Metadata } from "next";
import { DistributorStockView } from "@/features/rtm/views/distributor-stock";
import { distributorStock } from "@/features/rtm/navigation";

export const instant = false;
export const metadata: Metadata = { title: distributorStock.label };

export default function DistributorStockPage() {
  return <DistributorStockView />;
}
