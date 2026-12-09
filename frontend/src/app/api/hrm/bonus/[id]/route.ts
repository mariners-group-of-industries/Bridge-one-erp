import { deleteBonus, getBonusLines } from "@/features/hrm/compensation/server/compensation.service";
import { apiHandler, noContent, ok, parseId } from "@/lib/api/handler";

type Context = { params: Promise<{ id: string }> };

/** The bonus's employee lines (its advice). */
export const GET = apiHandler("employees:read", async (_request, context: Context, actor) => ok(await getBonusLines(actor, parseId((await context.params).id, "Bonus"))));

/** Any status; its employee lines go with it. */
export const DELETE = apiHandler("employees:read", async (_request, context: Context, actor) => {
  await deleteBonus(actor, parseId((await context.params).id, "Bonus"));
  return noContent();
});
