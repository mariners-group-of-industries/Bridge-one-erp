-- AlterTable
ALTER TABLE "pos_sales" ADD COLUMN     "orderId" UUID,
ADD COLUMN     "sessionId" UUID;

-- CreateTable
CREATE TABLE "pos_sessions" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "counterId" UUID NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'OPEN',
    "openingCash" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "openingNote" VARCHAR(300),
    "openedBy" VARCHAR(150) NOT NULL,
    "openedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closingCash" DECIMAL(14,2),
    "expectedCash" DECIMAL(14,2),
    "closingNote" VARCHAR(300),
    "summary" JSONB,
    "closedBy" VARCHAR(150),
    "closedAt" TIMESTAMPTZ(3),

    CONSTRAINT "pos_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_orders" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "counterId" UUID NOT NULL,
    "sessionId" UUID,
    "number" VARCHAR(30) NOT NULL,
    "orderType" VARCHAR(12) NOT NULL DEFAULT 'DINE_IN',
    "status" VARCHAR(10) NOT NULL DEFAULT 'OPEN',
    "tables" JSONB,
    "tableRef" VARCHAR(200),
    "guestCount" INTEGER,
    "customerName" VARCHAR(150),
    "customerMobile" VARCHAR(30),
    "deliveryAddress" VARCHAR(300),
    "note" VARCHAR(300),
    "saleId" UUID,
    "cancelReason" VARCHAR(300),
    "createdBy" VARCHAR(150) NOT NULL,
    "updatedBy" VARCHAR(150) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "billedAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),

    CONSTRAINT "pos_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_order_lines" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "itemId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "rate" DECIMAL(14,2) NOT NULL,
    "note" VARCHAR(200),
    "ticketId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_kitchen_tickets" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "counterId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'QUEUED',
    "createdBy" VARCHAR(150) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ(3),
    "readyAt" TIMESTAMPTZ(3),
    "servedAt" TIMESTAMPTZ(3),

    CONSTRAINT "pos_kitchen_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_sessions_counterId_status_idx" ON "pos_sessions"("counterId", "status");

-- CreateIndex
CREATE INDEX "pos_sessions_businessUnitId_openedAt_idx" ON "pos_sessions"("businessUnitId", "openedAt");

-- CreateIndex
CREATE UNIQUE INDEX "pos_sessions_businessUnitId_number_key" ON "pos_sessions"("businessUnitId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "pos_orders_saleId_key" ON "pos_orders"("saleId");

-- CreateIndex
CREATE INDEX "pos_orders_counterId_status_idx" ON "pos_orders"("counterId", "status");

-- CreateIndex
CREATE INDEX "pos_orders_businessUnitId_createdAt_idx" ON "pos_orders"("businessUnitId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "pos_orders_businessUnitId_number_key" ON "pos_orders"("businessUnitId", "number");

-- CreateIndex
CREATE INDEX "pos_order_lines_orderId_idx" ON "pos_order_lines"("orderId");

-- CreateIndex
CREATE INDEX "pos_order_lines_ticketId_idx" ON "pos_order_lines"("ticketId");

-- CreateIndex
CREATE INDEX "pos_kitchen_tickets_counterId_status_idx" ON "pos_kitchen_tickets"("counterId", "status");

-- CreateIndex
CREATE INDEX "pos_kitchen_tickets_orderId_idx" ON "pos_kitchen_tickets"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "pos_kitchen_tickets_businessUnitId_number_key" ON "pos_kitchen_tickets"("businessUnitId", "number");

-- CreateIndex
CREATE INDEX "pos_sales_sessionId_idx" ON "pos_sales"("sessionId");

-- AddForeignKey
ALTER TABLE "pos_sales" ADD CONSTRAINT "pos_sales_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "pos_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_sessions" ADD CONSTRAINT "pos_sessions_counterId_fkey" FOREIGN KEY ("counterId") REFERENCES "pos_counters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_orders" ADD CONSTRAINT "pos_orders_counterId_fkey" FOREIGN KEY ("counterId") REFERENCES "pos_counters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_orders" ADD CONSTRAINT "pos_orders_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "pos_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_order_lines" ADD CONSTRAINT "pos_order_lines_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "pos_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_order_lines" ADD CONSTRAINT "pos_order_lines_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "pos_kitchen_tickets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_kitchen_tickets" ADD CONSTRAINT "pos_kitchen_tickets_counterId_fkey" FOREIGN KEY ("counterId") REFERENCES "pos_counters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_kitchen_tickets" ADD CONSTRAINT "pos_kitchen_tickets_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "pos_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
