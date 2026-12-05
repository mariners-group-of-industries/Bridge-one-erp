-- RTM Offer & Discount (Managerium): Special Discount, Product Discount, Offer.
-- Idempotent: safe to run again.

ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "kind" VARCHAR(10) NOT NULL DEFAULT 'PRODUCT';
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "code" VARCHAR(30);
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "layerId" UUID;
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "nodeId" UUID;
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "maxAmount" DECIMAL(14,2);
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "discountBy" VARCHAR(10);
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "paymentType" VARCHAR(10);
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "offerType" VARCHAR(20);
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "startAt" TIMESTAMPTZ(3);
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "endAt" TIMESTAMPTZ(3);
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "isOpen" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "isOnlyDiscount" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "isAutoApplied" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "remarks" VARCHAR(500);
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "attachmentKey" VARCHAR(300);
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "attachmentName" VARCHAR(255);
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "attachmentType" VARCHAR(100);
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "updatedBy" VARCHAR(150);
ALTER TABLE "rtm_offers" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
-- Older offers: a whole-order offer is a Special Discount.
UPDATE "rtm_offers" SET "kind" = 'SPECIAL' WHERE "itemId" IS NULL AND "kind" = 'PRODUCT' AND "startAt" IS NULL;
CREATE INDEX IF NOT EXISTS "rtm_offers_businessUnitId_kind_idx" ON "rtm_offers"("businessUnitId", "kind");

ALTER TABLE "rtm_order_lines" ADD COLUMN IF NOT EXISTS "isFree" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "rtm_offer_items" (
    "id" UUID NOT NULL,
    "offerId" UUID NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "itemId" UUID NOT NULL,
    "discountBy" VARCHAR(10),
    "discountValue" DECIMAL(14,2),
    "internalPercent" DECIMAL(5,2),
    "supplierPercent" DECIMAL(5,2),
    "maxQty" DECIMAL(14,3),
    "buyQty" DECIMAL(14,3),
    "freeItemId" UUID,
    "freeQty" DECIMAL(14,3),
    CONSTRAINT "rtm_offer_items_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "rtm_offer_items_offerId_itemId_key" ON "rtm_offer_items"("offerId", "itemId");
CREATE INDEX IF NOT EXISTS "rtm_offer_items_itemId_idx" ON "rtm_offer_items"("itemId");

CREATE TABLE IF NOT EXISTS "rtm_offer_outlets" (
    "id" UUID NOT NULL,
    "offerId" UUID NOT NULL,
    "outletId" UUID NOT NULL,
    CONSTRAINT "rtm_offer_outlets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "rtm_offer_outlets_offerId_outletId_key" ON "rtm_offer_outlets"("offerId", "outletId");
CREATE INDEX IF NOT EXISTS "rtm_offer_outlets_outletId_idx" ON "rtm_offer_outlets"("outletId");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rtm_offers_layerId_fkey') THEN
    ALTER TABLE "rtm_offers" ADD CONSTRAINT "rtm_offers_layerId_fkey" FOREIGN KEY ("layerId") REFERENCES "sales_territory_layers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rtm_offers_nodeId_fkey') THEN
    ALTER TABLE "rtm_offers" ADD CONSTRAINT "rtm_offers_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "sales_territory_nodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rtm_offer_items_offerId_fkey') THEN
    ALTER TABLE "rtm_offer_items" ADD CONSTRAINT "rtm_offer_items_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "rtm_offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rtm_offer_items_itemId_fkey') THEN
    ALTER TABLE "rtm_offer_items" ADD CONSTRAINT "rtm_offer_items_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rtm_offer_items_freeItemId_fkey') THEN
    ALTER TABLE "rtm_offer_items" ADD CONSTRAINT "rtm_offer_items_freeItemId_fkey" FOREIGN KEY ("freeItemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rtm_offer_outlets_offerId_fkey') THEN
    ALTER TABLE "rtm_offer_outlets" ADD CONSTRAINT "rtm_offer_outlets_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "rtm_offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rtm_offer_outlets_outletId_fkey') THEN
    ALTER TABLE "rtm_offer_outlets" ADD CONSTRAINT "rtm_offer_outlets_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "rtm_outlets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
