import type { Metadata } from "next";
import PayrollReportView from "./PageView";

export const metadata: Metadata = { title: "Payroll Report" };

// Client page that runs after the session loads; the server never renders this segment.
export const instant = false;

export default function PayrollReportPage() {
  return <PayrollReportView />;
}
