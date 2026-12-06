import type { Metadata } from "next";
import CustomerDisplay from "./CustomerDisplay";

export const metadata: Metadata = {
  title: "Order status",
  robots: { index: false, follow: false },
};

// The token comes from the URL and the board is polled in the browser; nothing to prerender.
export const instant = false;

/** Customer display for a counter: opened on a TV or second monitor with a signed link (no login). */
export default async function DisplayPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <CustomerDisplay token={token} />;
}
