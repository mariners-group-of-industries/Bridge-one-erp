-- Units given against each requisition line (allocation, PO receipt, direct registration).
ALTER TABLE "asset_requisition_lines" ADD COLUMN "fulfilledQty" INTEGER NOT NULL DEFAULT 0;

-- Requisitions already fulfilled count as fully given.
UPDATE "asset_requisition_lines" l
SET "fulfilledQty" = l."quantity"
FROM "asset_requisitions" r
WHERE r."id" = l."requisitionId" AND r."status" = 'FULFILLED';
