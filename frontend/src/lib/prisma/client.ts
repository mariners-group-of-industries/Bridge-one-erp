import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Prisma } from "@/generated/prisma/client";
import { DEMO_MODE } from "@/lib/demo";
import { withDemoGuard } from "./demo-guard";

export type { Prisma } from "@/generated/prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  prismaVersion?: string;
  prismaClass?: typeof PrismaClient;
};

// The client lives on globalThis so dev hot reloads reuse one connection pool.
// After `prisma generate` the dev server reloads the generated module, giving a
// new PrismaClient class; a client built from the old class still validates
// against the old schema ("Unknown field …"), so drop it and build a fresh one.
// (Prisma.prismaVersion is the library version and does not change on generate.)
const CURRENT_VERSION = String(Prisma.prismaVersion);
if (globalForPrisma.prismaVersion !== CURRENT_VERSION || globalForPrisma.prismaClass !== PrismaClient) {
  void globalForPrisma.prisma?.$disconnect().catch(() => {});
  globalForPrisma.prisma = undefined;
  globalForPrisma.prismaVersion = CURRENT_VERSION;
  globalForPrisma.prismaClass = PrismaClient;
}

function createPrismaClient(): PrismaClient {
  // Pooled Neon connection string (host contains "-pooler") for app runtime.
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not configured. See .env.example.");
  }
  const client = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
    // Prisma's defaults (2s to start, 5s to run) are too tight for a remote
    // serverless database: a cold Neon compute plus TLS handshake can take
    // several seconds before the first statement runs.
    transactionOptions: { maxWait: 10_000, timeout: 20_000 },
  });
  // Customer demo site only: the shared demo logins can't be locked or deleted.
  return DEMO_MODE ? withDemoGuard(client) : client;
}

/**
 * Lazily-created Prisma client. Created on first use (not at import time) so
 * that builds and type generation do not require database credentials.
 */
export function db(): PrismaClient {
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = createPrismaClient();
  }
  return globalForPrisma.prisma;
}

/** Call during development to force a fresh client after schema changes. */
export function resetDb(): void {
  globalForPrisma.prisma = undefined;
}
