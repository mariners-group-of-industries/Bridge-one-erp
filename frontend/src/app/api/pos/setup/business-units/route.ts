import { listSetupBusinessUnits } from "@/features/pos/server/pos-setup.service";
import { apiHandler, ok } from "@/lib/api/handler";

/** GET: business units the user can set POS up for. */
export const GET = apiHandler("sales:read", async (_request, _context, actor) => ok(await listSetupBusinessUnits(actor)));
