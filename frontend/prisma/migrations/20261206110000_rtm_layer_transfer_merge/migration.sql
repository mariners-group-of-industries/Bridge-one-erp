-- Sales Layer Transfer (Managerium): Transfer moves what is under one node to another
-- node of the same layer; Merge folds one node into another and closes it.
-- EMPLOYEE and AREA stay for transfers raised before.
ALTER TYPE "RtmLayerTransferType" ADD VALUE IF NOT EXISTS 'TRANSFER';
ALTER TYPE "RtmLayerTransferType" ADD VALUE IF NOT EXISTS 'MERGE';
