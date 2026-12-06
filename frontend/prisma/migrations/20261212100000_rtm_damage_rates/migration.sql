-- RTM Configuration › Damage Rate: per-item value of a damaged unit returned by an outlet.
DO $$ BEGIN
  CREATE TYPE "RtmDamageRateType" AS ENUM ('PERCENTAGE', 'FIXED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS "rtm_damage_rates" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "rateType" "RtmDamageRateType" NOT NULL,
    "rate" DECIMAL(14,4) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" VARCHAR(150) NOT NULL,
    "updatedBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "rtm_damage_rates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "rtm_damage_rates_businessUnitId_itemId_key" ON "rtm_damage_rates"("businessUnitId", "itemId");
CREATE INDEX IF NOT EXISTS "rtm_damage_rates_itemId_idx" ON "rtm_damage_rates"("itemId");
DO $$ BEGIN
  ALTER TABLE "rtm_damage_rates" ADD CONSTRAINT "rtm_damage_rates_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "rtm_damage_rates" ADD CONSTRAINT "rtm_damage_rates_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
