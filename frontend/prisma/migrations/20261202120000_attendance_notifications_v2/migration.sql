-- AlterTable: attendance_notification_settings (separate templates + queue policy)
ALTER TABLE "attendance_notification_settings"
    ADD COLUMN "checkInTemplate" TEXT,
    ADD COLUMN "lateTemplate" TEXT,
    ADD COLUMN "checkOutTemplate" TEXT,
    ADD COLUMN "maxRetryAttempts" INTEGER NOT NULL DEFAULT 5,
    ADD COLUMN "maxNotificationAgeMinutes" INTEGER NOT NULL DEFAULT 360;

-- Backfill existing settings row so checkInTemplate preserves existing template
UPDATE "attendance_notification_settings"
SET "checkInTemplate" = "messageTemplate"
WHERE "checkInTemplate" IS NULL;

-- CreateTable: attendance_notification_routes (office-wise & department-wise routing)
CREATE TABLE "attendance_notification_routes" (
    "id" UUID NOT NULL,
    "settingId" UUID NOT NULL,
    "officeId" UUID,
    "department" VARCHAR(120),
    "whatsappGroupId" VARCHAR(120) NOT NULL,
    "whatsappGroupName" VARCHAR(200),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "attendance_notification_routes_pkey" PRIMARY KEY ("id")
);

-- AlterTable: attendance_notification_outbox (office/shift/late metadata + delivery lifecycle)
ALTER TABLE "attendance_notification_outbox"
    ADD COLUMN "officeId" UUID,
    ADD COLUMN "officeName" VARCHAR(150),
    ADD COLUMN "shiftName" VARCHAR(120),
    ADD COLUMN "lateMinutes" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "groupName" VARCHAR(200),
    ADD COLUMN "processingStartedAt" TIMESTAMPTZ(3),
    ADD COLUMN "expiresAt" TIMESTAMPTZ(3),
    ADD COLUMN "deliveredAt" TIMESTAMPTZ(3),
    ADD COLUMN "expiredAt" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "attendance_notification_routes_settingId_isActive_idx" ON "attendance_notification_routes"("settingId", "isActive");
CREATE INDEX "attendance_notification_routes_officeId_department_idx" ON "attendance_notification_routes"("officeId", "department");
CREATE INDEX "attendance_notification_outbox_attendanceDate_status_idx" ON "attendance_notification_outbox"("attendanceDate", "status");
CREATE INDEX "attendance_notification_outbox_officeId_department_idx" ON "attendance_notification_outbox"("officeId", "department");
CREATE INDEX "attendance_notification_outbox_gatewayMessageId_idx" ON "attendance_notification_outbox"("gatewayMessageId");

-- AddForeignKey
ALTER TABLE "attendance_notification_routes"
    ADD CONSTRAINT "attendance_notification_routes_settingId_fkey"
    FOREIGN KEY ("settingId") REFERENCES "attendance_notification_settings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "attendance_notification_routes"
    ADD CONSTRAINT "attendance_notification_routes_officeId_fkey"
    FOREIGN KEY ("officeId") REFERENCES "offices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Clean up stuck historical PENDING notifications from past dates so they never spam on reconnect
UPDATE "attendance_notification_outbox"
SET
    "status" = 'EXPIRED',
    "lastError" = 'Expired: historical attendance date (not auto-resent)',
    "expiredAt" = CURRENT_TIMESTAMP,
    "nextRetryAt" = NULL
WHERE "status" = 'PENDING'
  AND "attendanceDate" < to_char(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD');
