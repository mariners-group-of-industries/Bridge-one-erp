import type { Metadata } from "next";
import { OpeningStockView } from "@/features/rtm/views/opening-stock";

export const instant = false;
export const metadata: Metadata = { title: "Opening Stock Bulk Upload" };

export default function OpeningStockPage() {
  return <OpeningStockView />;
}
