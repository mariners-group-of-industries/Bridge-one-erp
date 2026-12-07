import { saveLayerRoles } from "@/features/rtm/server/branch-config.service";
import { write } from "@/features/rtm/server/routes";

/** Branch Config › Territory Config: saves the layer roles (only while no territory exists). */
export const PUT = write((actor, body) => saveLayerRoles(actor, body));
