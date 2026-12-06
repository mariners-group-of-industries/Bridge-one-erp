import type { Metadata, Viewport } from "next";
import OwnerApp from "./OwnerApp";

export const metadata: Metadata = {
  title: "Owner",
  manifest: "/owner.webmanifest",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Owner", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#2563eb" };

/**
 * Owner App: the day at a glance on the owner's phone — sales against yesterday and last
 * week, cash at each counter, the kitchen, best sellers and things to look at. Outside the
 * ERP desk shell so it fits a phone and can be added to the home screen.
 */
export default function OwnerPage() {
  return <OwnerApp />;
}
