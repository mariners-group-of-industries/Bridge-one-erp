import type { Metadata, Viewport } from "next";
import WaiterApp from "./WaiterApp";

export const metadata: Metadata = {
  title: "Waiter",
  manifest: "/waiter.webmanifest",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Waiter", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#2563eb" };

/**
 * Waiter App: a phone screen for taking dine-in orders at the table. It lives outside the
 * ERP desk shell (no sidebar) so it fits a phone and can be added to the home screen.
 */
export default function WaiterPage() {
  return <WaiterApp />;
}
