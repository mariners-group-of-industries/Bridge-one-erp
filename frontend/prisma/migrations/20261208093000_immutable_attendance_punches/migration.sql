-- Lock biometric punch machine timestamps at the database level so raw punch records
-- can never have their punchTime, deviceId, deviceUserId, or punchState altered or be deleted.
-- Linking employeeId (or ON DELETE SET NULL) and TRUNCATE remain allowed.
CREATE OR REPLACE FUNCTION prevent_attendance_punch_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Punch machine records are immutable and cannot be deleted.';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW."punchTime" IS DISTINCT FROM OLD."punchTime"
      OR NEW."deviceId" IS DISTINCT FROM OLD."deviceId"
      OR NEW."deviceUserId" IS DISTINCT FROM OLD."deviceUserId"
      OR NEW."punchState" IS DISTINCT FROM OLD."punchState" THEN
      RAISE EXCEPTION 'Punch machine timestamps are immutable and cannot be modified.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_attendance_punches ON "attendance_punches";
CREATE TRIGGER trg_immutable_attendance_punches
  BEFORE UPDATE OR DELETE ON "attendance_punches"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_attendance_punch_mutation();
