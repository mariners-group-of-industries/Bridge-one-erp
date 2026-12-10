-- Bonus runs follow an HR Governance Bonus policy: Gross or Basic basis, and
-- pro-rata for employees with less than a year of service.
ALTER TABLE "bonus_runs" ADD COLUMN "basis" VARCHAR(10) NOT NULL DEFAULT 'Gross';
ALTER TABLE "bonus_runs" ADD COLUMN "proRata" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "bonus_runs" ADD COLUMN "policyName" VARCHAR(100);
ALTER TABLE "bonus_lines" ADD COLUMN "baseSalary" DECIMAL(14,2);
