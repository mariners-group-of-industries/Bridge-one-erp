import type { Metadata } from "next";
import { WorkspaceAnalyticsView } from "@/features/hrm/workspace-analytics/WorkspaceAnalyticsView";

export const metadata: Metadata = {
  title: "Workspace Analytics | BridgeOne ERP",
  description: "HR intelligence dashboard: attendance, leave & movement, workforce, department, and payroll analytics.",
};

export default function WorkspaceAnalyticsPage() {
  return <WorkspaceAnalyticsView />;
}
