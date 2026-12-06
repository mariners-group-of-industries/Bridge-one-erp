"use client";

import { ArrowLeft } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/cn";

/**
 * Back on every page: the previous page in this tab, or Home when the page was
 * opened directly (new tab, bookmark, link). Hidden on Home itself.
 */
export function BackButton({ className }: { className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  if (pathname === "/") return null;
  return (
    <button
      type="button"
      aria-label="Go back"
      title="Back (Alt+←)"
      onClick={() => (window.history.length > 1 ? router.back() : router.push("/"))}
      className={cn(
        "inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded border border-line bg-surface px-2 text-ink-muted transition-colors hover:bg-control hover:text-ink focus-visible:outline-2 sm:h-8 sm:min-w-8 sm:pr-2.5 print:hidden",
        className,
      )}
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      <span className="hidden text-xs font-medium sm:inline">Back</span>
    </button>
  );
}
