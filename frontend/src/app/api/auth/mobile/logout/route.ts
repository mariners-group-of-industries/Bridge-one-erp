import { NextResponse } from "next/server";
import { db } from "@/lib/prisma/client";
import { verifyToken } from "@/lib/auth/jwt";
import { bearerSessionToken } from "@/lib/auth/actor";
import { clientOf, recordAudit } from "@/lib/audit/record";

/** Sign-out for the Bridge One mobile app: ends the session of the Bearer token. */
export async function POST(request: Request) {
  const token = bearerSessionToken(request.headers.get("authorization"));
  if (token) {
    try {
      const { jti, sub, name } = await verifyToken(token);
      await db().userSession.deleteMany({ where: { jti } });
      await recordAudit({ feature: "Authentication", actionType: "LOGOUT", userId: sub, userName: name, method: "POST", path: "/api/auth/mobile/logout", status: 200, ...clientOf(request) });
    } catch {
      // Token already invalid: nothing to end.
    }
  }
  return NextResponse.json({ ok: true });
}
