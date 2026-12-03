-- Distributor Stock Adjustment: the stock when counted (physical = bookQty + qty) and a remark per item.
ALTER TABLE "rtm_stock_adjustment_lines" ADD COLUMN "bookQty" DECIMAL(14,3);
ALTER TABLE "rtm_stock_adjustment_lines" ADD COLUMN "remarks" VARCHAR(300);
