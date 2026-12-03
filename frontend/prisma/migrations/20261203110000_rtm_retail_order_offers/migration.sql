-- Create Retail Order: item offer discount per line, and outlets marked "No Order" for a day.
ALTER TABLE "rtm_order_lines" ADD COLUMN "discount" DECIMAL(14,2) NOT NULL DEFAULT 0;

CREATE TABLE "rtm_no_orders" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "outletId" UUID NOT NULL,
    "orderDate" DATE NOT NULL,
    "srId" UUID,
    "reason" VARCHAR(300),
    "createdBy" VARCHAR(150) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rtm_no_orders_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "rtm_no_orders_outletId_orderDate_key" ON "rtm_no_orders"("outletId", "orderDate");
CREATE INDEX "rtm_no_orders_businessUnitId_orderDate_idx" ON "rtm_no_orders"("businessUnitId", "orderDate");

ALTER TABLE "rtm_no_orders" ADD CONSTRAINT "rtm_no_orders_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rtm_no_orders" ADD CONSTRAINT "rtm_no_orders_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "rtm_outlets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "rtm_no_orders" ADD CONSTRAINT "rtm_no_orders_srId_fkey" FOREIGN KEY ("srId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
