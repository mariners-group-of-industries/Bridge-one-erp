import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { BackButton } from "./back-button";
import type { Breadcrumb } from "@/lib/navigation/types";

/** Page content width/padding shared by workspace, list and form views. */
export function PageContainer({ children, className, full }: { children: ReactNode; className?: string; full?: boolean }) {
  return <div className={cn("mx-auto w-full px-4 pb-10 sm:px-6", !full && "max-w-7xl", className)}>{children}</div>;
}

interface PageHeadProps {
  title: ReactNode;
  indicator?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  breadcrumbs?: readonly Breadcrumb[];
  className?: string;
}

/** Page title card (Purchase module style): breadcrumb, title and actions in a white card. */
export function PageHead({ title, indicator, subtitle, actions, breadcrumbs, className }: PageHeadProps) {
  return (
    // Opaque sticky strip under the top bar: the header card (and its save buttons) stays in view,
    // and page content scrolls out of sight below it instead of showing through around it.
    <div data-page-head className={cn("sticky top-14 z-20 -mx-4 mb-1 bg-canvas px-4 py-3 sm:-mx-6 sm:px-6", className)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded border border-line bg-surface p-3 shadow-xs">
        <BackButton />
        <div className="flex min-w-0 flex-1 flex-col">
          {breadcrumbs && breadcrumbs.length > 0 && <PageBreadcrumbs crumbs={breadcrumbs} />}
          <div className="flex min-w-0 items-center gap-2.5">
            <h1 className="truncate text-xl font-bold tracking-tight text-ink">{title}</h1>
            {indicator}
          </div>
          {subtitle && <p className="mt-0.5 truncate text-[13px] text-ink-muted">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

function PageBreadcrumbs({ crumbs }: { crumbs: readonly Breadcrumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-0.5">
      <ol className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink-faint">
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <li key={crumb.href} className="flex items-center gap-1.5">
              {index > 0 && <ChevronRight aria-hidden="true" className="size-3" />}
              {last ? (
                <span aria-current="page" className="font-medium text-ink-muted">
                  {crumb.label}
                </span>
              ) : (
                <Link href={crumb.href} className="rounded hover:text-ink-muted focus-visible:outline-2">
                  {crumb.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
