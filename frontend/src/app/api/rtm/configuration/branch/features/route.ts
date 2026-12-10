import { saveBranchFeatures } from "@/features/rtm/server/branch-config.service";
import { write } from "@/features/rtm/server/routes";

/** Branch Config › Branch Features: saves the switches. */
export const PUT = write((actor, body) => saveBranchFeatures(actor, body));
