-- Distribution Channel (Managerium): a channel lists the items (SKUs) sold through it,
-- and shows who created / last saved it. Idempotent, so it can be applied by hand first.
ALTER TABLE "rtm_channels" ADD COLUMN IF NOT EXISTS "createdBy" VARCHAR(150);
ALTER TABLE "rtm_channels" ADD COLUMN IF NOT EXISTS "updatedBy" VARCHAR(150);

CREATE TABLE IF NOT EXISTS "rtm_channel_items" (
    "id" UUID NOT NULL,
    "channelId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "lineNo" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "rtm_channel_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "rtm_channel_items_channelId_itemId_key" ON "rtm_channel_items"("channelId", "itemId");
CREATE INDEX IF NOT EXISTS "rtm_channel_items_itemId_idx" ON "rtm_channel_items"("itemId");

DO $$ BEGIN
  ALTER TABLE "rtm_channel_items" ADD CONSTRAINT "rtm_channel_items_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "rtm_channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "rtm_channel_items" ADD CONSTRAINT "rtm_channel_items_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
