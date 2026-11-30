import type { Metadata } from "next";
import { OrderApprovalView } from "@/features/sales/orders/components/OrderApprovalView";

// The desk shell renders pages only after the session loads on the client.
export const instant = false;

export const metadata: Metadata = { title: "Sales Order Approval" };

export default function SalesOrderApprovalPage() {
  return <OrderApprovalView />;
}
