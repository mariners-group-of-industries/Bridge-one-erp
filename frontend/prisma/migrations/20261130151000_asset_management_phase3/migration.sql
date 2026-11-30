-- Phase 3: Asset Management Financial Tables
CREATE TABLE IF NOT EXISTS "asset_capitalizations" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "capitalizationNo" VARCHAR(50) NOT NULL,
    "assetId" UUID NOT NULL,
    "assetTag" VARCHAR(50) NOT NULL,
    "assetName" VARCHAR(200) NOT NULL,
    "capitalizationDate" DATE NOT NULL,
    "availableForUseDate" DATE,
    "isCwip" BOOLEAN NOT NULL DEFAULT false,
    "acquisitionCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "additionalCosts" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "capitalizedValue" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "glAssetAccount" VARCHAR(120),
    "glClearingAccount" VARCHAR(120),
    "journalVoucherRef" VARCHAR(60),
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING_APPROVAL',
    "approvedBy" VARCHAR(150),
    "approvedAt" TIMESTAMPTZ(3),
    "remarks" TEXT,
    "createdBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_capitalizations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_capitalizations_capitalizationNo_key" ON "asset_capitalizations"("capitalizationNo");
CREATE INDEX IF NOT EXISTS "asset_capitalizations_businessUnitId_status_idx" ON "asset_capitalizations"("businessUnitId", "status");
CREATE INDEX IF NOT EXISTS "asset_capitalizations_assetId_idx" ON "asset_capitalizations"("assetId");

CREATE TABLE IF NOT EXISTS "asset_depreciation_runs" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "runNo" VARCHAR(50) NOT NULL,
    "periodKey" VARCHAR(20) NOT NULL,
    "periodType" VARCHAR(20) NOT NULL DEFAULT 'MONTHLY',
    "bookType" VARCHAR(20) NOT NULL DEFAULT 'FINANCIAL',
    "runDate" DATE NOT NULL,
    "assetCount" INTEGER NOT NULL DEFAULT 0,
    "totalDepreciation" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "journalVoucherRef" VARCHAR(60),
    "status" VARCHAR(20) NOT NULL DEFAULT 'POSTED',
    "postedBy" VARCHAR(150),
    "reversedBy" VARCHAR(150),
    "reversedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_depreciation_runs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_depreciation_runs_runNo_key" ON "asset_depreciation_runs"("runNo");
CREATE UNIQUE INDEX IF NOT EXISTS "asset_depreciation_runs_businessUnitId_periodKey_bookType_key" ON "asset_depreciation_runs"("businessUnitId", "periodKey", "bookType");
CREATE INDEX IF NOT EXISTS "asset_depreciation_runs_businessUnitId_periodKey_idx" ON "asset_depreciation_runs"("businessUnitId", "periodKey");

CREATE TABLE IF NOT EXISTS "asset_depreciations" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "assetTag" VARCHAR(50) NOT NULL,
    "assetName" VARCHAR(200) NOT NULL,
    "periodKey" VARCHAR(20) NOT NULL,
    "bookType" VARCHAR(20) NOT NULL DEFAULT 'FINANCIAL',
    "method" VARCHAR(40) NOT NULL,
    "openingNbv" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "depreciationAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "closingNbv" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_depreciations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "asset_depreciations_runId_fkey" FOREIGN KEY ("runId") REFERENCES "asset_depreciation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_depreciations_assetId_periodKey_bookType_key" ON "asset_depreciations"("assetId", "periodKey", "bookType");
CREATE INDEX IF NOT EXISTS "asset_depreciations_runId_idx" ON "asset_depreciations"("runId");

CREATE TABLE IF NOT EXISTS "asset_valuations" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "valuationNo" VARCHAR(50) NOT NULL,
    "assetId" UUID NOT NULL,
    "assetTag" VARCHAR(50) NOT NULL,
    "assetName" VARCHAR(200) NOT NULL,
    "valuationType" VARCHAR(20) NOT NULL DEFAULT 'REVALUATION',
    "valuationDate" DATE NOT NULL,
    "previousNbv" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "newValue" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "adjustmentAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "valuerName" VARCHAR(150),
    "reportReference" VARCHAR(120),
    "journalVoucherRef" VARCHAR(60),
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING_APPROVAL',
    "approvedBy" VARCHAR(150),
    "approvedAt" TIMESTAMPTZ(3),
    "remarks" TEXT,
    "createdBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_valuations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_valuations_valuationNo_key" ON "asset_valuations"("valuationNo");
CREATE INDEX IF NOT EXISTS "asset_valuations_businessUnitId_status_idx" ON "asset_valuations"("businessUnitId", "status");
CREATE INDEX IF NOT EXISTS "asset_valuations_assetId_idx" ON "asset_valuations"("assetId");

CREATE TABLE IF NOT EXISTS "asset_disposals" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "disposalNo" VARCHAR(50) NOT NULL,
    "assetId" UUID NOT NULL,
    "assetTag" VARCHAR(50) NOT NULL,
    "assetName" VARCHAR(200) NOT NULL,
    "disposalMethod" VARCHAR(30) NOT NULL DEFAULT 'SALE',
    "disposalDate" DATE NOT NULL,
    "disposalReason" TEXT NOT NULL,
    "buyerName" VARCHAR(150),
    "netBookValue" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "saleProceeds" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "disposalExpenses" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "gainOrLoss" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "journalVoucherRef" VARCHAR(60),
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING_APPROVAL',
    "approvedBy" VARCHAR(150),
    "approvedAt" TIMESTAMPTZ(3),
    "createdBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_disposals_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_disposals_disposalNo_key" ON "asset_disposals"("disposalNo");
CREATE INDEX IF NOT EXISTS "asset_disposals_businessUnitId_status_idx" ON "asset_disposals"("businessUnitId", "status");
CREATE INDEX IF NOT EXISTS "asset_disposals_assetId_idx" ON "asset_disposals"("assetId");
