-- RTM Configuration › Return Reason Setup: the reasons offered on Sales Return.
CREATE TABLE IF NOT EXISTS "rtm_return_reasons" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" VARCHAR(150) NOT NULL,
    "updatedBy" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "rtm_return_reasons_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "rtm_return_reasons_businessUnitId_name_key" ON "rtm_return_reasons"("businessUnitId", "name");
DO $$ BEGIN
  ALTER TABLE "rtm_return_reasons" ADD CONSTRAINT "rtm_return_reasons_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
