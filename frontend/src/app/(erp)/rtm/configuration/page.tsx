import type { Metadata } from "next";
import { RtmConfigurationView, type ConfigurationSection } from "@/features/rtm/views/configuration";
import { configuration } from "@/features/rtm/navigation";

export const instant = false;
export const metadata: Metadata = { title: configuration.label };

/** ?section=order | stock-check | damage-rate | return-reason | target-setup | calendar-setup | attendance | item-serial | branch | settings opens that setup; anything else shows the tiles. */
const SECTIONS: readonly ConfigurationSection[] = ["order", "stock-check", "damage-rate", "return-reason", "target-setup", "calendar-setup", "attendance", "item-serial", "branch", "settings"];

export default async function RtmConfigurationPage({ searchParams }: { searchParams: Promise<{ section?: string }> }) {
  const { section } = await searchParams;
  const open = SECTIONS.find((s) => s === section);
  return <RtmConfigurationView section={open} />;
}
