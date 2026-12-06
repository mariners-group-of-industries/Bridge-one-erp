-- RTM Configuration › Calendar Setup: a branch's (business unit's) working / off days.
CREATE TABLE IF NOT EXISTS "rtm_calendar_days" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "isOffDay" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" VARCHAR(150) NOT NULL,
    "updatedBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "rtm_calendar_days_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "rtm_calendar_days_businessUnitId_day_key" ON "rtm_calendar_days"("businessUnitId", "day");
DO $$ BEGIN
  ALTER TABLE "rtm_calendar_days" ADD CONSTRAINT "rtm_calendar_days_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
