-- CreateTable
CREATE TABLE "asset_requisition_lines" (
    "id" UUID NOT NULL,
    "requisitionId" UUID NOT NULL,
    "lineNo" INTEGER NOT NULL DEFAULT 1,
    "categoryId" UUID,
    "categoryName" VARCHAR(120),
    "itemName" VARCHAR(200) NOT NULL,
    "specification" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "estimatedBudget" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "stockAvailable" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "asset_requisition_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "asset_requisition_lines_requisitionId_idx" ON "asset_requisition_lines"("requisitionId");

-- AddForeignKey
ALTER TABLE "asset_requisition_lines" ADD CONSTRAINT "asset_requisition_lines_requisitionId_fkey" FOREIGN KEY ("requisitionId") REFERENCES "asset_requisitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: every existing single-item requisition becomes its first line.
INSERT INTO "asset_requisition_lines" ("id", "requisitionId", "lineNo", "categoryId", "categoryName", "itemName", "specification", "quantity", "estimatedBudget", "stockAvailable")
SELECT gen_random_uuid(), r."id", 1, r."categoryId", r."categoryName", r."itemName", r."specification", r."quantity", r."estimatedBudget", r."stockAvailable"
FROM "asset_requisitions" r;
