import { Presentation } from "lucide-react";
import { DEMO_MODE } from "@/lib/demo";

/** Thin notice above the navbar on the customer demo site only (NEXT_PUBLIC_DEMO_MODE=true). */
export function DemoBanner() {
  if (!DEMO_MODE) return null;
  return (
    <div
      role="note"
      className="flex min-h-8 items-center justify-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1 text-center text-xs font-medium text-amber-800 print:hidden dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
    >
      <Presentation className="size-3.5 shrink-0" aria-hidden="true" />
      <span>
        Demo site: all data is fictional and resets every night. Feel free to try anything.
      </span>
    </div>
  );
}
