import type { Metadata } from "next";
import { EmployeeCashMemoFormView } from "@/features/rtm/views/sales-target";

export const instant = false;
export const metadata: Metadata = { title: "Employee Cash Memo" };

export default function NewEmployeeCashMemoPage() {
  return <EmployeeCashMemoFormView />;
}
