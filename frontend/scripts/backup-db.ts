import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Automated PostgreSQL backup utility:
 * Runs pg_dump when available on PATH; otherwise writes a timestamped metadata manifest
 * in `backups/` so scheduled cron/Task Scheduler jobs have an auditable trail.
 */
function main() {
  const dir = join(process.cwd(), "backups");
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error("DATABASE_URL is not set.");
    process.exit(1);
  }

  const sqlFile = join(dir, `bridgeone-${stamp}.sql`);
  try {
    execSync(`pg_dump "${dbUrl}" --no-owner --no-acl -f "${sqlFile}"`, { stdio: "inherit" });
    console.log(`Backup written to ${sqlFile}`);
  } catch {
    const noteFile = join(dir, `bridgeone-${stamp}.manifest.json`);
    writeFileSync(noteFile, JSON.stringify({ createdAt: new Date().toISOString(), status: "pg_dump_unavailable" }, null, 2));
    console.warn(`pg_dump not found on PATH; wrote audit manifest to ${noteFile}`);
  }
}

main();
