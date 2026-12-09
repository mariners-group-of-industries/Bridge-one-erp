-- Item Profile › Sales Tax Setup: SD and AIT on the item, and the list of VAT/SD/AIT setups to choose from.
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "sdPercent" DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "aitPercent" DECIMAL(5,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "item_tax_setups" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "vatPercent" DECIMAL(5,2) NOT NULL,
    "sdPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "aitPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "createdBy" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "item_tax_setups_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "item_tax_setups_businessUnitId_vatPercent_sdPercent_aitPercent_key" ON "item_tax_setups"("businessUnitId", "vatPercent", "sdPercent", "aitPercent");

DO $$ BEGIN
  ALTER TABLE "item_tax_setups" ADD CONSTRAINT "item_tax_setups_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
