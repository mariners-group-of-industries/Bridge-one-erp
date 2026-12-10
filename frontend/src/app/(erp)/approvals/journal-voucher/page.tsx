import type { Metadata } from "next";
import { JournalVoucherApprovalView } from "@/features/approvals/components/JournalVoucherApprovalView";

// The desk shell renders pages only after the session loads on the client.
export const instant = false;

export const metadata: Metadata = { title: "Journal Voucher Approval" };

export default function JournalVoucherApprovalPage() {
  return <JournalVoucherApprovalView />;
}
