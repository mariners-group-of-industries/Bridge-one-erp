-- AlterTable
ALTER TABLE "pos_sales" ADD COLUMN "clientRef" VARCHAR(64);

-- CreateIndex
CREATE UNIQUE INDEX "pos_sales_clientRef_key" ON "pos_sales"("clientRef");
