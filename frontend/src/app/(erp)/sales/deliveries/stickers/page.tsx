import type { Metadata } from "next";
import { StickerPrintView } from "@/features/sales/deliveries/components/StickerPrintView";

// The desk shell renders pages only after the session loads on the client, so the
// server never renders this segment and instant-navigation validation cannot run.
export const instant = false;

export const metadata: Metadata = { title: "Sticker Print" };

/** /sales/deliveries/stickers: carton / bag labels, 10 per A4 page. */
export default function StickerPrintPage() {
  return <StickerPrintView />;
}
