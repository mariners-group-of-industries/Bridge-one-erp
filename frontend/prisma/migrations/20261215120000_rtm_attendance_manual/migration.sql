-- RTM › Employee Tracking › Attendance (Day Wise): manual check-in / check-out entries and their approval.
CREATE TABLE IF NOT EXISTS "rtm_attendance_manuals" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "checkIn" VARCHAR(5),
    "checkOut" VARCHAR(5),
    "reason" VARCHAR(300) NOT NULL,
    "status" "RtmDocStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" VARCHAR(100),
    "requestedBy" VARCHAR(150) NOT NULL,
    "decidedBy" VARCHAR(150),
    "decidedAt" TIMESTAMPTZ(3),
    "decisionNote" VARCHAR(300),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "rtm_attendance_manuals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "rtm_attendance_manuals_employeeId_date_key" ON "rtm_attendance_manuals"("employeeId", "date");
CREATE INDEX IF NOT EXISTS "rtm_attendance_manuals_businessUnitId_date_idx" ON "rtm_attendance_manuals"("businessUnitId", "date");
CREATE INDEX IF NOT EXISTS "rtm_attendance_manuals_status_idx" ON "rtm_attendance_manuals"("status");

DO $$ BEGIN
  ALTER TABLE "rtm_attendance_manuals" ADD CONSTRAINT "rtm_attendance_manuals_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "rtm_attendance_manuals" ADD CONSTRAINT "rtm_attendance_manuals_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Actor ids are not always UUIDs.
ALTER TABLE "rtm_attendance_manuals" ALTER COLUMN "requestedById" TYPE VARCHAR(100);
