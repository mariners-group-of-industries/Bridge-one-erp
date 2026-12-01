-- Phase 2: Asset Management Operational Tables
CREATE TABLE IF NOT EXISTS "asset_requisitions" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "requisitionNo" VARCHAR(50) NOT NULL,
    "officeId" UUID,
    "department" VARCHAR(120),
    "requestedById" UUID,
    "requestedByName" VARCHAR(150) NOT NULL,
    "categoryId" UUID,
    "categoryName" VARCHAR(120),
    "itemName" VARCHAR(200) NOT NULL,
    "specification" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "estimatedBudget" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "priority" VARCHAR(20) NOT NULL DEFAULT 'NORMAL',
    "purpose" TEXT,
    "requiredDate" DATE,
    "stockAvailable" BOOLEAN NOT NULL DEFAULT false,
    "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    "approvedBy" VARCHAR(150),
    "approvedAt" TIMESTAMPTZ(3),
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_requisitions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_requisitions_requisitionNo_key" ON "asset_requisitions"("requisitionNo");
CREATE INDEX IF NOT EXISTS "asset_requisitions_businessUnitId_status_idx" ON "asset_requisitions"("businessUnitId", "status");

CREATE TABLE IF NOT EXISTS "asset_maintenance" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "workOrderNo" VARCHAR(50) NOT NULL,
    "assetId" UUID NOT NULL,
    "assetTag" VARCHAR(50) NOT NULL,
    "assetName" VARCHAR(200) NOT NULL,
    "maintenanceType" VARCHAR(30) NOT NULL DEFAULT 'CORRECTIVE',
    "problemDescription" TEXT NOT NULL,
    "assignedTechnician" VARCHAR(150),
    "serviceVendor" VARCHAR(150),
    "scheduledDate" DATE NOT NULL,
    "completionDate" DATE,
    "spareParts" TEXT,
    "laborCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "partsCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "downtimeHours" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "status" VARCHAR(30) NOT NULL DEFAULT 'OPEN',
    "serviceReport" TEXT,
    "createdBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_maintenance_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_maintenance_workOrderNo_key" ON "asset_maintenance"("workOrderNo");
CREATE INDEX IF NOT EXISTS "asset_maintenance_businessUnitId_status_idx" ON "asset_maintenance"("businessUnitId", "status");
CREATE INDEX IF NOT EXISTS "asset_maintenance_assetId_idx" ON "asset_maintenance"("assetId");

CREATE TABLE IF NOT EXISTS "asset_maintenance_schedules" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "assetTag" VARCHAR(50) NOT NULL,
    "assetName" VARCHAR(200) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "maintenanceType" VARCHAR(30) NOT NULL DEFAULT 'PREVENTIVE',
    "frequency" VARCHAR(30) NOT NULL DEFAULT 'MONTHLY',
    "intervalValue" INTEGER NOT NULL DEFAULT 1,
    "lastServiceDate" DATE,
    "nextDueDate" DATE NOT NULL,
    "assignedTo" VARCHAR(150),
    "estimatedCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_maintenance_schedules_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "asset_maintenance_schedules_businessUnitId_nextDueDate_idx" ON "asset_maintenance_schedules"("businessUnitId", "nextDueDate");
CREATE INDEX IF NOT EXISTS "asset_maintenance_schedules_assetId_idx" ON "asset_maintenance_schedules"("assetId");

CREATE TABLE IF NOT EXISTS "asset_warranty_insurances" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "assetTag" VARCHAR(50) NOT NULL,
    "assetName" VARCHAR(200) NOT NULL,
    "recordType" VARCHAR(20) NOT NULL DEFAULT 'WARRANTY',
    "provider" VARCHAR(150) NOT NULL,
    "policyNumber" VARCHAR(100),
    "coverageAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "premiumAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "startDate" DATE NOT NULL,
    "expiryDate" DATE NOT NULL,
    "claimStatus" VARCHAR(30) NOT NULL DEFAULT 'NONE',
    "claimNotes" TEXT,
    "status" VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    "createdBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_warranty_insurances_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "asset_warranty_insurances_businessUnitId_expiryDate_idx" ON "asset_warranty_insurances"("businessUnitId", "expiryDate");
CREATE INDEX IF NOT EXISTS "asset_warranty_insurances_assetId_idx" ON "asset_warranty_insurances"("assetId");

CREATE TABLE IF NOT EXISTS "asset_audits" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "auditNo" VARCHAR(50) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "officeId" UUID,
    "officeName" VARCHAR(150),
    "locationId" UUID,
    "locationName" VARCHAR(150),
    "auditDate" DATE NOT NULL,
    "auditorName" VARCHAR(150) NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'IN_PROGRESS',
    "remarks" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_audits_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_audits_auditNo_key" ON "asset_audits"("auditNo");
CREATE INDEX IF NOT EXISTS "asset_audits_businessUnitId_status_idx" ON "asset_audits"("businessUnitId", "status");

CREATE TABLE IF NOT EXISTS "asset_audit_items" (
    "id" UUID NOT NULL,
    "auditId" UUID NOT NULL,
    "assetId" UUID,
    "assetTag" VARCHAR(50) NOT NULL,
    "assetName" VARCHAR(200) NOT NULL,
    "expectedLocation" VARCHAR(150),
    "expectedCustodian" VARCHAR(150),
    "result" VARCHAR(30) NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "physicalCondition" VARCHAR(30),
    "verifiedAt" TIMESTAMPTZ(3),
    "remarks" TEXT,
    CONSTRAINT "asset_audit_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "asset_audit_items_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "asset_audits"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "asset_audit_items_auditId_result_idx" ON "asset_audit_items"("auditId", "result");
