import { listSetupRecords, parseKind, type PosSetupKind } from "@/features/pos/server/pos-setup.service";
import { apiHandler, ok } from "@/lib/api/handler";

/**
 * Setup lists a till needs while selling: money notes for the cash keypad, modifier groups and
 * combo meals. Readable from the Terminal page (web till and desktop till), unlike the rest of
 * POS Setup (/api/pos/setup/*), which holds vouchers, OTPs and the terminal config.
 */
const TERMINAL_KINDS: readonly PosSetupKind[] = ["CURRENCY_NOTE", "MODIFIER_GROUP", "COMBO_MEAL"];

const isActive = (item: Record<string, unknown>) => {
  const status = typeof item.status === "string" ? item.status.trim() : "";
  return status === "" || status === "Active";
};

/** GET ?kind=COMBO_MEAL[&activeOnly=true][&businessUnitId]: one of the till's setup lists. */
export const GET = apiHandler("sales:read", async (request, _context, actor) => {
  const q = new URL(request.url).searchParams;
  const kind = parseKind(q.get("kind") ?? "", TERMINAL_KINDS);
  const items = await listSetupRecords(actor, kind, q.get("businessUnitId"));
  return ok(q.get("activeOnly") === "true" ? items.filter(isActive) : items);
});
