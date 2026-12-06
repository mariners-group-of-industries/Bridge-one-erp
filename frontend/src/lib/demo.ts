/**
 * Customer demo site ("BridgeOne Demo", docs/demo-site.md).
 *
 * NEXT_PUBLIC_DEMO_MODE=true is set only on the demo deployment. It shows the
 * demo banner and login hint, and stops visitors from locking each other out:
 * the shared demo logins cannot have their phone, password, access or status
 * changed, and cannot be deleted. Everything else stays editable; the database
 * is rebuilt every night.
 */

export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

/** The shared logins handed to prospects (seeded by prisma/demo/bridgeone/master.ts). */
export const DEMO_LOGINS = [
  { phone: "01700000001", password: "Demo@1234", name: "Demo Administrator", access: "Full access (administrator)" },
] as const;

export const DEMO_PROTECTED_PHONES: ReadonlySet<string> = new Set(DEMO_LOGINS.map((l) => l.phone));

/** User fields a demo visitor may not change on a shared demo login. */
export const DEMO_LOCKED_USER_FIELDS = ["phone", "passwordHash", "isActive", "erpAccess", "status", "isMaster", "role", "roleId"] as const;

export const DEMO_LOCKED_MESSAGE = "This is a shared demo login: its phone, password, access and status can't be changed here. Everything else is editable, and the demo resets every night.";
