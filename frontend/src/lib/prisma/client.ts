import { getDefaultAutoSelectFamilyAttemptTimeout, setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Prisma } from "@/generated/prisma/client";
import { DEMO_MODE } from "@/lib/demo";
import { withDemoGuard } from "./demo-guard";

export type { Prisma } from "@/generated/prisma/client";

// Node tries each of the database host's addresses (IPv6 first) for only 250 ms before
// moving on. From Bangladesh a connection to Neon (us-east-2) takes ~300 ms, so Node gave
// up on IPv6 and fell back to an IPv4 address that some networks block, and every query
// timed out (P1001 / ETIMEDOUT). Give each address a few seconds; a fast network is not
// slowed. Set when this module loads, so it also applies after a dev hot reload.
if (getDefaultAutoSelectFamilyAttemptTimeout() < 3_000) setDefaultAutoSelectFamilyAttemptTimeout(3_000);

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
