-- RTM Configuration › Order Configuration: No Order reasons, and the reason / note / photo of a No Order.
CREATE TABLE IF NOT EXISTS "rtm_no_order_reasons" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "label" VARCHAR(150) NOT NULL,
    "remarks" VARCHAR(300) NOT NULL,
    "isImageRequired" BOOLEAN NOT NULL DEFAULT false,
    "isReasonRequired" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" VARCHAR(150) NOT NULL,
    "updatedBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "rtm_no_order_reasons_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "rtm_no_order_reasons_businessUnitId_label_key" ON "rtm_no_order_reasons"("businessUnitId", "label");
DO $$ BEGIN
  ALTER TABLE "rtm_no_order_reasons" ADD CONSTRAINT "rtm_no_order_reasons_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "rtm_no_orders" ADD COLUMN IF NOT EXISTS "reasonId" UUID;
ALTER TABLE "rtm_no_orders" ADD COLUMN IF NOT EXISTS "note" VARCHAR(500);
ALTER TABLE "rtm_no_orders" ADD COLUMN IF NOT EXISTS "imageKey" VARCHAR(300);
ALTER TABLE "rtm_no_orders" ADD COLUMN IF NOT EXISTS "imageName" VARCHAR(255);
ALTER TABLE "rtm_no_orders" ADD COLUMN IF NOT EXISTS "imageType" VARCHAR(100);
DO $$ BEGIN
  ALTER TABLE "rtm_no_orders" ADD CONSTRAINT "rtm_no_orders_reasonId_fkey" FOREIGN KEY ("reasonId") REFERENCES "rtm_no_order_reasons"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
