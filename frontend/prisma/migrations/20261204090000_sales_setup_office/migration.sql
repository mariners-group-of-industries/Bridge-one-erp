-- Sales Setup per office: each territory node belongs to an office of its business unit.
ALTER TABLE "sales_territory_nodes" ADD COLUMN "officeId" UUID;

CREATE INDEX "sales_territory_nodes_officeId_idx" ON "sales_territory_nodes"("officeId");

ALTER TABLE "sales_territory_nodes" ADD CONSTRAINT "sales_territory_nodes_officeId_fkey" FOREIGN KEY ("officeId") REFERENCES "offices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Everything set up so far was entered for the sales office (HO-Sales and Marketing);
-- a business unit without it gets its first office.
UPDATE "sales_territory_nodes" n
SET "officeId" = COALESCE(
  (SELECT o."id" FROM "offices" o WHERE o."businessUnitId" = n."businessUnitId" AND lower(o."name") IN ('ho-sales and marketing', 'ho-sales & marketing') ORDER BY o."createdAt" LIMIT 1),
  (SELECT o."id" FROM "offices" o WHERE o."businessUnitId" = n."businessUnitId" ORDER BY o."createdAt" LIMIT 1)
)
WHERE n."officeId" IS NULL;
