-- RTM › Configuration › SR Attendance Config: working hours and check-in rules of the sales force.
DO $$ BEGIN
  CREATE TYPE "RtmCheckInPlace" AS ENUM ('ANYWHERE', 'FIXED_POINT', 'NEAR_OUTLET');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  CREATE TYPE "RtmOutsideAction" AS ENUM ('BLOCK', 'FLAG');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  CREATE TYPE "RtmAutoCheckOut" AS ENUM ('OFF', 'OUT_TIME', 'LAST_ACTIVITY');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "rtm_attendance_configs" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "officeId" UUID,
    "designation" VARCHAR(100),
    "inTime" VARCHAR(5) NOT NULL,
    "lateGraceMin" INTEGER NOT NULL DEFAULT 0,
    "outTime" VARCHAR(5) NOT NULL,
    "earlyLeaveGraceMin" INTEGER NOT NULL DEFAULT 0,
    "halfDayAfter" VARCHAR(5),
    "absentAfter" VARCHAR(5),
    "minWorkHours" DECIMAL(4,2),
    "checkInPlace" "RtmCheckInPlace" NOT NULL DEFAULT 'ANYWHERE',
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "radiusM" INTEGER,
    "outsideAction" "RtmOutsideAction" NOT NULL DEFAULT 'FLAG',
    "maxAccuracyM" INTEGER,
    "selfieOnCheckIn" BOOLEAN NOT NULL DEFAULT false,
    "selfieOnCheckOut" BOOLEAN NOT NULL DEFAULT false,
    "firstVisitWithinMin" INTEGER,
    "autoCheckOut" "RtmAutoCheckOut" NOT NULL DEFAULT 'OFF',
    "manualAllowed" BOOLEAN NOT NULL DEFAULT true,
    "manualNeedsApproval" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" VARCHAR(150) NOT NULL,
    "updatedBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "rtm_attendance_configs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "rtm_attendance_configs_businessUnitId_idx" ON "rtm_attendance_configs"("businessUnitId");

DO $$ BEGIN
  ALTER TABLE "rtm_attendance_configs" ADD CONSTRAINT "rtm_attendance_configs_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  ALTER TABLE "rtm_attendance_configs" ADD CONSTRAINT "rtm_attendance_configs_officeId_fkey" FOREIGN KEY ("officeId") REFERENCES "offices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
