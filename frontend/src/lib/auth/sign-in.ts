import * as argon2 from "argon2";
import { db } from "@/lib/prisma/client";
import { accountBlock } from "@/lib/auth/actor";
import { signToken } from "@/lib/auth/jwt";
import { clientOf, recordAudit } from "@/lib/audit/record";

export interface SignedInUser {
  id: string;
  name: string;
  phone: string;
  role: string;
  initials: string;
}
export type SignInResult =
  | { ok: true; user: SignedInUser; token: string; expiresAt: Date }
  | { ok: false; status: number; error: string };

/**
 * Checks phone + password and opens a session (UserSession, revocable), as the web login
 * and the mobile app login share it. Audits success and failure under `path`. `hours`: how
 * long the session lasts (default: JWT_EXPIRY, as the web login; the mobile app asks for 12).
 */
export async function signIn(req: Request, phone: string, password: string, path: string, hours?: number): Promise<SignInResult> {
  const user = await db().user.findUnique({ where: { phone } });
  // Failed attempts are audited by account (never by the typed phone number).
  const audit = (actionType: "LOGIN" | "LOGIN_FAILED", status: number) =>
    recordAudit({ feature: "Authentication", actionType, userId: user?.id ?? null, userName: user?.name ?? "Unknown user", method: "POST", path, status, ...clientOf(req) });
  if (!user || !user.isActive) {
    await audit("LOGIN_FAILED", 401);
    return { ok: false, status: 401, error: "Invalid phone number or password." };
  }

  const valid = await argon2.verify(user.passwordHash, password);
  if (!valid) {
    await audit("LOGIN_FAILED", 401);
    return { ok: false, status: 401, error: "Invalid phone number or password." };
  }

  // Checked after the password, so it does not reveal which accounts exist. The master account is never locked out.
  const blocked = user.isMaster ? null : accountBlock(user);
  if (blocked) {
    await audit("LOGIN_FAILED", 403);
    return { ok: false, status: 403, error: `${blocked} Contact your administrator.` };
  }

  const { token, jti, expiresAt } = await signToken({
    sub: user.id,
    name: user.name,
    phone: user.phone,
    role: user.role,
    isMaster: user.isMaster,
  }, hours);

  // Persist session for revocation support
  await db().userSession.create({ data: { userId: user.id, jti, expiresAt } });

  // Update last login
  await db().user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await audit("LOGIN", 200);

  return {
    ok: true,
    token,
    expiresAt,
    user: {
      id: user.id,
      name: user.name,
      phone: user.phone,
      role: user.role,
      initials: user.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase(),
    },
  };
}
