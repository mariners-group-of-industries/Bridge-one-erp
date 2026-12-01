-- Customer Profile: the Sales Setup Base Point a customer belongs to, and the
-- Sales Setup node each sales representative covers (filters the rep picker).
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "basePointId" UUID;
ALTER TABLE "sales_persons" ADD COLUMN IF NOT EXISTS "territoryNodeId" UUID;

DO $$ BEGIN
  ALTER TABLE "customers" ADD CONSTRAINT "customers_basePointId_fkey"
    FOREIGN KEY ("basePointId") REFERENCES "sales_territory_nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "sales_persons" ADD CONSTRAINT "sales_persons_territoryNodeId_fkey"
    FOREIGN KEY ("territoryNodeId") REFERENCES "sales_territory_nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
