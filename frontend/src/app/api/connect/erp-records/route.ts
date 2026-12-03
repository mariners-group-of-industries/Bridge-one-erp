import { NextResponse } from "next/server";
import type { Actor } from "@/lib/auth/actor";
import { listErpCards } from "@/lib/connect/erp-records";
import { connectRoute } from "@/lib/connect/route";

/**
 * ERP records a user can share into a chat: recent purchase orders and requisitions —
 * only from pages they may view, their business units and (under Org Access) their offices.
 */
async function handleGET(_req: Request, _context: never, actor: Actor) {
  try {
    return NextResponse.json({ success: true, records: await listErpCards(actor) });
  } catch (error) {
    console.error("Error fetching ERP records:", error);
    return NextResponse.json({ success: false, error: "Failed to fetch ERP records" }, { status: 500 });
  }
}

export const GET = connectRoute("employees:read", handleGET);
