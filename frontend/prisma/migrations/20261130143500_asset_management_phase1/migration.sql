-- CreateTable: asset_categories
CREATE TABLE IF NOT EXISTS "asset_categories" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "parentId" UUID,
    "depreciationMethod" VARCHAR(40) NOT NULL DEFAULT 'STRAIGHT_LINE',
    "usefulLifeYears" INTEGER NOT NULL DEFAULT 5,
    "depreciationRate" DECIMAL(6,2) NOT NULL DEFAULT 20,
    "salvagePercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "description" VARCHAR(400),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_categories_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_categories_businessUnitId_code_key" ON "asset_categories"("businessUnitId", "code");
CREATE INDEX IF NOT EXISTS "asset_categories_businessUnitId_idx" ON "asset_categories"("businessUnitId");

-- CreateTable: asset_locations
CREATE TABLE IF NOT EXISTS "asset_locations" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "officeId" UUID,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "building" VARCHAR(100),
    "floor" VARCHAR(50),
    "room" VARCHAR(50),
    "parentId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_locations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_locations_businessUnitId_code_key" ON "asset_locations"("businessUnitId", "code");
CREATE INDEX IF NOT EXISTS "asset_locations_businessUnitId_officeId_idx" ON "asset_locations"("businessUnitId", "officeId");

-- CreateTable: assets
CREATE TABLE IF NOT EXISTS "assets" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "officeId" UUID,
    "department" VARCHAR(120),
    "costCenterId" UUID,
    "assetTag" VARCHAR(50) NOT NULL,
    "assetName" VARCHAR(200) NOT NULL,
    "categoryId" UUID NOT NULL,
    "subCategory" VARCHAR(120),
    "description" TEXT,
    "brand" VARCHAR(100),
    "model" VARCHAR(100),
    "serialNumber" VARCHAR(120),
    "barcode" VARCHAR(120),
    "locationId" UUID,
    "custodianEmployeeId" UUID,
    "custodianName" VARCHAR(150),
    "supplierId" UUID,
    "supplierName" VARCHAR(150),
    "acquisitionType" VARCHAR(40) NOT NULL DEFAULT 'DIRECT_PURCHASE',
    "poNumber" VARCHAR(60),
    "grnNumber" VARCHAR(60),
    "invoiceNumber" VARCHAR(60),
    "purchaseDate" DATE,
    "capitalizationDate" DATE,
    "availableForUseDate" DATE,
    "purchaseCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "capitalizedCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "salvageValue" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "usefulLifeYears" INTEGER NOT NULL DEFAULT 5,
    "depreciationMethod" VARCHAR(40) NOT NULL DEFAULT 'STRAIGHT_LINE',
    "depreciationRate" DECIMAL(6,2) NOT NULL DEFAULT 20,
    "accumulatedDepreciation" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "netBookValue" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "currencyCode" VARCHAR(10) NOT NULL DEFAULT 'BDT',
    "warrantyProvider" VARCHAR(150),
    "warrantyStartDate" DATE,
    "warrantyExpiryDate" DATE,
    "insurancePolicyNo" VARCHAR(100),
    "insuranceProvider" VARCHAR(150),
    "insuranceCoverage" DECIMAL(14,2),
    "insuranceExpiryDate" DATE,
    "lifecycleStatus" VARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
    "allocationStatus" VARCHAR(30) NOT NULL DEFAULT 'AVAILABLE',
    "physicalCondition" VARCHAR(30) NOT NULL DEFAULT 'GOOD',
    "remarks" TEXT,
    "tags" VARCHAR(300),
    "createdBy" VARCHAR(150),
    "updatedBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "assets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "assets_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "asset_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "assets_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "asset_locations"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "assets_assetTag_key" ON "assets"("assetTag");
CREATE INDEX IF NOT EXISTS "assets_businessUnitId_officeId_idx" ON "assets"("businessUnitId", "officeId");
CREATE INDEX IF NOT EXISTS "assets_categoryId_idx" ON "assets"("categoryId");
CREATE INDEX IF NOT EXISTS "assets_locationId_idx" ON "assets"("locationId");
CREATE INDEX IF NOT EXISTS "assets_lifecycleStatus_allocationStatus_idx" ON "assets"("lifecycleStatus", "allocationStatus");
CREATE INDEX IF NOT EXISTS "assets_serialNumber_idx" ON "assets"("serialNumber");

-- CreateTable: asset_assignments
CREATE TABLE IF NOT EXISTS "asset_assignments" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "employeeId" UUID,
    "employeeName" VARCHAR(150) NOT NULL,
    "department" VARCHAR(120),
    "locationId" UUID,
    "locationName" VARCHAR(150),
    "assignedDate" DATE NOT NULL,
    "expectedReturnDate" DATE,
    "returnedDate" DATE,
    "handoverCondition" VARCHAR(30) NOT NULL DEFAULT 'GOOD',
    "returnCondition" VARCHAR(30),
    "accessories" VARCHAR(400),
    "damageNotes" TEXT,
    "receivingOfficer" VARCHAR(150),
    "acknowledged" BOOLEAN NOT NULL DEFAULT false,
    "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "remarks" TEXT,
    "createdBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_assignments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "asset_assignments_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "asset_assignments_businessUnitId_status_idx" ON "asset_assignments"("businessUnitId", "status");
CREATE INDEX IF NOT EXISTS "asset_assignments_assetId_idx" ON "asset_assignments"("assetId");

-- CreateTable: asset_transfers
CREATE TABLE IF NOT EXISTS "asset_transfers" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "transferNo" VARCHAR(50) NOT NULL,
    "assetId" UUID NOT NULL,
    "transferType" VARCHAR(40) NOT NULL DEFAULT 'LOCATION_TO_LOCATION',
    "fromOfficeId" UUID,
    "toOfficeId" UUID,
    "fromLocationId" UUID,
    "fromLocationName" VARCHAR(150),
    "toLocationId" UUID,
    "toLocationName" VARCHAR(150),
    "fromEmployeeId" UUID,
    "fromEmployeeName" VARCHAR(150),
    "toEmployeeId" UUID,
    "toEmployeeName" VARCHAR(150),
    "fromDepartment" VARCHAR(120),
    "toDepartment" VARCHAR(120),
    "transferDate" DATE NOT NULL,
    "receivedDate" DATE,
    "status" VARCHAR(30) NOT NULL DEFAULT 'COMPLETED',
    "reason" TEXT,
    "approvedBy" VARCHAR(150),
    "receivedBy" VARCHAR(150),
    "createdBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_transfers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "asset_transfers_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_transfers_transferNo_key" ON "asset_transfers"("transferNo");
CREATE INDEX IF NOT EXISTS "asset_transfers_businessUnitId_status_idx" ON "asset_transfers"("businessUnitId", "status");
CREATE INDEX IF NOT EXISTS "asset_transfers_assetId_idx" ON "asset_transfers"("assetId");

-- CreateTable: asset_activity_logs
CREATE TABLE IF NOT EXISTS "asset_activity_logs" (
    "id" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "action" VARCHAR(60) NOT NULL,
    "description" TEXT NOT NULL,
    "actorName" VARCHAR(150),
    "meta" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_activity_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "asset_activity_logs_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "asset_activity_logs_assetId_createdAt_idx" ON "asset_activity_logs"("assetId", "createdAt");
