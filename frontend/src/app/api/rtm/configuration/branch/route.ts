import { branchConfig } from "@/features/rtm/server/branch-config.service";
import { get } from "@/features/rtm/server/routes";

/** Branch Config: the unit's layer roles and feature switches (?businessUnitId). */
export const GET = get((actor, q) => branchConfig(actor, q.businessUnitId));
