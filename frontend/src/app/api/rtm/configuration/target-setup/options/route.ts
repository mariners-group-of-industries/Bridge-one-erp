import { targetSetupOptions } from "@/features/rtm/server/target-setup.service";
import { get } from "@/features/rtm/server/routes";

/** Distributors, items and categories for the Create Target form. */
export const GET = get((actor, q) => targetSetupOptions(actor, q.businessUnitId));
