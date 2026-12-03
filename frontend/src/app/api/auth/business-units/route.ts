import { NextResponse } from "next/server";
import { resolveActor } from "@/lib/auth/actor";
import { switchableBusinessUnits } from "@/lib/auth/business-unit-scope";

/**
 * Business units the signed-in user may switch to in the top bar, and the one
 * in force for this request (null = all of them).
 */
export async function GET(request: Request) {
  const actor = await resolveActor(request);
  if (!actor || actor.via !== "session") return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Authentication required." } }, { status: 401 });
  const units = await switchableBusinessUnits(actor);
  return NextResponse.json({ data: { units, selected: actor.businessUnitScope ?? null } });
}
