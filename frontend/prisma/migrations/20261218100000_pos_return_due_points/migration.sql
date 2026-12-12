-- Part returns now give back loyalty points and voucher value, and may cut a Due bill's balance.
ALTER TABLE "pos_sale_returns"
  ADD COLUMN IF NOT EXISTS "dueReduced" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "pointsRestored" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "pointsReversed" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "voucherRestored" DECIMAL(14,2) NOT NULL DEFAULT 0;
