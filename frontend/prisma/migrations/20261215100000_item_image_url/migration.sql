-- Item photo shown on POS menu cards, the QR menu and the Waiter App.
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "imageUrl" VARCHAR(300);
