-- Part returns (credit notes), gift cards / store credit and table reservations for the POS.
-- CreateTable
CREATE TABLE "pos_sale_returns" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "counterId" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "sessionId" UUID,
    "number" VARCHAR(30) NOT NULL,
    "returnDate" DATE NOT NULL,
    "refundMethod" "PosPaymentMethod" NOT NULL,
    "subtotal" DECIMAL(14,2) NOT NULL,
    "vatAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(14,2) NOT NULL,
    "refundAmount" DECIMAL(14,2) NOT NULL,
    "restockCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "reason" VARCHAR(300) NOT NULL,
    "createdBy" VARCHAR(150) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_sale_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_sale_return_lines" (
    "id" UUID NOT NULL,
    "returnId" UUID NOT NULL,
    "saleLineId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "restocked" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "pos_sale_return_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_gift_cards" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "initialValue" DECIMAL(14,2) NOT NULL,
    "balance" DECIMAL(14,2) NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'ACTIVE',
    "customerName" VARCHAR(150),
    "customerMobile" VARCHAR(30),
    "expiresOn" DATE,
    "createdBy" VARCHAR(150) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pos_gift_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_gift_card_txns" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "cardId" UUID NOT NULL,
    "counterId" UUID,
    "sessionId" UUID,
    "type" VARCHAR(12) NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "paymentMethod" "PosPaymentMethod",
    "saleId" UUID,
    "returnId" UUID,
    "reference" VARCHAR(60),
    "createdBy" VARCHAR(150) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_gift_card_txns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_reservations" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "counterId" UUID,
    "tableId" VARCHAR(64),
    "tableName" VARCHAR(100),
    "guestName" VARCHAR(150) NOT NULL,
    "mobile" VARCHAR(30),
    "guests" INTEGER NOT NULL DEFAULT 2,
    "reservedFor" TIMESTAMPTZ(3) NOT NULL,
    "durationMin" INTEGER NOT NULL DEFAULT 90,
    "status" VARCHAR(12) NOT NULL DEFAULT 'BOOKED',
    "note" VARCHAR(300),
    "createdBy" VARCHAR(150) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pos_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_sale_returns_saleId_idx" ON "pos_sale_returns"("saleId");

-- CreateIndex
CREATE INDEX "pos_sale_returns_sessionId_idx" ON "pos_sale_returns"("sessionId");

-- CreateIndex
CREATE INDEX "pos_sale_returns_businessUnitId_returnDate_idx" ON "pos_sale_returns"("businessUnitId", "returnDate");

-- CreateIndex
CREATE UNIQUE INDEX "pos_sale_returns_businessUnitId_number_key" ON "pos_sale_returns"("businessUnitId", "number");

-- CreateIndex
CREATE INDEX "pos_sale_return_lines_returnId_idx" ON "pos_sale_return_lines"("returnId");

-- CreateIndex
CREATE INDEX "pos_sale_return_lines_saleLineId_idx" ON "pos_sale_return_lines"("saleLineId");

-- CreateIndex
CREATE INDEX "pos_gift_cards_businessUnitId_customerMobile_idx" ON "pos_gift_cards"("businessUnitId", "customerMobile");

-- CreateIndex
CREATE UNIQUE INDEX "pos_gift_cards_businessUnitId_code_key" ON "pos_gift_cards"("businessUnitId", "code");

-- CreateIndex
CREATE INDEX "pos_gift_card_txns_cardId_idx" ON "pos_gift_card_txns"("cardId");

-- CreateIndex
CREATE INDEX "pos_gift_card_txns_saleId_idx" ON "pos_gift_card_txns"("saleId");

-- CreateIndex
CREATE INDEX "pos_gift_card_txns_businessUnitId_type_createdAt_idx" ON "pos_gift_card_txns"("businessUnitId", "type", "createdAt");

-- CreateIndex
CREATE INDEX "pos_gift_card_txns_sessionId_idx" ON "pos_gift_card_txns"("sessionId");

-- CreateIndex
CREATE INDEX "pos_reservations_businessUnitId_reservedFor_idx" ON "pos_reservations"("businessUnitId", "reservedFor");

-- CreateIndex
CREATE INDEX "pos_reservations_businessUnitId_status_idx" ON "pos_reservations"("businessUnitId", "status");

-- AddForeignKey
ALTER TABLE "pos_sale_returns" ADD CONSTRAINT "pos_sale_returns_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "pos_sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_sale_return_lines" ADD CONSTRAINT "pos_sale_return_lines_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "pos_sale_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_gift_card_txns" ADD CONSTRAINT "pos_gift_card_txns_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "pos_gift_cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

