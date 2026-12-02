"use client";

import { useState } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { Tabs } from "@/components/ui/tabs";
import { hrmPaths } from "../paths";
import { AnalyticsFilterBar, useAnalyticsFilters } from "./components/AnalyticsFilterBar";
import { OverviewTab } from "./components/OverviewTab";
import { AttendanceAnalyticsTab } from "./components/AttendanceAnalyticsTab";
import { LeaveMovementTab } from "./components/LeaveMovementTab";
import { WorkforceTab } from "./components/WorkforceTab";
import { DepartmentAnalyticsTab } from "./components/DepartmentAnalyticsTab";
import { PayrollInsightsTab } from "./components/PayrollInsightsTab";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "attendance", label: "Attendance Analytics" },
  { id: "leave", label: "Leave & Movement" },
  { id: "workforce", label: "Workforce Analytics" },
  { id: "departments", label: "Department Analytics" },
  { id: "payroll", label: "Payroll Insights" },
] as const;

type AnalyticsTab = (typeof TABS)[number]["id"];

const BREADCRUMBS = [{ label: "HRM", href: hrmPaths.root }, { label: "Workspace Analytics", href: hrmPaths.workspaceAnalytics }];

export function WorkspaceAnalyticsView() {
  const [tab, setTab] = useState<AnalyticsTab>("overview");
  const filters = useAnalyticsFilters();

  return (
    <PageContainer full>
      <PageHead
        title="Workspace Analytics"
        subtitle="HR intelligence dashboard — attendance, leave, workforce, department, and payroll insights."
        breadcrumbs={BREADCRUMBS}
      />
      <div className="flex flex-col gap-4">
        <AnalyticsFilterBar filters={filters} />
        <section className="rounded border border-line bg-surface shadow-xs">
          <Tabs tabs={TABS} value={tab} onChange={(v) => setTab(v as AnalyticsTab)} label="Analytics sections">
            {tab === "overview" && <OverviewTab filters={filters.applied} />}
            {tab === "attendance" && <AttendanceAnalyticsTab filters={filters.applied} />}
            {tab === "leave" && <LeaveMovementTab filters={filters.applied} />}
            {tab === "workforce" && <WorkforceTab filters={filters.applied} />}
            {tab === "departments" && <DepartmentAnalyticsTab key={filters.applied.refreshToken} filters={filters.applied} />}
            {tab === "payroll" && <PayrollInsightsTab filters={filters.applied} />}
          </Tabs>
        </section>
      </div>
    </PageContainer>
  );
}
