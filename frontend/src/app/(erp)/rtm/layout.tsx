import type { ReactNode } from "react";
import { RtmOfficeBoundary } from "@/features/rtm/components/office-filter";

/** Every RTM page reloads when the Office filter (in its header) changes. */
export default function RtmLayout({ children }: { children: ReactNode }) {
  return <RtmOfficeBoundary>{children}</RtmOfficeBoundary>;
}
