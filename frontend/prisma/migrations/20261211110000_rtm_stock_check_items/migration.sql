-- RTM Configuration › Stock Check Configuration: the items the SR counts at an outlet.
CREATE TABLE IF NOT EXISTS "rtm_stock_check_items" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "createdBy" VARCHAR(150) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "rtm_stock_check_items_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "rtm_stock_check_items_businessUnitId_itemId_key" ON "rtm_stock_check_items"("businessUnitId", "itemId");
CREATE INDEX IF NOT EXISTS "rtm_stock_check_items_itemId_idx" ON "rtm_stock_check_items"("itemId");
DO $$ BEGIN
  ALTER TABLE "rtm_stock_check_items" ADD CONSTRAINT "rtm_stock_check_items_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "rtm_stock_check_items" ADD CONSTRAINT "rtm_stock_check_items_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
