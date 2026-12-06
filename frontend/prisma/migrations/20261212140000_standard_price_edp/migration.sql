-- Standard Price Setup: EDP (Cost Price + Price Increase) gets its own column; ETP becomes a price entered by hand.
ALTER TABLE "standard_prices" ADD COLUMN IF NOT EXISTS "edpPrice" DECIMAL(14,2);
