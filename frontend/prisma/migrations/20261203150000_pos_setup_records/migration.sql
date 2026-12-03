-- POS setup data kept in the database (was browser-only): discounts & offers,
-- vouchers, points, sales setup, counter messages, floors & tables, recipes.
CREATE TABLE "pos_setup_records" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "recordKey" VARCHAR(80) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "data" JSONB NOT NULL,
    "createdBy" VARCHAR(150) NOT NULL,
    "updatedBy" VARCHAR(150) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pos_setup_records_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pos_setup_records_businessUnitId_kind_recordKey_key" ON "pos_setup_records"("businessUnitId", "kind", "recordKey");
CREATE INDEX "pos_setup_records_businessUnitId_kind_sortOrder_idx" ON "pos_setup_records"("businessUnitId", "kind", "sortOrder");

ALTER TABLE "pos_setup_records" ADD CONSTRAINT "pos_setup_records_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Promotions the server applied to a POS sale.
ALTER TABLE "pos_sales" ADD COLUMN "promotions" JSONB;
ALTER TABLE "pos_sales" ADD COLUMN "voucherCode" VARCHAR(60);

-- Counter mode: LEGACY (any cashier) or SECURE (activated PCs only).
ALTER TABLE "pos_counters" ADD COLUMN "mode" VARCHAR(10) NOT NULL DEFAULT 'LEGACY';

-- Activation keys (hashed) and the PCs they activated.
CREATE TABLE "pos_activation_keys" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "keyHash" VARCHAR(64) NOT NULL,
    "keyHint" VARCHAR(8) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "maxActivations" INTEGER NOT NULL,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "revokedAt" TIMESTAMPTZ(3),
    "createdBy" VARCHAR(150) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_activation_keys_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pos_activation_keys_keyHash_key" ON "pos_activation_keys"("keyHash");
CREATE INDEX "pos_activation_keys_businessUnitId_createdAt_idx" ON "pos_activation_keys"("businessUnitId", "createdAt");
ALTER TABLE "pos_activation_keys" ADD CONSTRAINT "pos_activation_keys_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "pos_devices" (
    "id" UUID NOT NULL,
    "counterId" UUID NOT NULL,
    "activationKeyId" UUID,
    "tokenHash" VARCHAR(64) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "activatedBy" VARCHAR(150) NOT NULL,
    "activatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "pos_devices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pos_devices_tokenHash_key" ON "pos_devices"("tokenHash");
CREATE INDEX "pos_devices_counterId_idx" ON "pos_devices"("counterId");
ALTER TABLE "pos_devices" ADD CONSTRAINT "pos_devices_counterId_fkey" FOREIGN KEY ("counterId") REFERENCES "pos_counters"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_devices" ADD CONSTRAINT "pos_devices_activationKeyId_fkey" FOREIGN KEY ("activationKeyId") REFERENCES "pos_activation_keys"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Terminal activity that leaves no sale behind (Data Log report, Transaction Delete History).
CREATE TABLE "pos_activity_logs" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "counterId" UUID,
    "type" VARCHAR(30) NOT NULL,
    "itemId" UUID,
    "itemName" VARCHAR(200),
    "qty" DECIMAL(14,3),
    "amount" DECIMAL(14,2),
    "customer" VARCHAR(150),
    "reference" VARCHAR(60),
    "saleId" UUID,
    "reason" VARCHAR(300),
    "actor" VARCHAR(150) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_activity_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pos_activity_logs_businessUnitId_createdAt_idx" ON "pos_activity_logs"("businessUnitId", "createdAt");
CREATE INDEX "pos_activity_logs_businessUnitId_type_createdAt_idx" ON "pos_activity_logs"("businessUnitId", "type", "createdAt");
ALTER TABLE "pos_activity_logs" ADD CONSTRAINT "pos_activity_logs_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;
