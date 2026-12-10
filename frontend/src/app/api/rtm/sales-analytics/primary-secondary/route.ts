import { primarySecondaryReport } from "@/features/rtm/server/primary-secondary.service";
import { get } from "@/features/rtm/server/routes";

/** Primary Vs Secondary Report (?officeId&from&to&aboveId&basePointId&routeId&marketId): per distributor, Sales (primary) next to RTM (secondary). */
export const GET = get((actor, q) => primarySecondaryReport(actor, q));
