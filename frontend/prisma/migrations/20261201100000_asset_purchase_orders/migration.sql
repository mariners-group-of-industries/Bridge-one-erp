-- CreateTable
CREATE TABLE "asset_purchase_orders" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "poNumber" VARCHAR(50) NOT NULL,
    "requisitionId" UUID,
    "requisitionNo" VARCHAR(50),
    "officeId" UUID,
    "officeName" VARCHAR(150),
    "locationId" UUID,
    "locationName" VARCHAR(150),
    "department" VARCHAR(120),
    "supplierId" UUID,
    "supplierName" VARCHAR(200) NOT NULL,
    "orderDate" DATE NOT NULL,
    "expectedDeliveryDate" DATE,
    "paymentTerms" VARCHAR(120),
    "currencyCode" VARCHAR(10) NOT NULL DEFAULT 'BDT',
    "subtotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "vatAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    "approvedBy" VARCHAR(150),
    "approvedAt" TIMESTAMPTZ(3),
    "rejectionReason" TEXT,
    "remarks" TEXT,
    "createdBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "asset_purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_purchase_order_lines" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "categoryId" UUID,
    "categoryName" VARCHAR(120),
    "itemName" VARCHAR(200) NOT NULL,
    "brand" VARCHAR(100),
    "model" VARCHAR(100),
    "specification" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "receivedQuantity" INTEGER NOT NULL DEFAULT 0,
    "unitPrice" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "vatPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL(14,2) NOT NULL DEFAULT 0,

    CONSTRAINT "asset_purchase_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "asset_purchase_orders_poNumber_key" ON "asset_purchase_orders"("poNumber");

-- CreateIndex
CREATE INDEX "asset_purchase_orders_businessUnitId_status_idx" ON "asset_purchase_orders"("businessUnitId", "status");

-- CreateIndex
CREATE INDEX "asset_purchase_orders_requisitionId_idx" ON "asset_purchase_orders"("requisitionId");

-- CreateIndex
CREATE INDEX "asset_purchase_order_lines_orderId_idx" ON "asset_purchase_order_lines"("orderId");

-- AddForeignKey
ALTER TABLE "asset_purchase_order_lines" ADD CONSTRAINT "asset_purchase_order_lines_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "asset_purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
