-- Production Entry "Create Batch/Lot": how a batch-tracked item's good output splits into
-- batches / lots, each with its manufacturing and expiry date.
CREATE TABLE "production_entry_batches" (
    "id" UUID NOT NULL,
    "entryId" UUID NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "batchNo" VARCHAR(60) NOT NULL,
    "mfgDate" TIMESTAMPTZ(3) NOT NULL,
    "expiryDate" TIMESTAMPTZ(3) NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "production_entry_batches_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "production_entry_batches_batchNo_idx" ON "production_entry_batches"("batchNo");
CREATE UNIQUE INDEX "production_entry_batches_entryId_lineNo_key" ON "production_entry_batches"("entryId", "lineNo");
CREATE UNIQUE INDEX "production_entry_batches_entryId_batchNo_key" ON "production_entry_batches"("entryId", "batchNo");

ALTER TABLE "production_entry_batches" ADD CONSTRAINT "production_entry_batches_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "production_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
