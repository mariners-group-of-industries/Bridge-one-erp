-- Modules a business unit does not use (hidden and refused while that unit is picked in the top bar).
ALTER TABLE "business_units" ADD COLUMN "disabledModules" TEXT[] DEFAULT ARRAY[]::TEXT[];
