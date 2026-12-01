-- Delivery Confirmation: the time (with the date) the goods actually reached the customer.
ALTER TABLE "sales_deliveries" ADD COLUMN IF NOT EXISTS "actualDeliveredAt" TIMESTAMPTZ(3);
