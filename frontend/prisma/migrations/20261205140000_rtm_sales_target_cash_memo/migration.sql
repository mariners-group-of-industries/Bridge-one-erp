ALTER TABLE "sales_target_plans" ADD COLUMN "domain" VARCHAR(10) NOT NULL DEFAULT 'SALES';
CREATE INDEX "sales_target_plans_businessUnitId_domain_startDate_idx" ON "sales_target_plans"("businessUnitId", "domain", "startDate");

CREATE TABLE "rtm_employee_cash_memos" (
    "id" UUID NOT NULL,
    "businessUnitId" UUID NOT NULL,
    "salesPersonId" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "targetType" VARCHAR(20) NOT NULL DEFAULT 'QTY',
    "memoQty" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "createdBy" VARCHAR(100),
    "updatedBy" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rtm_employee_cash_memos_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "rtm_employee_cash_memos_businessUnitId_salesPersonId_year_m_key" ON "rtm_employee_cash_memos"("businessUnitId", "salesPersonId", "year", "month", "targetType");
CREATE INDEX "rtm_employee_cash_memos_businessUnitId_year_month_idx" ON "rtm_employee_cash_memos"("businessUnitId", "year", "month");

ALTER TABLE "rtm_employee_cash_memos" ADD CONSTRAINT "rtm_employee_cash_memos_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rtm_employee_cash_memos" ADD CONSTRAINT "rtm_employee_cash_memos_salesPersonId_fkey" FOREIGN KEY ("salesPersonId") REFERENCES "sales_persons"("id") ON DELETE CASCADE ON UPDATE CASCADE;
