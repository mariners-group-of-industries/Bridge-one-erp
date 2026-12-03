import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/api/handler";
import { featureAliases } from "@/lib/approval/engine";
import { db } from "@/lib/prisma/client";

/**
 * Returns every approval feature (plus canonical aliases) that currently has an
 * active multilayer approval pipeline configured with at least one stage.
 * Module pages use this to hide inline Approve/Reject buttons and direct users
 * to the Multilayer Approval inbox (/approvals).
 */
export const GET = apiHandler("configuration:read", async () => {
  const pipelines = await db().approvalPipeline.findMany({
    where: { stages: { some: {} } },
    select: { feature: true },
  });
  const set = new Set<string>();
  for (const p of pipelines) {
    for (const alias of featureAliases(p.feature)) {
      set.add(alias);
    }
  }
  return NextResponse.json({ success: true, features: [...set] });
});
