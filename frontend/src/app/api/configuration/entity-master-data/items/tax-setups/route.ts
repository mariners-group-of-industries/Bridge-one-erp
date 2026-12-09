import { createTaxSetupSchema } from "@/features/configuration/entity-master-data/item/schemas/tax-setup.schema";
import { createTaxSetup } from "@/features/configuration/entity-master-data/item/server/item.service";
import { apiHandler, ok, parseJson } from "@/lib/api/handler";

/** Item Profile › Sales Tax Setup "+": adds a VAT / SD / AIT setup. */
export const POST = apiHandler("configuration:write", async (request, _context, actor) => {
  const input = await parseJson(request, createTaxSetupSchema);
  return ok(await createTaxSetup(actor, input), 201);
});
