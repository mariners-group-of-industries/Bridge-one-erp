import { apiHandler } from "@/lib/api/handler";
import type { Actor, Permission } from "@/lib/auth/actor";

type ConnectHandler = (request: Request, context: never, actor: Actor) => Promise<Response>;

/**
 * Wraps a Connect route handler: signed-in users only, and the page permission
 * comes from src/lib/permissions/api-rules.ts (Connect pages under /connect).
 * The signed-in actor is passed on for routes that read ERP data (business-unit
 * and Org Access scoping).
 */
export function connectRoute(permission: Permission, handler: ConnectHandler) {
  return apiHandler<{ params: Promise<Record<string, string>> }>(permission, (request, context, actor) =>
    handler(request, context as never, actor),
  );
}
