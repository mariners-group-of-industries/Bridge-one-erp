-- RTM › Configuration › Item Serial Maintain: the order items are listed in across RTM.
CREATE TABLE IF NOT EXISTS "rtm_item_serials" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "updatedBy" VARCHAR(150) NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "rtm_item_serials_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "rtm_item_serials_businessUnitId_itemId_key" ON "rtm_item_serials"("businessUnitId", "itemId");
CREATE INDEX IF NOT EXISTS "rtm_item_serials_businessUnitId_position_idx" ON "rtm_item_serials"("businessUnitId", "position");

DO $$ BEGIN
  ALTER TABLE "rtm_item_serials" ADD CONSTRAINT "rtm_item_serials_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "rtm_item_serials" ADD CONSTRAINT "rtm_item_serials_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
