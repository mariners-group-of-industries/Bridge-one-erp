import type { Metadata, Viewport } from "next";
import GuestMenu from "./GuestMenu";

export const metadata: Metadata = {
  title: "Menu",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#2563eb",
};

// The token comes from the table's QR code and the menu loads in the browser; nothing to prerender.
export const instant = false;

/** QR menu for one table: guests browse and send orders from their phone (no login). */
export default async function MenuPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <GuestMenu token={token} />;
}
