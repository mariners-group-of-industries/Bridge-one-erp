import { itemStockDetails, stockLedger } from "@/features/inventory/server/overview.service";
import { apiHandler, ok } from "@/lib/api/handler";
import { badRequest } from "@/lib/api/errors";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** GET ?from&to[&warehouseId][&warehouseIds=a,b][&officeIds=a,b][&category][&itemId][&mode=item-details]: stock ledger or item stock card. */
export const GET = apiHandler("purchase:read", async (request, _context, actor) => {
  const q = new URL(request.url).searchParams;
  const from = q.get("from") ?? "";
  const to = q.get("to") ?? "";
  if (!DATE.test(from) || !DATE.test(to) || from > to) throw badRequest("Choose a valid date range.");
  const warehouseIds = (q.get("warehouseIds") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const officeIds = (q.get("officeIds") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const itemId = q.get("itemId") || undefined;

  if (q.get("mode") === "item-details") {
    if (!itemId) throw badRequest("itemId is required for item details.");
    return ok(
      await itemStockDetails(actor, {
        from,
        to,
        itemId,
        warehouseId: q.get("warehouseId") || undefined,
        warehouseIds: warehouseIds.length ? warehouseIds : undefined,
        officeIds: officeIds.length ? officeIds : undefined,
      }),
    );
  }

  return ok(
    await stockLedger(actor, {
      from,
      to,
      warehouseId: q.get("warehouseId") || undefined,
      warehouseIds: warehouseIds.length ? warehouseIds : undefined,
      officeIds: officeIds.length ? officeIds : undefined,
      category: q.get("category") || undefined,
      itemId,
    }),
  );
});
