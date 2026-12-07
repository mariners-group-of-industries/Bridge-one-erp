-- My Field Day check-in / check-out proof under SR Attendance Config: GPS accuracy, distance from the check-in place, out-of-area mark and selfie.
ALTER TABLE "rtm_visits" ADD COLUMN IF NOT EXISTS "accuracyM" INTEGER;
ALTER TABLE "rtm_visits" ADD COLUMN IF NOT EXISTS "distanceM" INTEGER;
ALTER TABLE "rtm_visits" ADD COLUMN IF NOT EXISTS "outOfArea" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "rtm_visits" ADD COLUMN IF NOT EXISTS "photoKey" VARCHAR(300);
CREATE UNIQUE INDEX IF NOT EXISTS "rtm_visits_photoKey_key" ON "rtm_visits"("photoKey");
