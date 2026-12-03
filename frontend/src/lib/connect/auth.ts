import { getAuthCookie } from "@/lib/auth/cookies";
import { verifyToken } from "@/lib/auth/jwt";

export interface ConnectAuthUser {
  id: string;
  name: string;
  role: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a well-formed UUID. Invalid ids are rejected — never mapped to another account. */
export function isValidUuid(id?: string | null): id is string {
  return typeof id === "string" && UUID_REGEX.test(id);
}

/** Session subject as a Connect user, or null when the token subject is not a user id. */
function toConnectUser(payload: { sub?: string; name?: string; role?: string }): ConnectAuthUser | null {
  if (!isValidUuid(payload.sub)) return null;
  return { id: payload.sub, name: payload.name || "User", role: payload.role || "member" };
}

const DEV_FALLBACK_USER: ConnectAuthUser = {
  id: "00000000-0000-0000-0000-000000000001",
  name: "System Admin",
  role: "admin",
};

/**
 * Resolves the authenticated user for BRG Connect API routes.
 * Extracts user identity securely from verified JWT cookie / Bearer token.
 */
export async function getConnectAuthUser(req?: Request): Promise<ConnectAuthUser | null> {
  try {
    // 1. Check Bearer Authorization header if present
    if (req) {
      const authHeader = req.headers.get("authorization");
      if (authHeader && authHeader.startsWith("Bearer ")) {
        const token = authHeader.slice(7).trim();
        const payload = await verifyToken(token);
        if (payload?.sub) return toConnectUser(payload);
      }
    }

    // 2. Check HTTP-only cookie
    const cookieToken = await getAuthCookie();
    if (cookieToken) {
      const payload = await verifyToken(cookieToken);
      if (payload?.sub) return toConnectUser(payload);
    }

    // 3. Dev bypass fallback only when explicitly enabled via env var
    if (process.env.ERP_DEV_AUTH_BYPASS === "true") {
      return DEV_FALLBACK_USER;
    }

    return null;
  } catch {
    if (process.env.ERP_DEV_AUTH_BYPASS === "true") {
      return DEV_FALLBACK_USER;
    }
    return null;
  }
}
