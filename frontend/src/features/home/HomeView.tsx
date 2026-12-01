"use client";

import { UserRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { PageContainer, PageHead } from "@/components/layout/page";
import { buttonClasses } from "@/components/ui/button";
import { PageLoader } from "@/components/ui/spinner";
import { useSession } from "@/lib/auth/session";
import { essPaths } from "@/features/ess/navigation";
import { HomeDashboard } from "./HomeDashboard";

/**
 * Home: the business overview dashboard, for the master account only. Every
 * other login lands on My Dashboard (My Workspace); a login not yet linked to
 * an employee sees there how to get linked.
 */
export function HomeView() {
  const { user } = useSession();
  const router = useRouter();
  const toWorkspace = !user?.isMaster;

  useEffect(() => {
    if (toWorkspace) router.replace(essPaths.dashboard);
  }, [toWorkspace, router]);

  if (toWorkspace) return <PageLoader label="Opening your workspace…" />;

  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const firstName = user?.name?.split(/\s+/)[0];
  const today = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  return (
    <PageContainer full>
      <PageHead
        title={firstName ? `${greeting}, ${firstName}` : greeting}
        subtitle={`${today} · Business overview from your live data`}
        actions={
          user ? (
            <Link href={essPaths.dashboard} className={buttonClasses("secondary", "md")}>
              <UserRound aria-hidden="true" />
              My Workspace
            </Link>
          ) : undefined
        }
      />
      <HomeDashboard />
    </PageContainer>
  );
}
