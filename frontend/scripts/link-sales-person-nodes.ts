/**
 * link-sales-person-nodes.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Sets each sales person's Sales Setup node (SalesPerson.territoryNodeId) from the
 * area in their name, as Managerium names them:
 *   "Bagerhat+Khulna-TSM Md. Foysal Hossain"  → Territory "Bagerhat+Khulna (Partial) Base"
 *   "TSM-Nilphamari-Md.Rafiqul Islam"         → Territory "Nilphamari+Panchagarh Base"
 *   "SR-Tangail-MD. MONIRUL ISLAM"            → Base Point "Tangail …"
 * TSM → Territory, SR → Base Point (else Territory), RSM / others → Division or Territory.
 * Only sales persons without a node and with exactly one best match are set.
 * DRY RUN unless --apply.
 *
 * USAGE (from frontend/):
 *   npx esbuild scripts/link-sales-person-nodes.ts --bundle --platform=node --format=cjs --packages=external \
 *     --define:import.meta.url=__u --banner:js="const __u = require('url').pathToFileURL(__filename).href;" \
 *     --outfile=node_modules/.cache/link-sales-person-nodes.cjs
 *   node --env-file=.env node_modules/.cache/link-sales-person-nodes.cjs [--apply]
 * ─────────────────────────────────────────────────────────────────────────────
 */
import "dotenv/config";
import { db } from "../src/lib/prisma/client";

const apply = process.argv.includes("--apply");
const ROLE = /\b(tsm|rsm|sr|asm|dsm|nsm|so)\b/i;
/** Words that are not places. */
const NOISE = new Set(["base", "partial", "teritorry", "territory", "sadar", "zone", "md", "mohammad", "the"]);
/** First letters of a place, so spellings like Narayangonj / Narayanganj meet. */
const key = (word: string) => word.toLowerCase().replace(/[^a-z]/g, "").slice(0, 5);
const places = (text: string) =>
  text
    .split(/[+&/,()\s-]+/)
    .map(key)
    .filter((w) => w.length >= 3 && !NOISE.has(w));

/** The area part of a name: "Bagerhat+Khulna-TSM X" → "Bagerhat+Khulna"; "SR-Tangail-X" → "Tangail". */
function areaOf(name: string): string | null {
  const parts = name.split("-").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  // "TSM-Area-Name" / "SR-Area-Name" / "RSM-Area-Name"
  if (/^(tsm|rsm|sr|asm|dsm|so)$/i.test(parts[0])) return parts[1];
  // "Area-TSM Name" / "Area-Name"
  return parts[0].replace(ROLE, "").trim() || null;
}

async function main() {
  const [persons, nodes] = await Promise.all([
    db().salesPerson.findMany({ where: { isActive: true }, select: { id: true, businessUnitId: true, code: true, name: true, designation: true, territoryNodeId: true }, orderBy: { name: "asc" } }),
    db().salesTerritoryNode.findMany({ where: { isActive: true }, select: { id: true, businessUnitId: true, name: true, layer: { select: { name: true, level: true } } } }),
  ]);
  const todo = persons.filter((p) => !p.territoryNodeId);
  const set: { id: string; code: string; name: string; node: string; layer: string }[] = [];
  const skipped: { code: string; name: string; why: string }[] = [];

  for (const p of todo) {
    const area = areaOf(p.name);
    if (!area) {
      skipped.push({ code: p.code, name: p.name, why: "no area in the name" });
      continue;
    }
    const want = places(area);
    if (!want.length) {
      skipped.push({ code: p.code, name: p.name, why: `area "${area}" has no place` });
      continue;
    }
    const role = `${p.designation ?? ""} ${p.name}`.toLowerCase();
    const isSr = /\bsr\b|sales representative/.test(role) && !/\btsm\b|\brsm\b/.test(role);
    const isTsm = /\btsm\b/.test(role);
    // Preferred layers, best first.
    const layers = isTsm ? ["Territory"] : isSr ? ["Base Point", "Territory"] : ["Territory", "Division"];
    let picked: (typeof nodes)[number] | undefined;
    let why = "";
    for (const layer of layers) {
      const candidates = nodes.filter((n) => n.businessUnitId === p.businessUnitId && n.layer.name === layer);
      // Every place of the name is in the node's name; the fewest extra places wins.
      const scored = candidates
        .map((n) => ({ n, have: places(n.name) }))
        .filter((c) => want.every((w) => c.have.includes(w)))
        .map((c) => ({ n: c.n, extra: c.have.length - want.length }))
        .sort((a, b) => a.extra - b.extra);
      if (!scored.length) continue;
      if (scored.length > 1 && scored[0].extra === scored[1].extra) {
        why = `several ${layer}s: ${scored.filter((s) => s.extra === scored[0].extra).map((s) => s.n.name).join(" | ")}`;
        break;
      }
      picked = scored[0].n;
      break;
    }
    if (picked) set.push({ id: p.id, code: p.code, name: p.name, node: picked.name, layer: picked.layer.name });
    else skipped.push({ code: p.code, name: p.name, why: why || `no ${layers.join(" / ")} named "${area}"` });
  }

  console.log(`${persons.length} sales persons, ${todo.length} without a Sales Setup node.\n`);
  console.log(`MATCHED ${set.length}:`);
  for (const s of set) console.log(`  ${s.code}  ${s.name}  →  ${s.layer}: ${s.node}`);
  console.log(`\nNOT MATCHED ${skipped.length}:`);
  for (const s of skipped) console.log(`  ${s.code}  ${s.name}  (${s.why})`);
  if (!apply) return console.log("\nDRY RUN — nothing written. Run again with --apply.");
  for (const s of set) await db().salesPerson.update({ where: { id: s.id }, data: { territoryNodeId: (await db().salesTerritoryNode.findFirstOrThrow({ where: { name: s.node, layer: { name: s.layer }, businessUnitId: persons.find((p) => p.id === s.id)!.businessUnitId }, select: { id: true } })).id } });
  console.log(`\nSet the Sales Setup node of ${set.length} sales persons.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(), 100));
