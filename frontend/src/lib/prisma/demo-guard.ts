/**
 * Demo site only (NEXT_PUBLIC_DEMO_MODE=true): stops visitors from changing the
 * phone, password, access or status of the shared demo logins, or deleting
 * them, so one prospect can't lock the others out. Applied to the Prisma client
 * itself, so every path (profile, employee account settings, access control,
 * employee delete) is covered. Off on the live ERP.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { AppError } from "@/lib/api/errors";
import { DEMO_LOCKED_MESSAGE, DEMO_LOCKED_USER_FIELDS, DEMO_PROTECTED_PHONES } from "@/lib/demo";

type Where = Record<string, unknown> | undefined;
type Data = Record<string, unknown> | undefined;

const valueOf = (v: unknown) => (v && typeof v === "object" && "set" in (v as object) ? (v as { set: unknown }).set : v);

async function protectedUsers(base: PrismaClient, where: Where) {
  const rows = await base.user.findMany({ where: (where ?? {}) as never, select: { id: true, phone: true, passwordHash: true, isActive: true, erpAccess: true, status: true, isMaster: true, role: true, roleId: true } });
  return rows.filter((r) => DEMO_PROTECTED_PHONES.has(r.phone));
}

/** Throws when `data` would change a locked field on a shared demo login matched by `where`. */
export async function assertDemoUserUpdate(base: PrismaClient, where: Where, data: Data): Promise<void> {
  if (!data) return;
  const touched = DEMO_LOCKED_USER_FIELDS.filter((f) => f in data && valueOf(data[f]) !== undefined);
  if (touched.length === 0) return;
  for (const user of await protectedUsers(base, where)) {
    const current = user as Record<string, unknown>;
    if (touched.some((f) => valueOf(data[f]) !== current[f])) throw new AppError(403, "FORBIDDEN", DEMO_LOCKED_MESSAGE);
  }
}

export async function assertDemoUserDelete(base: PrismaClient, where: Where): Promise<void> {
  if ((await protectedUsers(base, where)).length > 0) throw new AppError(403, "FORBIDDEN", DEMO_LOCKED_MESSAGE);
}

/** The client with the demo guard on `user` writes. */
export function withDemoGuard(base: PrismaClient): PrismaClient {
  return base.$extends({
    query: {
      user: {
        async update({ args, query }) {
          await assertDemoUserUpdate(base, args.where as Where, args.data as Data);
          return query(args);
        },
        async updateMany({ args, query }) {
          await assertDemoUserUpdate(base, args.where as Where, args.data as Data);
          return query(args);
        },
        async upsert({ args, query }) {
          await assertDemoUserUpdate(base, args.where as Where, args.update as Data);
          return query(args);
        },
        async delete({ args, query }) {
          await assertDemoUserDelete(base, args.where as Where);
          return query(args);
        },
        async deleteMany({ args, query }) {
          await assertDemoUserDelete(base, args.where as Where);
          return query(args);
        },
      },
    },
  }) as unknown as PrismaClient;
}
