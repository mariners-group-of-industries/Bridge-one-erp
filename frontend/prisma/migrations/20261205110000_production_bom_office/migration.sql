-- Bill of Material: the office it is made for (BOMs are listed by office).
ALTER TABLE "production_boms" ADD COLUMN "officeId" UUID;

CREATE INDEX "production_boms_officeId_idx" ON "production_boms"("officeId");

ALTER TABLE "production_boms" ADD CONSTRAINT "production_boms_officeId_fkey" FOREIGN KEY ("officeId") REFERENCES "offices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
