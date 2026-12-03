"use client";

import Link from "next/link";
import { ShieldCheck } from "lucide-react";

/**
 * Replaces inline Approve / Reject buttons in module screens whenever a
 * Multilayer Approval pipeline is configured for that feature, routing
 * decisions exclusively through the Multilayer Approval inbox (/approvals).
 */
export function MultilayerApprovalLink({
  label = "Approvals",
  title = "Configured in Multilayer Approval — open Approval Inbox to review",
}: {
  label?: string;
  title?: string;
}) {
  return (
    <Link
      href="/approvals"
      title={title}
      className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 transition-colors hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/25 whitespace-nowrap"
    >
      <ShieldCheck className="size-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </Link>
  );
}
