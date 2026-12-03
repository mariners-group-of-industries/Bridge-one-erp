import { revokeActivationKey } from "@/features/pos/server/pos-devices.service";
import { apiHandler, noContent, parseId } from "@/lib/api/handler";

/** POST: stop a key from activating more PCs (PCs it already activated keep working). */
export const POST = apiHandler<{ params: Promise<{ id: string }> }>("sales:write", async (_request, { params }, actor) => {
  await revokeActivationKey(actor, parseId((await params).id, "Activation key"));
  return noContent();
});
