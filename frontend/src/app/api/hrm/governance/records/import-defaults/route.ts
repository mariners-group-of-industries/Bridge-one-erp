import { importBuiltInPolicies } from "@/features/hrm/governance/server/policy-records.service";
import { POLICY_TABS, type PolicyTab } from "@/features/hrm/governance/types";
import { badRequest } from "@/lib/api/errors";
import { apiHandler, ok } from "@/lib/api/handler";

/** Saves a tab's built-in rules (Leave, Late Punishment) as records; skips existing ones. */
export const POST = apiHandler("employees:read", async (request, _context, actor) => {
  const tab = new URL(request.url).searchParams.get("tab") ?? "";
  if (!POLICY_TABS.some((t) => t.id === tab)) throw badRequest("Unknown settings tab.");
  return ok(await importBuiltInPolicies(actor, tab as PolicyTab));
});
